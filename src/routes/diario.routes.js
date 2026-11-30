const express = require('express');
const { queryOne, runSql, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/diario', authRequired, asyncHandler(async (req, res) => {
  const { data, historico, conta_debito, conta_credito, valor } = req.body || {};
  if (!conta_debito || !conta_credito) throw new AppError('Selecione Débito e Crédito.', 400);
  if (conta_debito === conta_credito) throw new AppError('Débito e crédito não podem ser iguais.', 400);

  const id = await runSql(
    `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, criado_por) VALUES (?, ?, ?, ?, ?, 'Manual', ?)`,
    [data, historico, conta_debito, conta_credito, Number(valor), req.user.username]
  );
  await registrarAuditoria(req.user.username, 'INCLUIR', 'Diário', `${historico} - R$ ${valor}`);
  res.json({ id, ok: true });
}));

router.put('/api/diario/:id', authRequired, asyncHandler(async (req, res) => {
  const { data, historico, conta_debito, conta_credito, valor } = req.body || {};
  if (conta_debito === conta_credito) throw new AppError('Débito e crédito não podem ser iguais.', 400);

  await runSql(
    'UPDATE diario SET data=?, historico=?, conta_debito=?, conta_credito=?, valor=? WHERE id=?',
    [data, historico, conta_debito, conta_credito, Number(valor), req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Diário', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

router.delete('/api/diario/:id', authRequired, asyncHandler(async (req, res) => {
  await runSql('DELETE FROM diario WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Diário', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

router.post('/api/diario/:id/estornar', authRequired, asyncHandler(async (req, res) => {
  const l = await queryOne('SELECT * FROM diario WHERE id = ?', [req.params.id]);
  if (!l) throw new AppError('Lançamento não encontrado.', 404);
  if (Number(l.estornado) === 1) throw new AppError('Já estornado.', 400);

  const hoje = new Date().toISOString().substring(0, 10);

  await withTransaction(async (tx) => {
    await tx.runSql('UPDATE diario SET estornado = 1 WHERE id = ?', [l.id]);
    await tx.runSql(
      `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, estornado, criado_por) VALUES (?, ?, ?, ?, ?, 'Estorno', ?, 1, ?)`,
      [hoje, `ESTORNO (#${l.id}): ${l.historico}`, l.conta_credito, l.conta_debito, Number(l.valor), l.id, req.user.username]
    );
    await registrarAuditoria(req.user.username, 'ESTORNAR', 'Diário', `Estornou #${l.id}`, tx);
  });

  res.json({ ok: true });
}));

module.exports = router;