const express = require('express');
const { queryAll, queryOne, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/notas-fiscais', authRequired, asyncHandler(async (req, res) => {
  const { tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, valor_pago, conta_banco, conta_contrapartida, status_financeiro, integrar, vincular_caixa_id } = req.body || {};
  if (!numero || !data_emissao || !valor_total) {
    throw new AppError('Informe número, data e valor da nota.', 400);
  }
  if (chave) {
    const jaExiste = await queryOne('SELECT id FROM notas_fiscais WHERE chave = ?', [chave]);
    if (jaExiste) throw new AppError('Esta Nota Fiscal (mesma Chave de Acesso) já foi importada.', 400);
  }

  let finalParceiroId = parceiro_id ? Number(parceiro_id) : null;
  let finalParceiroNome = parceiro_nome || 'Não informado';
  let finalParceiroDoc = parceiro_doc || '';
  if (finalParceiroId) {
    const p = await queryOne('SELECT * FROM fornecedores WHERE id = ?', [finalParceiroId]);
    if (p) {
      if (!parceiro_nome) finalParceiroNome = p.nome;
      if (!parceiro_doc) finalParceiroDoc = p.doc || '';
    }
  }

  const val = Number(valor_total);
  const valPago = (valor_pago !== undefined && valor_pago !== null && String(valor_pago).trim() !== '') ? Number(valor_pago) : null;
  const valFin = (valPago !== null && valPago > 0) ? valPago : val;

  const nfId = await withTransaction(async (tx) => {
    const newNfId = await tx.runSql(
      `INSERT INTO notas_fiscais (tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, valor_pago, conta_banco, conta_contrapartida, status_financeiro, criado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tipo, numero, serie || '', chave || '', data_emissao, finalParceiroId, finalParceiroNome, finalParceiroDoc, descricao || '', val, valPago, conta_banco || '', conta_contrapartida || '', status_financeiro || 'Realizado', req.user.username]
    );

    if (vincular_caixa_id) {
      const cxExist = await tx.queryOne('SELECT * FROM caixa WHERE id = ?', [Number(vincular_caixa_id)]);
      if (cxExist) {
        await tx.runSql('UPDATE caixa SET nota_fiscal_id = ? WHERE id = ?', [newNfId, cxExist.id]);
        await tx.runSql('UPDATE notas_fiscais SET status_financeiro = ?, valor_pago = COALESCE(valor_pago, ?) WHERE id = ?', [cxExist.status || 'Realizado', cxExist.valor, newNfId]);
        const temDiario = await tx.queryOne('SELECT id FROM diario WHERE origem_id = ?', [cxExist.id]);
        if (!temDiario && conta_banco && conta_contrapartida) {
          const debito = cxExist.tipo === 'Entrada' ? conta_banco : conta_contrapartida;
          const credito = cxExist.tipo === 'Entrada' ? conta_contrapartida : conta_banco;
          await tx.runSql(
            `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
             VALUES (?, ?, ?, ?, ?, 'Conferência NF', ?, ?)`,
            [data_emissao, `NF ${tipo} nº ${numero} - ${finalParceiroNome}`, debito, credito, val, cxExist.id, req.user.username]
          );
        }
        await registrarAuditoria(req.user.username, 'VINCULAR_NF_CAIXA', 'Conferência', `NF ${numero} vinculada ao Caixa #${cxExist.id}`, tx);
      }
    } else if ((integrar === true || integrar === '1') && conta_banco && conta_contrapartida) {
      const tipoCaixa = tipo === 'Emitida' ? 'Entrada' : 'Saída';
      const st = status_financeiro || 'Realizado';
      const contab = st === 'Realizado' ? 1 : 0;
      const hist = `NF ${tipo} nº ${numero}${serie ? '/' + serie : ''} - ${finalParceiroNome}`;
      const cxId = await tx.runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, nota_fiscal_id, contabilizado, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [data_emissao, tipoCaixa, hist, `NF ${tipo}`, valFin, st, conta_banco, conta_contrapartida, finalParceiroId, newNfId, contab, req.user.username]
      );
      if (contab === 1) {
        const debito = tipoCaixa === 'Entrada' ? conta_banco : conta_contrapartida;
        const credito = tipoCaixa === 'Entrada' ? conta_contrapartida : conta_banco;
        await tx.runSql(
          `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [data_emissao, hist, debito, credito, valFin, `NF ${tipo}`, cxId, req.user.username]
        );
      }
    }

    await registrarAuditoria(req.user.username, 'INCLUIR', 'Notas Fiscais', `NF ${tipo} nº ${numero} - R$ ${val}`, tx);
    return newNfId;
  });

  res.json({ id: nfId, ok: true });
}));

router.post('/api/notas-fiscais/:id/lancar-caixa', authRequired, asyncHandler(async (req, res) => {
  const nf = await queryOne('SELECT * FROM notas_fiscais WHERE id = ?', [req.params.id]);
  if (!nf) throw new AppError('Nota Fiscal não encontrada.', 404);

  const ja = await queryOne('SELECT id FROM caixa WHERE nota_fiscal_id = ?', [nf.id]);
  if (ja) throw new AppError('Esta Nota Fiscal já está lançada no Fluxo de Caixa.', 400);
  if (!nf.conta_banco || !nf.conta_contrapartida) {
    throw new AppError('Defina Conta Banco e Conta Contábil nesta Nota Fiscal antes de lançar.', 400);
  }

  const tipoCaixa = nf.tipo === 'Emitida' ? 'Entrada' : 'Saída';
  const st = nf.status_financeiro || 'Realizado';
  const contab = st === 'Realizado' ? 1 : 0;
  const hist = `NF ${nf.tipo} nº ${nf.numero}${nf.serie ? '/' + nf.serie : ''} - ${nf.parceiro_nome || ''}`;
  const valFin = (nf.valor_pago && Number(nf.valor_pago) > 0) ? Number(nf.valor_pago) : Number(nf.valor_total);

  const cxId = await withTransaction(async (tx) => {
    const newCxId = await tx.runSql(
      `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, nota_fiscal_id, contabilizado, criado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [nf.data_emissao, tipoCaixa, hist, `NF ${nf.tipo}`, valFin, st, nf.conta_banco, nf.conta_contrapartida, nf.parceiro_id || null, nf.id, contab, req.user.username]
    );
    if (contab === 1) {
      const debito = tipoCaixa === 'Entrada' ? nf.conta_banco : nf.conta_contrapartida;
      const credito = tipoCaixa === 'Entrada' ? nf.conta_contrapartida : nf.conta_banco;
      await tx.runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [nf.data_emissao, hist, debito, credito, valFin, `NF ${nf.tipo}`, newCxId, req.user.username]
      );
    }
    await registrarAuditoria(req.user.username, 'LANCAR_NF_CAIXA', 'Notas Fiscais', `NF nº ${nf.numero} lançada no Caixa`, tx);
    return newCxId;
  });

  res.json({ ok: true, cxId });
}));

router.put('/api/notas-fiscais/:id', authRequired, asyncHandler(async (req, res) => {
  const { tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, valor_pago, conta_banco, conta_contrapartida, status_financeiro, vincular_caixa_id } = req.body || {};
  const valPago = (valor_pago !== undefined && valor_pago !== null && String(valor_pago).trim() !== '') ? Number(valor_pago) : null;
  let finalNome = parceiro_nome || '';
  let finalDoc = parceiro_doc || '';

  if (parceiro_id) {
    const p = await queryOne('SELECT nome, doc FROM fornecedores WHERE id = ?', [Number(parceiro_id)]);
    if (p) { finalNome = p.nome; finalDoc = p.doc || finalDoc; }
  }

  await withTransaction(async (tx) => {
    await tx.runSql(
      `UPDATE notas_fiscais SET tipo=?, numero=?, serie=?, chave=?, data_emissao=?, parceiro_id=?, parceiro_nome=?, parceiro_doc=?, descricao=?, valor_total=?, valor_pago=?, conta_banco=?, conta_contrapartida=?, status_financeiro=? WHERE id=?`,
      [tipo, numero, serie || '', chave || '', data_emissao, parceiro_id ? Number(parceiro_id) : null, finalNome, finalDoc, descricao || '', Number(valor_total), valPago, conta_banco || '', conta_contrapartida || '', status_financeiro || 'Realizado', req.params.id]
    );
    if (vincular_caixa_id !== undefined) {
      const nfIdNum = Number(req.params.id);
      if (vincular_caixa_id && String(vincular_caixa_id).trim() !== '') {
        const cxIdNum = Number(vincular_caixa_id);
        await tx.runSql('UPDATE caixa SET nota_fiscal_id = NULL WHERE nota_fiscal_id = ? AND id != ?', [nfIdNum, cxIdNum]);
        const cxExist = await tx.queryOne('SELECT * FROM caixa WHERE id = ?', [cxIdNum]);
        if (cxExist) {
          await tx.runSql('UPDATE caixa SET nota_fiscal_id = ? WHERE id = ?', [nfIdNum, cxIdNum]);
          await tx.runSql('UPDATE notas_fiscais SET status_financeiro = ?, valor_pago = COALESCE(valor_pago, ?) WHERE id = ?', [cxExist.status || 'Realizado', cxExist.valor, nfIdNum]);
        }
      } else {
        await tx.runSql('UPDATE caixa SET nota_fiscal_id = NULL WHERE nota_fiscal_id = ?', [nfIdNum]);
      }
    }
    await registrarAuditoria(req.user.username, 'ALTERAR', 'Notas Fiscais', `ID ${req.params.id} - NF ${numero}`, tx);
  });

  res.json({ ok: true });
}));

router.delete('/api/notas-fiscais/:id', authRequired, asyncHandler(async (req, res) => {
  const nf = await queryOne('SELECT * FROM notas_fiscais WHERE id = ?', [req.params.id]);
  if (!nf) throw new AppError('Nota Fiscal não encontrada.', 404);

  const cx = await queryAll('SELECT * FROM caixa WHERE nota_fiscal_id = ?', [nf.id]);
  const pagos = cx.filter(x => x.status === 'Realizado');
  if (pagos.length > 0) {
    throw new AppError(
      `DEPENDÊNCIA DE BAIXA: A NF ${nf.numero} já possui recebimento/pagamento baixado no Financeiro. Desmarque o checkbox de baixa primeiro para depois excluir a Nota Fiscal.`,
      400
    );
  }

  await withTransaction(async (tx) => {
    for (const c of cx) {
      await tx.runSql('DELETE FROM diario WHERE origem_id = ?', [c.id]);
      await tx.runSql('DELETE FROM caixa WHERE id = ?', [c.id]);
    }
    await tx.runSql("DELETE FROM diario WHERE origem = 'Nota Fiscal' AND origem_id = ?", [nf.id]);
    await tx.runSql('DELETE FROM notas_fiscais WHERE id = ?', [nf.id]);
    await registrarAuditoria(req.user.username, 'EXCLUIR_NF_CASCATA', 'Nota Fiscal', `Excluiu NF ${nf.numero} e vínculos`, tx);
  });

  res.json({ ok: true });
}));

module.exports = router;