/* ==========================================================
   VAULTRIX — Async Route Wrapper
   Forwards rejected promises in Express 4 handlers to next(err).
========================================================== */

module.exports = function asyncHandler(fn) {
  return function wrappedHandler(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
