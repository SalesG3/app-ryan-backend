const express = require('express');
const { queryAll } = require('../config/database');
const { authRequired } = require('../middlewares/auth.middleware');
const { asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

function toNum(v) {
  if (v === null || v === undefined || v === '') return 0;
  const parsed = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
}

router.get('/api/bootstrap', authRequired, asyncHandler(async (req, res) => {
  const [
    empresas,
    plano_contas,
    fornecedores,
    contratosRaw,
    caixaRaw,
    diarioRaw,
    tomboRaw,
    folhaRaw,
    folhaProcRaw,
    notasRaw,
    regras_bancarias,
    modelos_email,
    usuarios,
    auditoria
  ] = await Promise.all([
    queryAll('SELECT * FROM empresas ORDER BY principal DESC, id ASC'),
    queryAll('SELECT * FROM plano_contas ORDER BY codigo'),
    queryAll(`
      SELECT f.*, pc.nome AS conta_contrapartida_nome
      FROM fornecedores f
      LEFT JOIN plano_contas pc ON pc.codigo = f.conta_contrapartida
      ORDER BY f.nome
    `),
    queryAll(`
      SELECT c.*, f.nome AS parceiro_nome
      FROM contratos c
      LEFT JOIN fornecedores f ON f.id = c.fornecedor_id
      ORDER BY c.id DESC
    `),
    queryAll(`
      SELECT cx.*, f.nome AS parceiro_nome, ct.numero AS contrato_numero, nf.numero AS nf_numero
      FROM caixa cx
      LEFT JOIN fornecedores f ON f.id = cx.fornecedor_id
      LEFT JOIN contratos ct ON ct.id = cx.contrato_id
      LEFT JOIN notas_fiscais nf ON nf.id = cx.nota_fiscal_id
      ORDER BY cx.data DESC, cx.id DESC
    `),
    queryAll('SELECT * FROM diario ORDER BY data DESC, id DESC'),
    queryAll(`
      SELECT t.*, f.nome AS fornecedor_nome
      FROM tombo t
      LEFT JOIN fornecedores f ON f.id = t.fornecedor_id
      ORDER BY t.codigo
    `),
    queryAll('SELECT * FROM folha ORDER BY nome'),
    queryAll('SELECT * FROM folha_processamentos ORDER BY id DESC'),
    queryAll(`
      SELECT nf.*, f.nome AS parceiro_cad_nome,
             (SELECT COUNT(*) FROM caixa cx WHERE cx.nota_fiscal_id = nf.id) AS lancada_caixa,
             (SELECT COALESCE(SUM(cx.valor), 0) FROM caixa cx WHERE cx.nota_fiscal_id = nf.id) AS valor_caixa,
             (SELECT cx.id FROM caixa cx WHERE cx.nota_fiscal_id = nf.id LIMIT 1) AS caixa_vinculado_id
      FROM notas_fiscais nf
      LEFT JOIN fornecedores f ON f.id = nf.parceiro_id
      ORDER BY nf.data_emissao DESC, nf.id DESC
    `),
    queryAll('SELECT * FROM regras_bancarias ORDER BY id DESC'),
    queryAll('SELECT * FROM modelos_email ORDER BY categoria, titulo'),
    queryAll('SELECT id, username, nome, perfil, ativo, criado_em FROM usuarios ORDER BY id'),
    queryAll('SELECT * FROM auditoria ORDER BY id DESC LIMIT 150')
  ]);

  // Normaliza campos numéricos para impedir R$ NaN no frontend
  const contratos = contratosRaw.map(c => ({ ...c, valor: toNum(c.valor) }));
  const caixa = caixaRaw.map(cx => ({
    ...cx,
    valor: toNum(cx.valor),
    contabilizado: toNum(cx.contabilizado),
    ignorar_dashboard: toNum(cx.ignorar_dashboard),
    dispensar_nf: toNum(cx.dispensar_nf)
  }));
  const diario = diarioRaw.map(d => ({
    ...d,
    valor: toNum(d.valor),
    estornado: toNum(d.estornado)
  }));
  const tombo = tomboRaw.map(t => ({
    ...t,
    valor_aquisicao: toNum(t.valor_aquisicao),
    vida_util_meses: toNum(t.vida_util_meses) || 60
  }));
  const folha = folhaRaw.map(f => ({
    ...f,
    salario_bruto: toNum(f.salario_bruto),
    beneficios: toNum(f.beneficios),
    descontos: toNum(f.descontos),
    incide_inss: toNum(f.incide_inss),
    incide_fgts: toNum(f.incide_fgts)
  }));
  const folha_processamentos = folhaProcRaw.map(p => ({
    ...p,
    qtd_colaboradores: toNum(p.qtd_colaboradores),
    total_bruto: toNum(p.total_bruto),
    total_inss: toNum(p.total_inss),
    total_fgts: toNum(p.total_fgts),
    total_liquido: toNum(p.total_liquido)
  }));
  const notas_fiscais = notasRaw.map(nf => ({
    ...nf,
    valor_total: toNum(nf.valor_total),
    valor_pago: nf.valor_pago !== null && nf.valor_pago !== undefined ? toNum(nf.valor_pago) : null,
    lancada_caixa: toNum(nf.lancada_caixa),
    valor_caixa: toNum(nf.valor_caixa)
  }));

  res.json({
    user: req.user,
    empresas,
    plano_contas,
    fornecedores,
    contratos,
    caixa,
    diario,
    tombo,
    folha,
    folha_processamentos,
    notas_fiscais,
    regras_bancarias,
    modelos_email,
    usuarios,
    auditoria
  });
}));

module.exports = router;