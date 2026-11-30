const express = require('express');
const { runSql } = require('../config/database');
const { hashPassword } = require('../services/auth.service');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired, adminRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/usuarios', authRequired, adminRequired, asyncHandler(async (req, res) => {
  const { username, nome, password, perfil, ativo } = req.body || {};
  if (!username || !nome || !password) {
    throw new AppError('Preencha usuário, nome e senha.', 400);
  }
  const id = await runSql(
    'INSERT INTO usuarios (username, nome, senha_hash, perfil, ativo) VALUES (?, ?, ?, ?, ?)',
    [username.trim(), nome.trim(), hashPassword(password), perfil || 'Operador', Number(ativo) === 0 ? 0 : 1]
  );
  await registrarAuditoria(req.user.username, 'INCLUIR', 'Usuário', username);
  res.json({ id, ok: true });
}));

router.put('/api/usuarios/:id', authRequired, adminRequired, asyncHandler(async (req, res) => {
  const { username, nome, password, perfil, ativo } = req.body || {};
  if (password && password.trim().length > 0) {
    await runSql(
      'UPDATE usuarios SET username=?, nome=?, senha_hash=?, perfil=?, ativo=? WHERE id=?',
      [username.trim(), nome.trim(), hashPassword(password), perfil || 'Operador', Number(ativo) ? 1 : 0, req.params.id]
    );
  } else {
    await runSql(
      'UPDATE usuarios SET username=?, nome=?, perfil=?, ativo=? WHERE id=?',
      [username.trim(), nome.trim(), perfil || 'Operador', Number(ativo) ? 1 : 0, req.params.id]
    );
  }
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Usuário', `ID ${req.params.id} - ${username}`);
  res.json({ ok: true });
}));

router.delete('/api/usuarios/:id', authRequired, adminRequired, asyncHandler(async (req, res) => {
  if (Number(req.params.id) === req.user.id) {
    throw new AppError('Você não pode excluir o próprio usuário logado.', 400);
  }
  await runSql('DELETE FROM usuarios WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Usuário', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

module.exports = router;