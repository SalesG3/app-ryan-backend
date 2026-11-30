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

function getModelosEmailPadrao() {
  return [
    {
      titulo: 'Envio de Nota Fiscal (NFS-e / NF-e)',
      categoria: 'Nota Fiscal',
      destinatario_padrao: '',
      assunto: 'Nota Fiscal nº {{NUMERO_NF}} - {{EMPRESA}} ({{COMPETENCIA}})',
      corpo: `Prezado(a) {{CLIENTE}},\n\nSegue em anexo a Nota Fiscal nº {{NUMERO_NF}}, referente aos serviços prestados na competência {{COMPETENCIA}}, no valor de {{VALOR}}.\n\nDescrição: {{DESCRICAO}}\n\nDados para pagamento:\nEmpresa: {{EMPRESA}}\nCNPJ: {{CNPJ_EMPRESA}}\n\nQualquer dúvida, estamos à disposição.\n\nAtenciosamente,\n{{EMPRESA}}`
    },
    {
      titulo: 'Envio de DARF / Guia de Impostos',
      categoria: 'DARF / Impostos',
      destinatario_padrao: '',
      assunto: 'Guia DARF / Imposto - Competência {{COMPETENCIA}} - {{EMPRESA}}',
      corpo: `Olá,\n\nSegue em anexo a guia DARF / tributo referente à competência {{COMPETENCIA}}, no valor de {{VALOR}}, com vencimento em {{DATA}}.\n\nPor favor, confirmar o recebimento e enviar o comprovante após o pagamento.\n\nAtenciosamente,\n{{EMPRESA}}\nCNPJ: {{CNPJ_EMPRESA}}`
    },
    {
      titulo: 'Envio de Contrato para Assinatura',
      categoria: 'Contratos',
      destinatario_padrao: '',
      assunto: 'Contrato nº {{CONTRATO}} - {{EMPRESA}}',
      corpo: `Prezado(a) {{CLIENTE}},\n\nConforme alinhado, segue em anexo o Contrato nº {{CONTRATO}} para conferência e assinatura.\n\nValor mensal/total: {{VALOR}}\nObjeto: {{DESCRICAO}}\n\nFicamos no aguardo da via assinada para darmos prosseguimento.\n\nAtenciosamente,\n{{EMPRESA}}\nCNPJ: {{CNPJ_EMPRESA}}`
    },
    {
      titulo: 'Lembrete de Pagamento / Cobrança',
      categoria: 'Cobrança',
      destinatario_padrao: '',
      assunto: 'Lembrete de Vencimento - NF {{NUMERO_NF}} - {{EMPRESA}}',
      corpo: `Prezado(a) {{CLIENTE}},\n\nLembramos que a Nota Fiscal nº {{NUMERO_NF}} no valor de {{VALOR}} encontra-se com vencimento próximo ({{DATA}}).\n\nCaso o pagamento já tenha sido efetuado, por favor desconsidere este e-mail e nos encaminhe o comprovante.\n\nAtenciosamente,\n{{EMPRESA}}`
    },
    {
      titulo: 'Fechamento Mensal para Contabilidade',
      categoria: 'Contabilidade',
      destinatario_padrao: '',
      assunto: 'Documentos Contábeis {{COMPETENCIA}} - {{EMPRESA}}',
      corpo: `Prezado(a) Contador(a),\n\nEncaminho em anexo os documentos referentes ao fechamento da competência {{COMPETENCIA}} da empresa {{EMPRESA}} (CNPJ {{CNPJ_EMPRESA}}):\n- Extratos bancários (OFX/PDF)\n- Notas Fiscais emitidas e recebidas (XML/PDF)\n- Comprovantes de pagamentos e folha\n\nFicamos à disposição para qualquer esclarecimento.\n\nAtenciosamente,\n{{EMPRESA}}`
    }
  ];
}

function spedDigits(s) { return String(s || '').replace(/\D/g, ''); }
function spedClean(s) { return String(s || '').replace(/[\|\r\n]+/g, ' ').trim(); }
function spedDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}${m[2]}${m[1]}` : '';
}
function spedVal(v) { return Math.abs(Number(v || 0)).toFixed(2).replace('.', ','); }
function spedLine(arr) { return '|' + arr.map(x => spedClean(x)).join('|') + '|'; }

function buildBloco9(linhas) {
  const counts = {};
  for (const l of linhas) {
    const reg = l.split('|')[1];
    if (reg) counts[reg] = (counts[reg] || 0) + 1;
  }
  const b9 = [spedLine(['9001', '0'])];
  const regsOrdenados = Object.keys(counts).sort();
  counts['9001'] = 1;
  counts['9990'] = 1;
  counts['9999'] = 1;
  counts['9900'] = regsOrdenados.length + 4;
  for (const r of Object.keys(counts).sort()) {
    b9.push(spedLine(['9900', r, String(counts[r])]));
  }
  b9.push(spedLine(['9990', String(b9.length + 2)]));
  const totalGeral = linhas.length + b9.length + 1;
  b9.push(spedLine(['9999', String(totalGeral)]));
  return b9;
}

module.exports = {
  calcularINSS,
  calcularINSSColaborador,
  getModelosEmailPadrao,
  spedDigits,
  spedClean,
  spedDate,
  spedVal,
  spedLine,
  buildBloco9
};
