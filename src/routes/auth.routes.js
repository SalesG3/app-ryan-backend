const express = require('express');
const { queryOne, runSql } = require('../config/database');
const { hashPassword, verifyPassword, createToken } = require('../services/auth.service');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/login', asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    throw new AppError('Informe usuário e senha.', 400);
  }
  const user = await queryOne('SELECT * FROM usuarios WHERE username = ? AND ativo = 1', [username.trim()]);
  if (!user || !verifyPassword(password, user.senha_hash)) {
    throw new AppError('Usuário ou senha inválidos.', 401);
  }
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