const express = require("express");
const router = express.Router();
const qrController = require("../controllers/qrController");
const { requireAuth, requireRole } = require("../middleware/auth");
const { createRateLimiter } = require("../utils/security");

const qrLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: "qr",
});

router.get("/table", qrLimiter, qrController.tableQr);
router.get("/verify", qrLimiter, qrController.verifyTableToken);
router.get(
  "/token",
  requireAuth,
  requireRole(["kitchen", "staff", "cafe_admin", "super_admin"]),
  qrController.tableToken
);

module.exports = router;
