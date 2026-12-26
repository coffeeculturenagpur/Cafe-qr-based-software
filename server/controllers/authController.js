const crypto = require('crypto');
const User = require('../models/User');
const bcrypt = require('bcrypt');
const OtpToken = require('../models/OtpToken');
const { toValidObjectId } = require('../utils/security');
let jwt = null;
try {
    // Optional during local setup; required for login/token issuance.
    // eslint-disable-next-line global-require
    jwt = require('jsonwebtoken');
} catch (error) {
    jwt = null;
}

const OTP_TTL_SECONDS = Number(process.env.OTP_TTL_SECONDS || 300); // 5 min
const OTP_MAX_ATTEMPTS = Number(process.env.OTP_MAX_ATTEMPTS || 5);
const ALLOWED_ROLES = new Set(['kitchen', 'staff', 'cafe_admin', 'super_admin']);

const isLikelyE164Phone = (phone) => typeof phone === 'string' && /^\+\d{10,15}$/.test(phone);
const generateOtp = () => String(crypto.randomInt(100000, 1000000));

exports.registerUser = async (req, res) => {
    try {
        const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const role = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
        const cafeId = req.body?.cafeId ? toValidObjectId(req.body.cafeId) : null;

        if (!username && !email) {
            return res.status(400).json({ message: 'Username or email is required' });
        }
        if (password.length < 8) {
            return res.status(400).json({ message: 'Password must be at least 8 characters' });
        }
        if (!ALLOWED_ROLES.has(role)) {
            return res.status(400).json({ message: 'Invalid role' });
        }
        if (role !== 'super_admin' && !cafeId) {
            return res.status(400).json({ message: 'Valid cafeId is required for non-super_admin roles' });
        }

        const dupFilter = email
            ? { $or: [{ email }, ...(username ? [{ username }] : [])] }
            : { username };
        const existingUser = await User.findOne(dupFilter).select('_id').lean();
        if (existingUser) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const newUser = new User({
            ...(username ? { username } : {}),
            ...(email ? { email } : {}),
            password,
            role,
            cafeId: role === 'super_admin' ? null : cafeId,
        });
        await newUser.save();

        return res.status(201).json({ message: 'User created successfully' });
    } catch (error) {
        return res.status(500).json({ message: 'Server error' });
    }
};

exports.loginUser = async (req, res) => {
    try {
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
        const password = typeof req.body?.password === 'string' ? req.body.password : '';

        if ((!email && !username) || !password) {
            return res.status(400).json({ message: 'Credentials are required' });
        }

        const query = email ? { email } : { username };
        const user = await User.findOne(query);

        if (!user) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        if (!jwt) {
            return res.status(500).json({
                message: 'Auth is not available because `jsonwebtoken` is not installed. Run `npm install` in the server folder.',
            });
        }

        const secret = process.env.JWT_SECRET;
        if (!secret) {
            return res.status(500).json({ message: 'JWT_SECRET is not set on the server' });
        }

        const token = jwt.sign(
            { role: user.role, cafeId: user.cafeId ? String(user.cafeId) : null },
            secret,
            { subject: String(user._id), expiresIn: '7d' }
        );

        return res.status(200).json({
            message: 'Login successful',
            token,
            user: {
                id: String(user._id),
                email: user.email || null,
                username: user.username || null,
                role: user.role,
                cafeId: user.cafeId ? String(user.cafeId) : null,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: 'Server error' });
    }
};

exports.requestOtp = async (req, res) => {
    try {
        const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';

        if (!isLikelyE164Phone(phone)) {
            return res.status(400).json({ message: 'Invalid phone. Use E.164 format like +919876543210' });
        }

        const otp = generateOtp();
        const otpHash = await bcrypt.hash(otp, 10);
        const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000);

        await OtpToken.findOneAndUpdate(
            { phone },
            { otpHash, expiresAt, attempts: 0 },
            { upsert: true, new: true }
        );

        if (process.env.NODE_ENV !== 'production') {
            console.log(`[OTP] generated for ${phone.slice(-4)} (expires in ${OTP_TTL_SECONDS}s)`);
        }

        const response = { message: 'OTP generated' };
        if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_OTP_RESPONSE === 'true') {
            response.otp = otp;
            response.expiresInSeconds = OTP_TTL_SECONDS;
        }

        return res.status(200).json(response);
    } catch (error) {
        return res.status(500).json({ message: 'Server error' });
    }
};

exports.verifyOtp = async (req, res) => {
    try {
        const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
        const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

        if (!isLikelyE164Phone(phone)) {
            return res.status(400).json({ message: 'Invalid phone. Use E.164 format like +919876543210' });
        }
        if (!/^\d{4,8}$/.test(otp)) {
            return res.status(400).json({ message: 'Invalid OTP format' });
        }

        const token = await OtpToken.findOneAndUpdate(
            { phone, attempts: { $lt: OTP_MAX_ATTEMPTS } },
            { $inc: { attempts: 1 } },
            { new: false }
        ).lean();

        if (!token) {
            const existing = await OtpToken.findOne({ phone }).select('_id attempts').lean();
            if (existing && existing.attempts >= OTP_MAX_ATTEMPTS) {
                return res.status(429).json({ message: 'Too many attempts. Please request a new OTP.' });
            }
            return res.status(400).json({ message: 'OTP not found. Please request a new OTP.' });
        }

        if (new Date(token.expiresAt).getTime() <= Date.now()) {
            await OtpToken.deleteOne({ phone });
            return res.status(400).json({ message: 'OTP expired. Please request a new OTP.' });
        }

        const isMatch = await bcrypt.compare(otp, token.otpHash);
        if (!isMatch) {
            return res.status(400).json({ message: 'Invalid OTP. Please try again.' });
        }

        await OtpToken.deleteOne({ phone });
        return res.status(200).json({ message: 'OTP verified' });
    } catch (error) {
        return res.status(500).json({ message: 'Server error' });
    }
};
