const express = require('express');
const { runSql, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/importar/extrato', authRequired, asyncHandler(async (req, res) => {
  const { banco, conta_banco, itens } = req.body || {};
  if (!conta_banco || !Array.isArray(itens) || !itens.length) {
    throw new AppError('Informe a conta bancária e pelo menos um lançamento para importar.', 400);
  }

  const resultado = await withTransaction(async (tx) => {
    let importados = 0;
    let duplicados = 0;

    for (const it of itens) {
      if (!it.conta_contrapartida) continue;
      const val = Math.abs(Number(it.valor));
      if (!val || !it.data) continue;

      let dup = null;
      if (it.fitid) dup = await tx.queryOne('SELECT id FROM caixa WHERE fitid = ? AND conta_banco = ?', [it.fitid, conta_banco]);
      if (!dup) dup = await tx.queryOne('SELECT id FROM caixa WHERE data = ? AND valor = ? AND descricao = ? AND conta_banco = ?', [it.data, val, it.descricao, conta_banco]);
      if (dup) { duplicados++; continue; }

      const tipo = it.tipo === 'Entrada' ? 'Entrada' : 'Saída';
      const cxId = await tx.runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, origem_banco, fitid, contabilizado, criado_por)
         VALUES (?, ?, ?, ?, ?, 'Realizado', ?, ?, ?, ?, ?, 1, ?)`,
        [it.data, tipo, it.descricao, it.categoria || `Extrato ${banco}`, val, conta_banco, it.conta_contrapartida, it.fornecedor_id ? Number(it.fornecedor_id) : null, banco, it.fitid || '', req.user.username]
      );
      const debito = tipo === 'Entrada' ? conta_banco : it.conta_contrapartida;
      const credito = tipo === 'Entrada' ? it.conta_contrapartida : conta_banco;
      await tx.runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [it.data, `[${banco}] ${it.descricao}`, debito, credito, val, `Extrato ${banco}`, cxId, req.user.username]
      );
      importados++;
    }

    await registrarAuditoria(req.user.username, 'IMPORTAR_EXTRATO', 'Financeiro', `${banco}: ${importados} importados, ${duplicados} ignorados`, tx);
    return { importados, duplicados };
  });

  res.json({ ok: true, ...resultado });
}));

router.post('/api/importar/notas-fiscais', authRequired, asyncHandler(async (req, res) => {
  const { itens } = req.body || {};
  if (!Array.isArray(itens) || !itens.length) {
    throw new AppError('Nenhuma Nota Fiscal selecionada para importar.', 400);
  }

  const resultado = await withTransaction(async (tx) => {
    let importadas = 0;
    let duplicadas = 0;

    for (const nf of itens) {
      if (!nf.numero || !nf.data_emissao || !nf.valor_total) continue;
      if (nf.chave) {
        const jaExiste = await tx.queryOne('SELECT id FROM notas_fiscais WHERE chave = ?', [nf.chave]);
        if (jaExiste) { duplicadas++; continue; }
      }
      const val = Number(nf.valor_total);
      const parcId = nf.parceiro_id ? Number(nf.parceiro_id) : null;
      const st = nf.status_financeiro || 'Realizado';

      const nfId = await tx.runSql(
        `INSERT INTO notas_fiscais (tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, conta_banco, conta_contrapartida, status_financeiro, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [nf.tipo, nf.numero, nf.serie || '1', nf.chave || '', nf.data_emissao, parcId, nf.parceiro_nome || 'Não informado', nf.parceiro_doc || '', nf.descricao || '', val, nf.conta_banco || '', nf.conta_contrapartida || '', st, req.user.username]
      );

      if (nf.integrar !== false && nf.conta_banco && nf.conta_contrapartida) {
        const tipoCaixa = nf.tipo === 'Emitida' ? 'Entrada' : 'Saída';
        const contab = st === 'Realizado' ? 1 : 0;
        const hist = `NF ${nf.tipo} nº ${nf.numero}${nf.serie ? '/' + nf.serie : ''} - ${nf.parceiro_nome || ''}`;
        const cxId = await tx.runSql(
          `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, nota_fiscal_id, contabilizado, criado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [nf.data_emissao, tipoCaixa, hist, `NF ${nf.tipo}`, val, st, nf.conta_banco, nf.conta_contrapartida, parcId, nfId, contab, req.user.username]
        );
        if (contab === 1) {
          const debito = tipoCaixa === 'Entrada' ? nf.conta_banco : nf.conta_contrapartida;
          const credito = tipoCaixa === 'Entrada' ? nf.conta_contrapartida : nf.conta_banco;
          await tx.runSql(
            `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [nf.data_emissao, hist, debito, credito, val, `XML NF ${nf.tipo}`, cxId, req.user.username]
          );
        }
      }
      importadas++;
    }

    await registrarAuditoria(req.user.username, 'IMPORTAR_XML_LOTE', 'Notas Fiscais', `${importadas} importadas, ${duplicadas} duplicadas`, tx);
    return { importadas, duplicadas };
  });

  res.json({ ok: true, ...resultado });
}));

router.post('/api/regras-bancarias', authRequired, asyncHandler(async (req, res) => {
  const { palavra_chave, conta_contrapartida, categoria, fornecedor_id } = req.body || {};
  if (!palavra_chave || !conta_contrapartida) {
    throw new AppError('Informe palavra-chave e conta contábil.', 400);
  }
  const id = await runSql(
    'INSERT INTO regras_bancarias (palavra_chave, conta_contrapartida, categoria, fornecedor_id) VALUES (?, ?, ?, ?)',
    [palavra_chave.trim(), conta_contrapartida, categoria || '', fornecedor_id ? Number(fornecedor_id) : null]
  );
  await registrarAuditoria(req.user.username, 'INCLUIR', 'Regra Bancária', `${palavra_chave} -> ${conta_contrapartida}`);
  res.json({ id, ok: true });
}));

router.delete('/api/regras-bancarias/:id', authRequired, asyncHandler(async (req, res) => {
  await runSql('DELETE FROM regras_bancarias WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

module.exports = router;