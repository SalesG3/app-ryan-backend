const express = require('express');
const { queryOne, runSql, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/contratos', authRequired, asyncHandler(async (req, res) => {
  const { numero, tipo, fornecedor_id, parte, descricao, valor, inicio, fim, status, periodicidade, conta_banco, conta_codigo } = req.body || {};
  if (!fornecedor_id) throw new AppError('Selecione um Cliente/Fornecedor cadastrado.', 400);
  if (!conta_codigo) throw new AppError('Selecione a Conta Contábil.', 400);

  const parc = await queryOne('SELECT nome FROM fornecedores WHERE id = ?', [fornecedor_id]);
  const nomeParte = parc ? parc.nome : (parte || '');

  const id = await runSql(
    `INSERT INTO contratos (numero, tipo, parte, fornecedor_id, descricao, valor, inicio, fim, status, periodicidade, conta_banco, conta_codigo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [numero, tipo, nomeParte, Number(fornecedor_id), descricao || '', Number(valor), inicio || '', fim || '', status || 'Ativo', periodicidade || 'Mensal', conta_banco || '', conta_codigo]
  );
  await registrarAuditoria(req.user.username, 'INCLUIR', 'Contrato', `${numero} - ${nomeParte}`);
  res.json({ id, ok: true });
}));

router.put('/api/contratos/:id', authRequired, asyncHandler(async (req, res) => {
  const { numero, tipo, fornecedor_id, parte, descricao, valor, inicio, fim, status, periodicidade, conta_banco, conta_codigo } = req.body || {};
  const parc = fornecedor_id ? await queryOne('SELECT nome FROM fornecedores WHERE id = ?', [fornecedor_id]) : null;
  const nomeParte = parc ? parc.nome : (parte || '');

  await runSql(
    `UPDATE contratos SET numero=?, tipo=?, parte=?, fornecedor_id=?, descricao=?, valor=?, inicio=?, fim=?, status=?, periodicidade=?, conta_banco=?, conta_codigo=? WHERE id=?`,
    [numero, tipo, nomeParte, fornecedor_id ? Number(fornecedor_id) : null, descricao || '', Number(valor), inicio || '', fim || '', status || 'Ativo', periodicidade || 'Mensal', conta_banco || '', conta_codigo || '', req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Contrato', `ID ${req.params.id} - ${numero}`);
  res.json({ ok: true });
}));

router.post('/api/contratos/:id/gerar-lancamento', authRequired, asyncHandler(async (req, res) => {
  const c = await queryOne('SELECT * FROM contratos WHERE id = ?', [req.params.id]);
  if (!c) throw new AppError('Contrato não encontrado.', 404);
  if (!c.conta_codigo || !c.conta_banco) {
    throw new AppError('Defina Conta Caixa/Banco e Conta Contábil no contrato.', 400);
  }

  const hoje = new Date().toISOString().substring(0, 10);
  const tipoCaixa = c.tipo === 'Receita' ? 'Entrada' : 'Saída';
  const desc = `Contrato ${c.numero} - ${c.parte}${c.descricao ? ' (' + c.descricao + ')' : ''}`;
  const debito = tipoCaixa === 'Entrada' ? c.conta_banco : c.conta_codigo;
  const credito = tipoCaixa === 'Entrada' ? c.conta_codigo : c.conta_banco;

  const caixaId = await withTransaction(async (tx) => {
    const newCaixaId = await tx.runSql(
      `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, contabilizado, criado_por)
       VALUES (?, ?, ?, 'Contrato', ?, 'Realizado', ?, ?, ?, ?, 1, ?)`,
      [hoje, tipoCaixa, desc, Number(c.valor), c.conta_banco, c.conta_codigo, c.fornecedor_id || null, c.id, req.user.username]
    );
    await tx.runSql(
      `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
       VALUES (?, ?, ?, ?, ?, 'Contrato', ?, ?)`,
      [hoje, desc, debito, credito, Number(c.valor), newCaixaId, req.user.username]
    );
    await registrarAuditoria(req.user.username, 'FATURAR_CONTRATO', 'Contrato', `${c.numero} - R$ ${c.valor}`, tx);
    return newCaixaId;
  });

  res.json({ ok: true, caixaId });
}));

router.delete('/api/contratos/:id', authRequired, asyncHandler(async (req, res) => {
  const vinc = await queryOne('SELECT COUNT(*) AS total FROM caixa WHERE contrato_id = ?', [req.params.id]);
  if (vinc && Number(vinc.total) > 0) {
    throw new AppError(
      `DEPENDÊNCIA FINANCEIRA: Existem ${vinc.total} lançamento(s) no Fluxo de Caixa vinculados a este contrato. Exclua ou estorne os lançamentos vinculados antes de apagar o contrato.`,
      400
    );
  }
  await runSql('DELETE FROM contratos WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Contrato', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

module.exports = router;