const express = require('express');
const { queryAll, queryOne, runSql, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

function calcularINSS(salarioBruto) {
  const faixas = [
    { limite: 1518.00, aliquota: 0.075 },
    { limite: 2793.88, aliquota: 0.09 },
    { limite: 4190.83, aliquota: 0.12 },
    { limite: 8157.41, aliquota: 0.14 }
  ];
  let inss = 0;
  let anterior = 0;
  for (const f of faixas) {
    if (salarioBruto > anterior) {
      const base = Math.min(salarioBruto, f.limite) - anterior;
      inss += base * f.aliquota;
      anterior = f.limite;
    } else {
      break;
    }
  }
  return Number(inss.toFixed(2));
}

function calcularINSSColaborador(f) {
  if (Number(f.incide_inss) === 0) return 0;
  const salario = Number(f.salario_bruto) || 0;
  if (f.tipo_vinculo === 'Sócio / Pró-Labore') {
    const base = Math.min(salario, 8157.41);
    return Number((base * 0.11).toFixed(2));
  }
  return calcularINSS(salario);
}

router.post('/api/folha', authRequired, asyncHandler(async (req, res) => {
  const { nome, cpf, cargo, admissao, salario_bruto, beneficios, descontos, status, tipo_vinculo, incide_inss, incide_fgts } = req.body || {};
  const vinc = tipo_vinculo || 'CLT';
  const hasInss = (incide_inss === undefined || incide_inss === '' || incide_inss === '1' || incide_inss === 1 || incide_inss === true) ? 1 : 0;
  const hasFgts = (incide_fgts === undefined || incide_fgts === '' || incide_fgts === '1' || incide_fgts === 1 || incide_fgts === true) ? 1 : 0;

  const id = await runSql(
    `INSERT INTO folha (nome, cpf, cargo, admissao, salario_bruto, beneficios, descontos, status, tipo_vinculo, incide_inss, incide_fgts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [nome, cpf || '', cargo || '', admissao || '', Number(salario_bruto), Number(beneficios) || 0, Number(descontos) || 0, status || 'Ativo', vinc, hasInss, hasFgts]
  );
  await registrarAuditoria(req.user.username, 'INCLUIR', 'Colaborador', `${nome} (${vinc})`);
  res.json({ id, ok: true });
}));

router.put('/api/folha/:id', authRequired, asyncHandler(async (req, res) => {
  const { nome, cpf, cargo, admissao, salario_bruto, beneficios, descontos, status, tipo_vinculo, incide_inss, incide_fgts } = req.body || {};
  const vinc = tipo_vinculo || 'CLT';
  const hasInss = (incide_inss === '1' || incide_inss === 1 || incide_inss === true) ? 1 : 0;
  const hasFgts = (incide_fgts === '1' || incide_fgts === 1 || incide_fgts === true) ? 1 : 0;

  await runSql(
    `UPDATE folha SET nome=?, cpf=?, cargo=?, admissao=?, salario_bruto=?, beneficios=?, descontos=?, status=?, tipo_vinculo=?, incide_inss=?, incide_fgts=? WHERE id=?`,
    [nome, cpf || '', cargo || '', admissao || '', Number(salario_bruto), Number(beneficios) || 0, Number(descontos) || 0, status || 'Ativo', vinc, hasInss, hasFgts, req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Colaborador', `ID ${req.params.id} (${vinc})`);
  res.json({ ok: true });
}));

router.delete('/api/folha/:id', authRequired, asyncHandler(async (req, res) => {
  await runSql('DELETE FROM folha WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Colaborador', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

router.post('/api/folha/processar', authRequired, asyncHandler(async (req, res) => {
  const { competencia, conta_banco, conta_salarios, conta_encargos, conta_passivo_enc, gerar_inss, gerar_fgts } = req.body || {};
  const comp = competencia || new Date().toISOString().substring(0, 7);
  if (!conta_banco || !conta_salarios) throw new AppError('Selecione as contas contábeis.', 400);

  const ativos = await queryAll("SELECT * FROM folha WHERE status = 'Ativo'");
  if (!ativos.length) throw new AppError('Nenhum colaborador ativo.', 400);

  const aplicarInssLote = !(gerar_inss === '0' || gerar_inss === 0 || gerar_inss === false);
  const aplicarFgtsLote = !(gerar_fgts === '0' || gerar_fgts === 0 || gerar_fgts === false);

  let totalLiquido = 0, totalINSS = 0, totalFGTS = 0, totalBruto = 0;
  for (const f of ativos) {
    const salBruto = Number(f.salario_bruto) || 0;
    const benef = Number(f.beneficios) || 0;
    const desc = Number(f.descontos) || 0;
    const inss = aplicarInssLote ? calcularINSSColaborador(f) : 0;
    const incFgtsColab = f.incide_fgts === undefined || f.incide_fgts === null ? 1 : Number(f.incide_fgts);
    const fgts = (aplicarFgtsLote && incFgtsColab === 1) ? Number((salBruto * 0.08).toFixed(2)) : 0;
    const liq = Number((salBruto + benef - inss - desc).toFixed(2));
    totalBruto += salBruto + benef;
    totalINSS += inss;
    totalFGTS += fgts;
    totalLiquido += liq;
  }

  await withTransaction(async (tx) => {
    const procId = await tx.runSql(
      `INSERT INTO folha_processamentos (competencia, qtd_colaboradores, total_bruto, total_inss, total_fgts, total_liquido, processado_por) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [comp, ativos.length, Number(totalBruto.toFixed(2)), Number(totalINSS.toFixed(2)), Number(totalFGTS.toFixed(2)), Number(totalLiquido.toFixed(2)), req.user.username]
    );

    const dataLanc = `${comp}-28`;
    const cxSal = await tx.runSql(
      `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, origem_banco, contabilizado, criado_por)
       VALUES (?, 'Saída', ?, 'Folha de Pagamento', ?, 'Pendente', ?, ?, ?, 1, ?)`,
      [dataLanc, `Folha Salarial / Pró-Labore (${comp}) - ${ativos.length} colab.`, Number(totalLiquido.toFixed(2)), conta_banco, conta_salarios, `FOLHA:${procId}`, req.user.username]
    );
    await tx.runSql(
      `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por) VALUES (?, ?, ?, ?, ?, 'Folha', ?, ?)`,
      [dataLanc, `Provisão Folha / Pró-Labore (${comp})`, conta_salarios, '2.1.2.01', Number(totalLiquido.toFixed(2)), cxSal, req.user.username]
    );

    const totalEncargos = Number((totalINSS + totalFGTS).toFixed(2));
    if (totalEncargos > 0 && conta_encargos && conta_passivo_enc) {
      const partes = [];
      if (totalINSS > 0) partes.push(`INSS R$ ${totalINSS.toFixed(2)}`);
      if (totalFGTS > 0) partes.push(`FGTS R$ ${totalFGTS.toFixed(2)}`);
      const cxEnc = await tx.runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, origem_banco, contabilizado, criado_por)
         VALUES (?, 'Saída', ?, 'Encargos Sociais', ?, 'Pendente', ?, ?, ?, 1, ?)`,
        [dataLanc, `Encargos Folha (${comp}) - ${partes.join(' + ')}`, totalEncargos, conta_banco, conta_encargos, `FOLHA:${procId}`, req.user.username]
      );
      await tx.runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por) VALUES (?, ?, ?, ?, ?, 'Folha', ?, ?)`,
        [dataLanc, `Provisão Encargos Sociais (${comp})`, conta_encargos, conta_passivo_enc, totalEncargos, cxEnc, req.user.username]
      );
    }

    await registrarAuditoria(req.user.username, 'PROCESSAR_FOLHA', 'Folha', `Competência ${comp} (INSS: R$ ${totalINSS.toFixed(2)}, FGTS: R$ ${totalFGTS.toFixed(2)})`, tx);
  });

  res.json({ ok: true, totalLiquido, totalINSS, totalFGTS, totalBruto });
}));

router.delete('/api/folha-processamentos/:id', authRequired, asyncHandler(async (req, res) => {
  const proc = await queryOne('SELECT * FROM folha_processamentos WHERE id = ?', [req.params.id]);
  if (!proc) throw new AppError('Processamento não encontrado.', 404);

  const vinculados = await queryAll(
    "SELECT * FROM caixa WHERE origem_banco = ? OR (categoria IN ('Folha de Pagamento', 'Encargos Sociais') AND descricao LIKE ?)",
    [`FOLHA:${proc.id}`, `%(${proc.competencia})%`]
  );
  const jaPagos = vinculados.filter(v => v.status === 'Realizado');
  if (jaPagos.length > 0) {
    const ids = jaPagos.map(x => '#' + x.id).join(', ');
    throw new AppError(
      `BLOQUEIO POR DEPENDÊNCIA: Não é possível excluir a Folha (${proc.competencia}) pois existem ${jaPagos.length} pagamento(s) já baixado(s) no Fluxo de Caixa (${ids}). Volte ao Fluxo de Caixa, desmarque o checkbox de baixa desses itens e tente excluir a folha novamente.`,
      400
    );
  }

  await withTransaction(async (tx) => {
    for (const v of vinculados) {
      await tx.runSql('DELETE FROM diario WHERE origem_id = ?', [v.id]);
      await tx.runSql('DELETE FROM caixa WHERE id = ?', [v.id]);
    }
    await tx.runSql("DELETE FROM diario WHERE origem = 'Folha' AND historico LIKE ?", [`%(${proc.competencia})%`]);
    await tx.runSql('DELETE FROM folha_processamentos WHERE id = ?', [proc.id]);
    await registrarAuditoria(req.user.username, 'EXCLUIR_FOLHA_CASCATA', 'Folha', `Excluiu folha ${proc.competencia} e ${vinculados.length} lançamentos vinculados`, tx);
  });

  res.json({ ok: true, removidos: vinculados.length });
}));

module.exports = router;