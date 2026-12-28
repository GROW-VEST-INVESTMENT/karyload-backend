module.exports = function errorHandler(error, _req, res, _next) {
  const status = error.statusCode || error.status || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({
    error: error.code || (status >= 500 ? "INTERNAL_ERROR" : "REQUEST_ERROR"),
    message: status >= 500 && !error.expose ? "An unexpected server error occurred" : error.message
  });
};
