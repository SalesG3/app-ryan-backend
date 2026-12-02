const { runSql } = require('../config/database');

async function registrarAuditoria(usuario, acao, entidade, detalhe, tx = null) {
  const agora = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const runner = tx ? tx.runSql : runSql;
  await runner(
    'INSERT INTO auditoria (data_hora, usuario, acao, entidade, detalhe) VALUES (?, ?, ?, ?, ?)',
    [agora, usuario || 'sistema', acao, entidade, detalhe || '']
  );
}

module.exports = { registrarAuditoria };