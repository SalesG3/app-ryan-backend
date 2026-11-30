const express = require('express');
const { queryOne, runSql, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/caixa', authRequired, asyncHandler(async (req, res) => {
  const { data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, origem_banco, fitid, ignorar_dashboard, dispensar_nf, observacao } = req.body || {};
  if (!conta_banco || !conta_contrapartida) {
    throw new AppError('Selecione as contas contábeis.', 400);
  }
  const val = Number(valor);
  const st = status || 'Realizado';
  const contab = st === 'Realizado' ? 1 : 0;
  const igDash = (ignorar_dashboard === true || ignorar_dashboard === '1' || ignorar_dashboard === 1) ? 1 : 0;
  const dispNf = (dispensar_nf === true || dispensar_nf === '1' || dispensar_nf === 1) ? 1 : 0;

  const caixaId = await withTransaction(async (tx) => {
    const newId = await tx.runSql(
      `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, origem_banco, fitid, contabilizado, criado_por, ignorar_dashboard, dispensar_nf, observacao)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [data, tipo, descricao, categoria || 'Geral', val, st, conta_banco, conta_contrapartida, fornecedor_id ? Number(fornecedor_id) : null, contrato_id ? Number(contrato_id) : null, origem_banco || '', fitid || '', contab, req.user.username, igDash, dispNf, observacao || '']
    );
    if (contab === 1) {
      const debito = tipo === 'Entrada' ? conta_banco : conta_contrapartida;
      const credito = tipo === 'Entrada' ? conta_contrapartida : conta_banco;
      await tx.runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
         VALUES (?, ?, ?, ?, ?, 'Fluxo de Caixa', ?, ?)`,
        [data, descricao, debito, credito, val, newId, req.user.username]
      );
    }
    await registrarAuditoria(req.user.username, 'INCLUIR', 'Caixa', `${tipo} R$ ${val} - ${descricao}`, tx);
    return newId;
  });

  res.json({ id: caixaId, ok: true });
}));

router.put('/api/caixa/:id', authRequired, asyncHandler(async (req, res) => {
  const { data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, ignorar_dashboard, dispensar_nf, observacao } = req.body || {};
  const igDash = (ignorar_dashboard === true || ignorar_dashboard === '1' || ignorar_dashboard === 1) ? 1 : 0;
  const dispNf = (dispensar_nf === true || dispensar_nf === '1' || dispensar_nf === 1) ? 1 : 0;

  await runSql(
    `UPDATE caixa SET data=?, tipo=?, descricao=?, categoria=?, valor=?, status=?, conta_banco=?, conta_contrapartida=?, fornecedor_id=?, contrato_id=?, ignorar_dashboard=?, dispensar_nf=?, observacao=? WHERE id=?`,
    [data, tipo, descricao, categoria || 'Geral', Number(valor), status || 'Realizado', conta_banco || '', conta_contrapartida || '', fornecedor_id ? Number(fornecedor_id) : null, contrato_id ? Number(contrato_id) : null, igDash, dispNf, observacao || '', req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Caixa', `ID ${req.params.id} - ${descricao}`);
  res.json({ ok: true });
}));

router.post('/api/caixa/:id/baixar', authRequired, asyncHandler(async (req, res) => {
  const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
  if (!item) throw new AppError('Lançamento não encontrado.', 404);
  if (item.status === 'Realizado') return res.json({ ok: true });

  const cb = item.conta_banco || '1.1.1.02';
  const contaTransitoria = item.tipo === 'Entrada' ? '1.1.2.01' : '2.1.1.01';
  const cc = Number(item.contabilizado) === 1 ? contaTransitoria : (item.conta_contrapartida || contaTransitoria);
  const debito = item.tipo === 'Entrada' ? cb : cc;
  const credito = item.tipo === 'Entrada' ? cc : cb;
  const dataBaixa = (req.body && req.body.data_baixa) ? req.body.data_baixa : new Date().toISOString().substring(0, 10);

  await withTransaction(async (tx) => {
    await tx.runSql('UPDATE caixa SET status = ?, contabilizado = 1 WHERE id = ?', ['Realizado', item.id]);
    await tx.runSql(
      `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
       VALUES (?, ?, ?, ?, ?, 'Baixa Caixa', ?, ?)`,
      [dataBaixa, `Baixa (${item.tipo === 'Entrada' ? 'Recebimento' : 'Pagamento'}): ${item.descricao}`, debito, credito, Number(item.valor), item.id, req.user.username]
    );
    if (item.nota_fiscal_id) {
      await tx.runSql('UPDATE notas_fiscais SET status_financeiro = ? WHERE id = ?', ['Realizado', item.nota_fiscal_id]);
    }
    await registrarAuditoria(req.user.username, 'BAIXAR_FASE2', 'Caixa', `ID ${item.id} - ${item.descricao}`, tx);
  });

  res.json({ ok: true });
}));

router.post('/api/caixa/:id/estornar-baixa', authRequired, asyncHandler(async (req, res) => {
  const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
  if (!item) throw new AppError('Lançamento não encontrado.', 404);
  if (item.status !== 'Realizado') throw new AppError('Este lançamento não está baixado.', 400);

  const novoStatus = item.tipo === 'Entrada' ? 'Emitida' : 'Liquidado';

  await withTransaction(async (tx) => {
    await tx.runSql('UPDATE caixa SET status = ? WHERE id = ?', [novoStatus, item.id]);
    await tx.runSql("DELETE FROM diario WHERE origem = 'Baixa Caixa' AND origem_id = ?", [item.id]);
    if (item.nota_fiscal_id) {
      await tx.runSql('UPDATE notas_fiscais SET status_financeiro = ? WHERE id = ?', [novoStatus, item.nota_fiscal_id]);
    }
    await registrarAuditoria(req.user.username, 'ESTORNAR_BAIXA', 'Caixa', `Estornou baixa do ID ${item.id} (${item.descricao})`, tx);
  });

  res.json({ ok: true, status: novoStatus });
}));

router.post('/api/caixa/:id/contabilizar-diario', authRequired, asyncHandler(async (req, res) => {
  const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
  if (!item) throw new AppError('Lançamento não encontrado.', 404);

  const ja = await queryOne('SELECT id FROM diario WHERE origem_id = ?', [item.id]);
  if (ja) throw new AppError('Este lançamento já possui registro no Livro Diário / Razão.', 400);
  if (!item.conta_banco || !item.conta_contrapartida) {
    throw new AppError('Defina Conta Banco e Contra-Partida neste lançamento antes de contabilizar.', 400);
  }

  const debito = item.tipo === 'Entrada' ? item.conta_banco : item.conta_contrapartida;
  const credito = item.tipo === 'Entrada' ? item.conta_contrapartida : item.conta_banco;

  await withTransaction(async (tx) => {
    await tx.runSql(
      `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
       VALUES (?, ?, ?, ?, ?, 'Conferência Caixa', ?, ?)`,
      [item.data, item.descricao, debito, credito, Number(item.valor), item.id, req.user.username]
    );
    await tx.runSql('UPDATE caixa SET contabilizado = 1 WHERE id = ?', [item.id]);
    await registrarAuditoria(req.user.username, 'CONTABILIZAR_DIARIO', 'Conferência', `Contabilizou Caixa #${item.id} no Diário/Razão`, tx);
  });

  res.json({ ok: true });
}));

router.post('/api/caixa/:id/dispensar-nf', authRequired, asyncHandler(async (req, res) => {
  const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
  if (!item) throw new AppError('Lançamento não encontrado.', 404);

  const { dispensar_nf, observacao } = req.body || {};
  const flag = (dispensar_nf === false || dispensar_nf === 0 || dispensar_nf === '0') ? 0 : 1;
  await runSql('UPDATE caixa SET dispensar_nf = ?, observacao = ? WHERE id = ?', [flag, observacao || '', item.id]);
  await registrarAuditoria(req.user.username, flag ? 'DISPENSAR_NF' : 'REATIVAR_NF', 'Conferência', `Caixa #${item.id}${observacao ? ' - Motivo: ' + observacao : ''}`);
  res.json({ ok: true });
}));

router.delete('/api/caixa/:id', authRequired, asyncHandler(async (req, res) => {
  const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
  if (!item) throw new AppError('Lançamento não encontrado.', 404);

  if (item.status === 'Realizado') {
    throw new AppError(
      'DEPENDÊNCIA DE BAIXA: Este lançamento já foi baixado (Pago/Recebido). Desmarque o checkbox de Baixa primeiro para estornar a movimentação bancária e só então excluir o registro.',
      400
    );
  }
  if (item.nota_fiscal_id) {
    throw new AppError(
      `DEPENDÊNCIA DE NOTA FISCAL: Este título está vinculado à Nota Fiscal #${item.nota_fiscal_id}. Exclua diretamente pela aba de Notas Fiscais para manter a amarração contábil.`,
      400
    );
  }
  if (item.origem_banco && item.origem_banco.startsWith('FOLHA:')) {
    throw new AppError(
      'DEPENDÊNCIA DE FOLHA: Este título foi gerado pelo processamento da Folha de Pagamento. Exclua o processamento na aba Folha de Pagamento para remover todos os vínculos.',
      400
    );
  }

  await withTransaction(async (tx) => {
    await tx.runSql("DELETE FROM diario WHERE origem IN ('Fluxo de Caixa', 'Baixa Caixa', 'Liquidação', 'Emissão NF') AND origem_id = ?", [item.id]);
    await tx.runSql('DELETE FROM caixa WHERE id = ?', [item.id]);
    await registrarAuditoria(req.user.username, 'EXCLUIR', 'Caixa', `ID ${item.id} - ${item.descricao}`, tx);
  });

  res.json({ ok: true });
}));

module.exports = router;