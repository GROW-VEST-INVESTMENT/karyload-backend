const multer = require("multer");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 3, fields: 1, fieldSize: 16 * 1024, parts: 4 },
  fileFilter(_req, file, callback) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      const error = new Error("Upload JPG, PNG, or WebP images only.");
      error.statusCode = 400;
      callback(error);
      return;
    }
    callback(null, true);
  }
}).fields([
  { name: "document", maxCount: 1 },
  { name: "vehiclePhotos", maxCount: 2 }
]);

module.exports = function kycUpload(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({
        error: "INVALID_UPLOAD",
        message: tooLarge ? "Each image must be 8 MB or smaller." : "Check the uploaded files and try again."
      });
    }
    next(error);
  });
};
