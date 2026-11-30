const express = require('express');
const { queryOne, runSql, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/tombo', authRequired, asyncHandler(async (req, res) => {
  const { codigo, descricao, categoria, fornecedor_id, data_aquisicao, valor_aquisicao, vida_util_meses, localizacao, conta_ativo, conta_banco, status, integrar } = req.body || {};
  let codFinal = (codigo || '').trim();
  if (!codFinal) {
    const ultimo = await queryOne('SELECT COUNT(*) AS total FROM tombo');
    codFinal = `TMB-${String((ultimo ? Number(ultimo.total) : 0) + 1).padStart(4, '0')}`;
  }
  const val = Number(valor_aquisicao);

  const id = await withTransaction(async (tx) => {
    const newId = await tx.runSql(
      `INSERT INTO tombo (codigo, descricao, categoria, fornecedor_id, data_aquisicao, valor_aquisicao, vida_util_meses, localizacao, conta_ativo, conta_banco, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [codFinal, descricao, categoria || 'Equipamentos', fornecedor_id ? Number(fornecedor_id) : null, data_aquisicao, val, Number(vida_util_meses) || 60, localizacao || 'Sede', conta_ativo || '', conta_banco || '', status || 'Ativo']
    );
    if ((integrar === '1' || integrar === true) && conta_ativo && conta_banco) {
      const hist = `Aquisição Patrimônio ${codFinal} - ${descricao}`;
      await tx.runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contabilizado, criado_por) VALUES (?, 'Saída', ?, 'Imobilizado', ?, 'Realizado', ?, ?, ?, 1, ?)`,
        [data_aquisicao, hist, val, conta_banco, conta_ativo, fornecedor_id ? Number(fornecedor_id) : null, req.user.username]
      );
      await tx.runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por) VALUES (?, ?, ?, ?, ?, 'Livro Tombo', ?, ?)`,
        [data_aquisicao, hist, conta_ativo, conta_banco, val, newId, req.user.username]
      );
    }
    await registrarAuditoria(req.user.username, 'INCLUIR', 'Livro Tombo', `${codFinal} - ${descricao}`, tx);
    return newId;
  });

  res.json({ id, codigo: codFinal, ok: true });
}));

router.put('/api/tombo/:id', authRequired, asyncHandler(async (req, res) => {
  const { codigo, descricao, categoria, fornecedor_id, data_aquisicao, valor_aquisicao, vida_util_meses, localizacao, conta_ativo, conta_banco, status } = req.body || {};
  await runSql(
    `UPDATE tombo SET codigo=?, descricao=?, categoria=?, fornecedor_id=?, data_aquisicao=?, valor_aquisicao=?, vida_util_meses=?, localizacao=?, conta_ativo=?, conta_banco=?, status=? WHERE id=?`,
    [codigo.trim(), descricao, categoria || '', fornecedor_id ? Number(fornecedor_id) : null, data_aquisicao, Number(valor_aquisicao), Number(vida_util_meses) || 60, localizacao || '', conta_ativo || '', conta_banco || '', status || 'Ativo', req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Livro Tombo', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

router.delete('/api/tombo/:id', authRequired, asyncHandler(async (req, res) => {
  await runSql('DELETE FROM tombo WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Livro Tombo', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

module.exports = router;