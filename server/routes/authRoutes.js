const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { requireAuth, requireRole } = require('../middleware/auth');
const { createRateLimiter } = require('../utils/security');

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  keyPrefix: 'auth-login',
  message: 'Too many login attempts. Please try again later.',
});

const otpLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 15,
  keyPrefix: 'auth-otp',
  message: 'Too many OTP requests. Please try again later.',
});

router.post('/register', requireAuth, requireRole(['super_admin']), authController.registerUser);
router.post('/login', loginLimiter, authController.loginUser);
router.post('/otp/request', otpLimiter, authController.requestOtp);
router.post('/otp/verify', otpLimiter, authController.verifyOtp);

module.exports = router;
