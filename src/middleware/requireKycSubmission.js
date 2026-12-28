module.exports = function requireKycSubmission(req, res, next) {
  if (["PENDING", "VERIFIED"].includes(req.user?.kyc?.status)) {
    return next();
  }
  return res.status(403).json({
    error: "KYC_REQUIRED",
    message: "Submit your identity documents before booking shipments or posting trips. You can continue as soon as review is in progress."
  });
};
