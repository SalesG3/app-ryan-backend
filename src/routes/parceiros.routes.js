const express = require('express');
const { queryOne, runSql } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/fornecedores', authRequired, asyncHandler(async (req, res) => {
  const { tipo_parceiro, nome, doc, categoria, conta_contrapartida, telefone, email, endereco, obs } = req.body || {};
  if (!nome) throw new AppError('Informe o nome ou razão social.', 400);

  const id = await runSql(
    'INSERT INTO fornecedores (tipo_parceiro, nome, doc, categoria, conta_contrapartida, telefone, email, endereco, obs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [tipo_parceiro || 'Fornecedor', nome.trim(), doc || '', categoria || '', conta_contrapartida || '', telefone || '', email || '', endereco || '', obs || '']
  );
  await registrarAuditoria(
    req.user.username,
    'INCLUIR',
    'Parceiro',
    `${tipo_parceiro || 'Fornecedor'} - ${nome}${conta_contrapartida ? ' (Contra-partida: ' + conta_contrapartida + ')' : ''}`
  );
  res.json({ id, ok: true });
}));

router.put('/api/fornecedores/:id', authRequired, asyncHandler(async (req, res) => {
  const { tipo_parceiro, nome, doc, categoria, conta_contrapartida, telefone, email, endereco, obs } = req.body || {};
  await runSql(
    'UPDATE fornecedores SET tipo_parceiro=?, nome=?, doc=?, categoria=?, conta_contrapartida=?, telefone=?, email=?, endereco=?, obs=? WHERE id=?',
    [tipo_parceiro || 'Fornecedor', nome.trim(), doc || '', categoria || '', conta_contrapartida || '', telefone || '', email || '', endereco || '', obs || '', req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Parceiro', `ID ${req.params.id} - ${nome}`);
  res.json({ ok: true });
}));

router.delete('/api/fornecedores/:id', authRequired, asyncHandler(async (req, res) => {
  const id = req.params.id;
  const c1 = Number((await queryOne('SELECT COUNT(*) AS t FROM contratos WHERE fornecedor_id = ?', [id])).t);
  const c2 = Number((await queryOne('SELECT COUNT(*) AS t FROM caixa WHERE fornecedor_id = ?', [id])).t);
  const c3 = Number((await queryOne('SELECT COUNT(*) AS t FROM notas_fiscais WHERE parceiro_id = ?', [id])).t);

  if (c1 + c2 + c3 > 0) {
    throw new AppError(
      `DEPENDÊNCIA DE CADASTRO: Este cliente/fornecedor está vinculado a ${c1} contrato(s), ${c2} lançamento(s) no caixa e ${c3} nota(s) fiscal(is). Remova os vínculos antes de excluir.`,
      400
    );
  }

  await runSql('DELETE FROM fornecedores WHERE id = ?', [id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Fornecedor', `ID ${id}`);
  res.json({ ok: true });
}));

module.exports = router;