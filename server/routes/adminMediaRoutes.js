const express = require("express");
const multer = require("multer");
const { requireAuth, requireRole } = require("../middleware/auth");
const adminMediaController = require("../controllers/adminMediaController");

const ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME.has(String(file?.mimetype || "").toLowerCase())) {
      return cb(new Error("Only JPEG, PNG, WEBP, and GIF images are allowed"));
    }
    return cb(null, true);
  },
});

const handleImageUpload = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ message: "Image size too large (max 5MB)" });
      }
      return res.status(400).json({ message: err.message || "Image upload error" });
    }
    return next();
  });
};

router.use(requireAuth);
router.use(requireRole(["cafe_admin", "super_admin"]));

router.post("/image", handleImageUpload, adminMediaController.uploadImage);

module.exports = router;
