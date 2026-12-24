function notFound(req, res, next) {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.status = 404;
  next(error);
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error.name === "ZodError") {
    return res.status(400).json({
      message: "Please check the provided information.",
      errors: error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }))
    });
  }
  if (error.code === 11000) {
    // Raw MongoDB duplicate-key messages name collections, indexes and values.
    const message = Number.isInteger(error.status) && error.message ? error.message : "This record already exists.";
    return res.status(409).json({ message });
  }

  const status = Number.isInteger(error.status) ? error.status : 500;
  if (status >= 500) console.error(error);
  const body = { message: status >= 500 ? "Something went wrong. Please try again." : error.message };
  if (error.reason) body.reason = error.reason;
  if (error.retryAfter) body.retryAfterSeconds = error.retryAfter;
  return res.status(status).json(body);
}

module.exports = { notFound, errorHandler };
