const { verifyToken } = require('../services/auth.service');

function authRequired(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : req.query.token;
  const user = verifyToken(token);
  if (!user) {
    return res.status(401).json({ erro: 'Sessão expirada ou não autenticada.' });
  }
  req.user = user;
  next();
}

function adminRequired(req, res, next) {
  if (!req.user || req.user.perfil !== 'Admin') {
    return res.status(403).json({ erro: 'Acesso restrito a administradores.' });
  }
  next();
}

module.exports = { authRequired, adminRequired };