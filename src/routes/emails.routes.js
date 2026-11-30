const express = require('express');
const { runSql, withTransaction } = require('../config/database');
const { getModelosEmailPadrao } = require('../database/schema');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/modelos-email', authRequired, asyncHandler(async (req, res) => {
  const { titulo, categoria, destinatario_padrao, assunto, corpo } = req.body || {};
  if (!titulo || !assunto || !corpo) {
    throw new AppError('Informe título, assunto e corpo do modelo.', 400);
  }
  const id = await runSql(
    `INSERT INTO modelos_email (titulo, categoria, destinatario_padrao, assunto, corpo, criado_por) VALUES (?, ?, ?, ?, ?, ?)`,
    [titulo.trim(), categoria || 'Geral', destinatario_padrao || '', assunto.trim(), corpo, req.user.username]
  );
  await registrarAuditoria(req.user.username, 'INCLUIR', 'Modelo de E-mail', titulo);
  res.json({ id, ok: true });
}));

router.put('/api/modelos-email/:id', authRequired, asyncHandler(async (req, res) => {
  const { titulo, categoria, destinatario_padrao, assunto, corpo } = req.body || {};
  if (!titulo || !assunto || !corpo) {
    throw new AppError('Informe título, assunto e corpo do modelo.', 400);
  }
  await runSql(
    `UPDATE modelos_email SET titulo=?, categoria=?, destinatario_padrao=?, assunto=?, corpo=?, atualizado_em=CURRENT_TIMESTAMP WHERE id=?`,
    [titulo.trim(), categoria || 'Geral', destinatario_padrao || '', assunto.trim(), corpo, req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Modelo de E-mail', `ID ${req.params.id} - ${titulo}`);
  res.json({ ok: true });
}));

router.delete('/api/modelos-email/:id', authRequired, asyncHandler(async (req, res) => {
  await runSql('DELETE FROM modelos_email WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Modelo de E-mail', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

router.post('/api/modelos-email/carregar-padrao', authRequired, asyncHandler(async (req, res) => {
  const modelosPadrao = getModelosEmailPadrao();
  const inseridos = await withTransaction(async (tx) => {
    let count = 0;
    for (const m of modelosPadrao) {
      const existe = await tx.queryOne('SELECT id FROM modelos_email WHERE titulo = ?', [m.titulo]);
      if (!existe) {
        await tx.runSql(
          'INSERT INTO modelos_email (titulo, categoria, destinatario_padrao, assunto, corpo, criado_por) VALUES (?, ?, ?, ?, ?, ?)',
          [m.titulo, m.categoria, m.destinatario_padrao, m.assunto, m.corpo, req.user.username]
        );
        count++;
      }
    }
    await registrarAuditoria(req.user.username, 'CARREGAR_MODELOS_EMAIL', 'Modelo de E-mail', `Carregou ${count} modelos padrão`, tx);
    return count;
  });

  res.json({ ok: true, inseridos });
}));

module.exports = router;