const express = require('express');
const { queryAll, queryOne, withTransaction } = require('../config/database');
const { spedDigits, gerarConteudoSpedEcd, gerarConteudoSpedEfd } = require('../services/sped.service');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired, adminRequired } = require('../middlewares/auth.middleware');
const { asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.get('/api/exportar/sped-ecd', authRequired, asyncHandler(async (req, res) => {
  const anoAtual = new Date().getFullYear();
  const dtIni = req.query.dt_ini || `${anoAtual}-01-01`;
  const dtFin = req.query.dt_fin || `${anoAtual}-12-31`;
  const codMun = spedDigits(req.query.cod_mun || '2927408') || '2927408';
  const numOrd = String(req.query.num_ord || '1');

  const emp = (await queryOne('SELECT * FROM empresas ORDER BY principal DESC, id ASC')) || {};
  const plano = await queryAll('SELECT * FROM plano_contas ORDER BY codigo');
  const diario = await queryAll('SELECT * FROM diario WHERE data >= ? AND data <= ? ORDER BY data ASC, id ASC', [dtIni, dtFin]);

  const conteudo = gerarConteudoSpedEcd({ emp, plano, diario, dtIni, dtFin, codMun, numOrd });
  await registrarAuditoria(req.user.username, 'EXPORTAR_SPED_ECD', 'Exportações', `SPED Contábil (ECD) ${dtIni} a ${dtFin} (${diario.length} lanç.)`);

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="SPED_ECD_${dtIni}_a_${dtFin}.txt"`);
  res.send(conteudo);
}));

router.get('/api/exportar/sped-efd', authRequired, asyncHandler(async (req, res) => {
  const hoje = new Date();
  const ym = hoje.toISOString().substring(0, 7);
  const dtIni = req.query.dt_ini || `${ym}-01`;
  const dtFin = req.query.dt_fin || `${ym}-31`;
  const codMun = spedDigits(req.query.cod_mun || '2927408') || '2927408';
  const indPerfil = (req.query.ind_perfil || 'A').toUpperCase();
  const indAtiv = String(req.query.ind_ativ || '1');

  const emp = (await queryOne('SELECT * FROM empresas ORDER BY principal DESC, id ASC')) || {};
  const notas = await queryAll('SELECT * FROM notas_fiscais WHERE data_emissao >= ? AND data_emissao <= ? ORDER BY data_emissao ASC, id ASC', [dtIni, dtFin]);

  const conteudo = gerarConteudoSpedEfd({ emp, notas, dtIni, dtFin, codMun, indPerfil, indAtiv });
  await registrarAuditoria(req.user.username, 'EXPORTAR_SPED_EFD', 'Exportações', `SPED Fiscal (EFD) ${dtIni} a ${dtFin} (${notas.length} NFs)`);

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="SPED_EFD_${dtIni}_a_${dtFin}.txt"`);
  res.send(conteudo);
}));

router.get('/api/backup/db', authRequired, asyncHandler(async (req, res) => {
  const tabelas = [
    'usuarios', 'empresas', 'plano_contas', 'fornecedores', 'contratos',
    'caixa', 'diario', 'tombo', 'folha', 'folha_processamentos',
    'notas_fiscais', 'regras_bancarias', 'auditoria', 'modelos_email'
  ];
  const dump = [
    `-- Backup SQL MySQL - Sistema da Empresa`,
    `-- Gerado em: ${new Date().toISOString()}`,
    `SET FOREIGN_KEY_CHECKS=0;\n`
  ];

  for (const t of tabelas) {
    const rows = await queryAll(`SELECT * FROM ${t}`);
    dump.push(`-- Tabela: ${t} (${rows.length} registros)`);
    if (rows.length > 0) {
      const cols = Object.keys(rows[0]);
      const colList = cols.map(c => `\`${c}\``).join(', ');
      for (const r of rows) {
        const vals = cols.map(c => {
          const v = r[c];
          if (v === null || v === undefined) return 'NULL';
          if (typeof v === 'number') return String(v);
          if (v instanceof Date) return `'${v.toISOString().slice(0, 19).replace('T', ' ')}'`;
          return `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
        });
        dump.push(`INSERT INTO \`${t}\` (${colList}) VALUES (${vals.join(', ')});`);
      }
    }
    dump.push('');
  }

  dump.push(`SET FOREIGN_KEY_CHECKS=1;`);
  const dataStr = new Date().toISOString().substring(0, 10);
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="empresa_backup_${dataStr}.sql"`);
  res.send(dump.join('\n'));
}));

router.get('/api/backup/json', authRequired, asyncHandler(async (req, res) => {
  const payload = {
    gerado_em: new Date().toISOString(),
    empresas: await queryAll('SELECT * FROM empresas'),
    plano_contas: await queryAll('SELECT * FROM plano_contas'),
    fornecedores: await queryAll('SELECT * FROM fornecedores'),
    contratos: await queryAll('SELECT * FROM contratos'),
    caixa: await queryAll('SELECT * FROM caixa'),
    diario: await queryAll('SELECT * FROM diario'),
    tombo: await queryAll('SELECT * FROM tombo'),
    folha: await queryAll('SELECT * FROM folha'),
    notas_fiscais: await queryAll('SELECT * FROM notas_fiscais'),
    regras_bancarias: await queryAll('SELECT * FROM regras_bancarias'),
    modelos_email: await queryAll('SELECT * FROM modelos_email')
  };
  res.setHeader('Content-Disposition', `attachment; filename="backup_sistema_${new Date().toISOString().substring(0, 10)}.json"`);
  res.json(payload);
}));

router.post('/api/admin/zerar-banco', authRequired, adminRequired, asyncHandler(async (req, res) => {
  const tabelas = [
    'empresas', 'plano_contas', 'fornecedores', 'contratos', 'caixa', 'diario',
    'tombo', 'folha', 'folha_processamentos', 'notas_fiscais', 'regras_bancarias', 'auditoria'
  ];

  await withTransaction(async (tx) => {
    for (const t of tabelas) {
      await tx.execRaw(`DELETE FROM ${t}`);
    }
    await registrarAuditoria(req.user.username, 'ZERAR_BANCO', 'Sistema', 'Todos os registros foram zerados', tx);
  });

  res.json({ ok: true });
}));

module.exports = router;