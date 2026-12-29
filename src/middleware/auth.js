const jwt = require("jsonwebtoken");
const User = require("../models/User");

async function authenticate(req, res, next, allowUnverifiedPhone = false) {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Bearer token required" });
    }
    if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is required");
    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    if (decoded.purpose) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "A verified account token is required" });
    }
    const user = await User.findById(decoded.sub).select("-passwordHash");
    if (!user || !user.isActive) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Account unavailable" });
    }
    if ((decoded.tokenVersion || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Session expired; sign in again" });
    }
    if (!allowUnverifiedPhone && !user.phoneVerified && ["SENDER", "TRANSPORTER"].includes(user.role)) {
      return res.status(403).json({ error: "PHONE_NOT_VERIFIED", message: "Verify your phone number to continue" });
    }
    req.user = user;
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Invalid or expired token" });
    }
    next(error);
  }
};

module.exports = authenticate;
module.exports.allowUnverifiedPhone = (req, res, next) => authenticate(req, res, next, true);
