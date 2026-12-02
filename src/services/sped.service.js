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

function gerarConteudoSpedEcd({ emp, plano, diario, dtIni, dtFin, codMun, numOrd }) {
  const uf = (emp.cidade_uf || '').split('/').pop()?.trim().toUpperCase().substring(0, 2) || 'BA';
  const cnpj = spedDigits(emp.cnpj);
  const ie = spedDigits(emp.ie);
  const im = spedDigits(emp.im);

  const linhas = [];
  const b0 = [
    spedLine(['0000', 'LECD', spedDate(dtIni), spedDate(dtFin), emp.razao_social || 'EMPRESA NAO CADASTRADA', cnpj, uf, ie, codMun, im, '', '0', '0', '1', '0', '0', '', '', 'N', 'N', '', '0', '0']),
    spedLine(['0001', '0']),
    spedLine(['0007', '00', ''])
  ];
  b0.push(spedLine(['0990', String(b0.length + 1)]));
  linhas.push(...b0);

  const bI = [
    spedLine(['I001', '0']),
    spedLine(['I010', 'G', '9.00']),
    spedLine(['I030', 'TERMO DE ABERTURA', numOrd, 'LIVRO DIARIO GERAL', '', emp.razao_social || 'EMPRESA', '', cnpj, '', '', spedDate(dtFin), emp.cidade_uf || ''])
  ];

  const codNatMap = { Ativo: '01', Passivo: '02', 'Patrimônio Líquido': '03', Receita: '04', Despesa: '04' };
  for (const c of plano) {
    const nivel = c.codigo.split('.').length;
    const ctaSup = nivel > 1 ? c.codigo.split('.').slice(0, -1).join('.') : '';
    bI.push(spedLine(['I050', spedDate(dtIni), codNatMap[c.tipo] || '09', 'A', String(nivel), c.codigo, ctaSup, c.nome]));
  }

  bI.push(spedLine(['I150', spedDate(dtIni), spedDate(dtFin)]));
  for (const c of plano) {
    const deb = diario.filter(d => d.conta_debito === c.codigo).reduce((s, d) => s + Number(d.valor || 0), 0);
    const cre = diario.filter(d => d.conta_credito === c.codigo).reduce((s, d) => s + Number(d.valor || 0), 0);
    if (deb === 0 && cre === 0) continue;
    const saldo = c.natureza === 'Devedora' ? (deb - cre) : (cre - deb);
    const indFin = (c.natureza === 'Devedora' ? saldo >= 0 : saldo < 0) ? 'D' : 'C';
    bI.push(spedLine(['I155', c.codigo, '', '0,00', 'D', spedVal(deb), spedVal(cre), spedVal(saldo), indFin]));
  }

  for (const d of diario) {
    bI.push(spedLine(['I200', String(d.id), spedDate(d.data), spedVal(d.valor), 'N', '']));
    bI.push(spedLine(['I250', d.conta_debito, '', spedVal(d.valor), 'D', '', '', d.historico || 'LANCAMENTO CONTABIL', '']));
    bI.push(spedLine(['I250', d.conta_credito, '', spedVal(d.valor), 'C', '', '', d.historico || 'LANCAMENTO CONTABIL', '']));
  }
  bI.push(spedLine(['I990', String(bI.length + 1)]));
  linhas.push(...bI);

  const bJ = [
    spedLine(['J001', '0']),
    spedLine(['J005', spedDate(dtIni), spedDate(dtFin), '1', ''])
  ];
  let seqDre = 1;
  for (const c of plano.filter(x => x.tipo === 'Receita' || x.tipo === 'Despesa')) {
    const deb = diario.filter(d => d.conta_debito === c.codigo).reduce((s, d) => s + Number(d.valor || 0), 0);
    const cre = diario.filter(d => d.conta_credito === c.codigo).reduce((s, d) => s + Number(d.valor || 0), 0);
    const val = c.tipo === 'Receita' ? (cre - deb) : (deb - cre);
    if (val === 0) continue;
    const indGrp = c.tipo === 'Receita' ? 'R' : 'D';
    bJ.push(spedLine(['J150', String(seqDre++), c.codigo, 'D', '1', '', c.nome, '0,00', 'D', spedVal(val), indGrp, '']));
  }
  bJ.push(spedLine(['J900', 'TERMO DE ENCERRAMENTO', numOrd, 'LIVRO DIARIO GERAL', emp.razao_social || 'EMPRESA', '', spedDate(dtIni), spedDate(dtFin)]));
  if (emp.resp_nome) {
    bJ.push(spedLine(['J930', emp.resp_nome, spedDigits(emp.resp_cpf), emp.resp_cargo || 'ADMINISTRADOR', '203', '', emp.resp_email || '', spedDigits(emp.resp_telefone), uf, '', '', 'S']));
  }
  if (emp.cont_nome) {
    bJ.push(spedLine(['J930', emp.cont_nome, spedDigits(emp.cont_cpf), 'CONTADOR', '900', emp.cont_crc || '', emp.cont_email || '', spedDigits(emp.cont_telefone), uf, '', '', 'S']));
  }
  bJ.push(spedLine(['J990', String(bJ.length + 1)]));
  linhas.push(...bJ);

  linhas.push(...buildBloco9(linhas));
  return linhas.join('\r\n') + '\r\n';
}

function gerarConteudoSpedEfd({ emp, notas, dtIni, dtFin, codMun, indPerfil, indAtiv }) {
  const uf = (emp.cidade_uf || '').split('/').pop()?.trim().toUpperCase().substring(0, 2) || 'BA';
  const cnpj = spedDigits(emp.cnpj);
  const ie = spedDigits(emp.ie);
  const im = spedDigits(emp.im);

  const parceirosMap = new Map();
  for (const n of notas) {
    const codPart = n.parceiro_id ? `P${n.parceiro_id}` : `P_${spedDigits(n.parceiro_doc) || n.id}`;
    if (!parceirosMap.has(codPart)) {
      const docLimpo = spedDigits(n.parceiro_doc);
      parceirosMap.set(codPart, {
        cod: codPart,
        nome: n.parceiro_nome || 'PARTICIPANTE',
        cnpj: docLimpo.length === 14 ? docLimpo : '',
        cpf: docLimpo.length === 11 ? docLimpo : ''
      });
    }
  }

  const linhas = [];
  const b0 = [
    spedLine(['0000', '018', '0', spedDate(dtIni), spedDate(dtFin), emp.razao_social || 'EMPRESA NAO CADASTRADA', cnpj, '', uf, ie, codMun, im, '', indPerfil, indAtiv]),
    spedLine(['0001', '0']),
    spedLine(['0005', emp.nome_fantasia || emp.razao_social || 'EMPRESA', spedDigits(emp.cep), emp.endereco || '', '', '', '', spedDigits(emp.telefone), '', emp.email || '']),
    spedLine(['0100', emp.cont_nome || 'CONTADOR', spedDigits(emp.cont_cpf), emp.cont_crc || '', '', '', '', '', '', '', spedDigits(emp.cont_telefone), '', emp.cont_email || '', codMun])
  ];
  for (const p of parceirosMap.values()) {
    b0.push(spedLine(['0150', p.cod, p.nome, '1058', p.cnpj, p.cpf, '', codMun, '', '', '', '', '']));
  }
  b0.push(spedLine(['0990', String(b0.length + 1)]));
  linhas.push(...b0);

  linhas.push(spedLine(['B001', '1']), spedLine(['B990', '2']));

  const bC = [spedLine(['C001', notas.length ? '0' : '1'])];
  for (const n of notas) {
    const indOper = n.tipo === 'Emitida' ? '1' : '0';
    const indEmit = n.tipo === 'Emitida' ? '0' : '1';
    const codPart = n.parceiro_id ? `P${n.parceiro_id}` : `P_${spedDigits(n.parceiro_doc) || n.id}`;
    const chave = spedDigits(n.chave);
    const codMod = chave.length === 44 ? '55' : '01';
    const dtDoc = spedDate(n.data_emissao);
    bC.push(spedLine([
      'C100', indOper, indEmit, codPart, codMod, '00', n.serie || '1', spedDigits(n.numero) || '1',
      chave, dtDoc, dtDoc, spedVal(n.valor_total), '0', '0,00', '0,00', spedVal(n.valor_total),
      '9', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00'
    ]));
  }
  bC.push(spedLine(['C990', String(bC.length + 1)]));
  linhas.push(...bC);

  for (const blk of ['D', 'E', 'G', 'H', 'K', '1']) {
    linhas.push(spedLine([`${blk}001`, '1']), spedLine([`${blk}990`, '2']));
  }

  linhas.push(...buildBloco9(linhas));
  return linhas.join('\r\n') + '\r\n';
}

module.exports = { spedDigits, gerarConteudoSpedEcd, gerarConteudoSpedEfd };