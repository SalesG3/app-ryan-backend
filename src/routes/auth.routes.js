const express = require('express');
const { queryOne, runSql } = require('../config/database');
const { hashPassword, verifyPassword, createToken } = require('../services/auth.service');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

// Controle de tentativas de login por IP (máx. 10 a cada 15 min)
const loginAttempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record || now > record.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  if (record.count >= MAX_ATTEMPTS) {
    throw new AppError('Muitas tentativas de login. Aguarde 15 minutos e tente novamente.', 429);
  }
  record.count += 1;
}

router.post('/api/login', asyncHandler(async (req, res) => {
  const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  checkLoginRateLimit(clientIp);

  const { username, password } = req.body || {};
  if (!username || !password) {
    throw new AppError('Informe usuário e senha.', 400);
  }
  const user = await queryOne('SELECT * FROM usuarios WHERE username = ? AND ativo = 1', [username.trim()]);
  if (!user || !verifyPassword(password, user.senha_hash)) {
    throw new AppError('Usuário ou senha inválidos.', 401);
  }

  loginAttempts.delete(clientIp);

  const sessionUser = {
    id: user.id,
    username: user.username,
    nome: user.nome,
    perfil: user.perfil
  };
  const token = createToken(sessionUser);
  await registrarAuditoria(user.username, 'LOGIN', 'Sistema', 'Acesso realizado');
  res.json({ token, user: sessionUser });
}));

router.post('/api/logout', authRequired, (req, res) => {
  res.json({ ok: true });
});

router.get('/api/me', authRequired, (req, res) => {
  res.json({ user: req.user });
});

router.post('/api/alterar-senha', authRequired, asyncHandler(async (req, res) => {
  const { senhaAtual, novaSenha } = req.body || {};
  if (!senhaAtual || !novaSenha || novaSenha.length < 4) {
    throw new AppError('Senha inválida (mín. 4 caracteres).', 400);
  }
  const user = await queryOne('SELECT * FROM usuarios WHERE id = ?', [req.user.id]);
  if (!user || !verifyPassword(senhaAtual, user.senha_hash)) {
    throw new AppError('Senha atual incorreta.', 400);
  }
  await runSql('UPDATE usuarios SET senha_hash = ? WHERE id = ?', [hashPassword(novaSenha), req.user.id]);
  await registrarAuditoria(req.user.username, 'ALTERAR_SENHA', 'Usuário', 'Alterou a própria senha');
  res.json({ ok: true });
}));

module.exports = router;