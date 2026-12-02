const mysql = require('mysql2/promise');

let pool = null;

function getPool() {
  if (!pool) {
    if (!process.env.MYSQL_URL) {
      throw new Error('Variável de ambiente MYSQL_URL não configurada.');
    }
    pool = mysql.createPool({
      uri: process.env.MYSQL_URL,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      charset: 'utf8mb4'
    });
  }
  return pool;
}

async function queryAll(sql, params = [], conn = null) {
  const executor = conn || getPool();
  const [rows] = await executor.execute(sql, params);
  return rows;
}

async function queryOne(sql, params = [], conn = null) {
  const rows = await queryAll(sql, params, conn);
  return rows.length ? rows[0] : null;
}

async function runSql(sql, params = [], conn = null) {
  const executor = conn || getPool();
  const [result] = await executor.execute(sql, params);
  return result.insertId || null;
}

async function execRaw(sql, params = [], conn = null) {
  const executor = conn || getPool();
  await executor.query(sql, params);
}

async function withTransaction(callback) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await callback({
      queryAll: (sql, params = []) => queryAll(sql, params, conn),
      queryOne: (sql, params = []) => queryOne(sql, params, conn),
      runSql: (sql, params = []) => runSql(sql, params, conn),
      execRaw: (sql, params = []) => execRaw(sql, params, conn)
    });
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  getPool,
  queryAll,
  queryOne,
  runSql,
  execRaw,
  withTransaction
};