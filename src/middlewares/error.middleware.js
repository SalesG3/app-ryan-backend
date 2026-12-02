const logger = require('../services/logger.service');

class AppError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function errorMiddleware(err, req, res, next) {
  if (err instanceof AppError) {
    logger.warn({
      method: req.method,
      url: req.originalUrl,
      statusCode: err.statusCode,
      user: req.user?.username || 'anonimo'
    }, err.message);
    return res.status(err.statusCode).json({ erro: err.message });
  }

  if (err && err.code === 'ER_DUP_ENTRY') {
    logger.warn({
      method: req.method,
      url: req.originalUrl,
      code: err.code,
      user: req.user?.username || 'anonimo'
    }, 'Registro duplicado no banco');
    return res.status(400).json({ erro: 'Registro duplicado: já existe um item com este identificador.' });
  }

  logger.error({
    err,
    method: req.method,
    url: req.originalUrl,
    user: req.user?.username || 'anonimo'
  }, err.message || 'Erro interno no servidor');

  res.status(500).json({ erro: err.message || 'Erro interno no servidor.' });
}

module.exports = { AppError, asyncHandler, errorMiddleware };