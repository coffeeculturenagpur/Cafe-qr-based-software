const User = require("../models/User");
const { getCafeIdFromRequest } = require("../utils/tenant");
const { toValidObjectId } = require("../utils/security");

function sanitizeUser(user) {
  return {
    id: String(user._id),
    username: user.username || null,
    email: user.email || null,
    role: user.role,
    cafeId: user.cafeId ? String(user.cafeId) : null,
  };
}

exports.listStaffUsers = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const users = await User.find({
      cafeId,
      role: { $in: ["kitchen", "staff", "cafe_admin"] },
    })
      .sort({ createdAt: -1 })
      .lean();

    return res.json(users.map((user) => sanitizeUser(user)));
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.createStaffUser = async (req, res) => {
  try {
    const username = typeof req.body?.username === "string" ? req.body.username.trim().toLowerCase() : "";
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const role = typeof req.body?.role === "string" ? req.body.role.trim() : "";

    if (!username && !email) {
      return res.status(400).json({ message: "username or email is required" });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: "password must be at least 6 characters" });
    }
    if (!role) {
      return res.status(400).json({ message: "role is required" });
    }

    const allowedRoles = ["kitchen", "staff", "cafe_admin"];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ message: "role is not allowed" });
    }

    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) {
      return res.status(400).json({ message: "Valid cafeId is required for this role" });
    }

    const existing = await User.findOne(username ? { username } : { email }).select("_id").lean();
    if (existing) {
      return res.status(400).json({ message: "User already exists" });
    }

    const user = await User.create({
      ...(username ? { username } : {}),
      ...(email ? { email } : {}),
      password,
      role,
      cafeId,
    });

    return res.status(201).json(sanitizeUser(user));
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.resetStaffPassword = async (req, res) => {
  try {
    const id = toValidObjectId(req.params.id);
    if (!id) return res.status(400).json({ message: "Invalid user id" });
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (password.length < 6) {
      return res.status(400).json({ message: "password must be at least 6 characters" });
    }

    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const user = await User.findOne({ _id: id, cafeId, role: { $in: ["kitchen", "staff", "cafe_admin"] } });
    if (!user) return res.status(404).json({ message: "User not found" });

    user.password = password;
    await user.save();

    return res.json({ message: "Password updated", user: sanitizeUser(user) });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.deleteStaffUser = async (req, res) => {
  try {
    const id = toValidObjectId(req.params.id);
    if (!id) return res.status(400).json({ message: "Invalid user id" });
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const user = await User.findOneAndDelete({
      _id: id,
      cafeId,
      role: { $in: ["kitchen", "staff", "cafe_admin"] },
    }).select("_id").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    return res.json({ message: "User deleted" });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};
