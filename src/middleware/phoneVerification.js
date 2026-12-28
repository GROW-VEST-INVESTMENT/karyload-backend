const jwt = require("jsonwebtoken");
const User = require("../models/User");

module.exports = async function phoneVerification(req, res, next) {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Phone verification token required" });
    }
    if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is required");
    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    if (decoded.purpose && decoded.purpose !== "phone_verification") {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Invalid phone verification token" });
    }
    const user = await User.findById(decoded.sub).select("-passwordHash");
    if (!user || !user.isActive) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Account unavailable" });
    }
    if (user.phoneVerified) {
      return res.status(409).json({ error: "INVALID_STATE", message: "Phone is already verified" });
    }
    req.user = user;
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Invalid or expired verification token" });
    }
    next(error);
  }
};
