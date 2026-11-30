const mysql = require('mysql2/promise');
const { hashPassword } = require('./auth');
const { getModelosEmailPadrao } = require('./business');

let pool = null;

function getPool() {
  if (!pool) {
    if (!process.env.MYSQL_URL) {
      throw new Error('Variável de ambiente MYSQL_URL não configurada no Railway.');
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

async function saveDb() {
  return true;
}

async function queryAll(sql, params = []) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

async function queryOne(sql, params = []) {
  const rows = await queryAll(sql, params);
  return rows.length ? rows[0] : null;
}

async function runSql(sql, params = []) {
  const [result] = await getPool().execute(sql, params);
  return result.insertId || null;
}

async function execRaw(sql, params = []) {
  await getPool().query(sql, params);
}

async function ensureColumn(table, column, definition) {
  const cols = await queryAll(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS 
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (cols.length === 0) {
    await execRaw(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function registrarAuditoria(usuario, acao, entidade, detalhe) {
  const agora = new Date().toISOString().replace('T', ' ').substring(0, 19);
  await runSql(
    'INSERT INTO auditoria (data_hora, usuario, acao, entidade, detalhe) VALUES (?, ?, ?, ?, ?)',
    [agora, usuario || 'sistema', acao, entidade, detalhe || '']
  );
}

async function initSchema() {
  const tabelas = [
    `CREATE TABLE IF NOT EXISTS usuarios (
      id INT AUTO_INCREMENT PRIMARY KEY,
      username VARCHAR(100) UNIQUE NOT NULL,
      nome VARCHAR(255) NOT NULL,
      senha_hash VARCHAR(255) NOT NULL,
      perfil VARCHAR(50) DEFAULT 'Operador',
      ativo TINYINT DEFAULT 1,
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS empresas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      razao_social VARCHAR(255) NOT NULL,
      nome_fantasia VARCHAR(255),
      cnpj VARCHAR(30) NOT NULL,
      ie VARCHAR(50), im VARCHAR(50), regime_tributario VARCHAR(100), cnae VARCHAR(50),
      endereco TEXT, cidade_uf VARCHAR(100), cep VARCHAR(20), telefone VARCHAR(50), email VARCHAR(255),
      resp_nome VARCHAR(255), resp_cpf VARCHAR(20), resp_cargo VARCHAR(100), resp_telefone VARCHAR(50), resp_email VARCHAR(255),
      cont_nome VARCHAR(255), cont_cpf VARCHAR(20), cont_crc VARCHAR(50), cont_escritorio VARCHAR(255), cont_telefone VARCHAR(50), cont_email VARCHAR(255),
      principal TINYINT DEFAULT 1,
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS plano_contas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      codigo VARCHAR(50) UNIQUE NOT NULL,
      nome VARCHAR(255) NOT NULL,
      tipo VARCHAR(50) NOT NULL,
      natureza VARCHAR(50) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS fornecedores (
      id INT AUTO_INCREMENT PRIMARY KEY,
      tipo_parceiro VARCHAR(50) DEFAULT 'Fornecedor',
      nome VARCHAR(255) NOT NULL,
      doc VARCHAR(30),
      categoria VARCHAR(100),
      conta_contrapartida VARCHAR(50),
      telefone VARCHAR(50),
      email VARCHAR(255),
      endereco TEXT,
      obs TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS contratos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      numero VARCHAR(100) NOT NULL,
      tipo VARCHAR(50) NOT NULL,
      parte VARCHAR(255) NOT NULL,
      fornecedor_id INT,
      descricao TEXT,
      valor DOUBLE NOT NULL,
      inicio VARCHAR(30),
      fim VARCHAR(30),
      status VARCHAR(50) DEFAULT 'Ativo',
      periodicidade VARCHAR(50) DEFAULT 'Mensal',
      conta_banco VARCHAR(100),
      conta_codigo VARCHAR(50)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS caixa (
      id INT AUTO_INCREMENT PRIMARY KEY,
      data VARCHAR(30) NOT NULL,
      tipo VARCHAR(50) NOT NULL,
      descricao TEXT NOT NULL,
      categoria VARCHAR(100),
      valor DOUBLE NOT NULL,
      status VARCHAR(50) DEFAULT 'Realizado',
      conta_banco VARCHAR(100),
      conta_contrapartida VARCHAR(50),
      fornecedor_id INT,
      contrato_id INT,
      nota_fiscal_id INT,
      origem_banco VARCHAR(100),
      fitid VARCHAR(100),
      contabilizado TINYINT DEFAULT 0,
      ignorar_dashboard TINYINT DEFAULT 0,
      dispensar_nf TINYINT DEFAULT 0,
      observacao TEXT,
      criado_por VARCHAR(100)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS diario (
      id INT AUTO_INCREMENT PRIMARY KEY,
      data VARCHAR(30) NOT NULL,
      historico TEXT NOT NULL,
      conta_debito VARCHAR(50) NOT NULL,
      conta_credito VARCHAR(50) NOT NULL,
      valor DOUBLE NOT NULL,
      origem VARCHAR(50) DEFAULT 'Manual',
      origem_id INT,
      estornado TINYINT DEFAULT 0,
      criado_por VARCHAR(100),
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS tombo (
      id INT AUTO_INCREMENT PRIMARY KEY,
      codigo VARCHAR(50) UNIQUE NOT NULL,
      descricao TEXT NOT NULL,
      categoria VARCHAR(100),
      fornecedor_id INT,
      data_aquisicao VARCHAR(30) NOT NULL,
      valor_aquisicao DOUBLE NOT NULL,
      vida_util_meses INT DEFAULT 60,
      localizacao VARCHAR(255),
      conta_ativo VARCHAR(50),
      conta_banco VARCHAR(100),
      status VARCHAR(50) DEFAULT 'Ativo'
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS folha (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nome VARCHAR(255) NOT NULL,
      cpf VARCHAR(20),
      cargo VARCHAR(100),
      admissao VARCHAR(30),
      salario_bruto DOUBLE NOT NULL,
      beneficios DOUBLE DEFAULT 0,
      descontos DOUBLE DEFAULT 0,
      tipo_vinculo VARCHAR(50) DEFAULT 'CLT',
      incide_inss TINYINT DEFAULT 1,
      incide_fgts TINYINT DEFAULT 1,
      status VARCHAR(50) DEFAULT 'Ativo'
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS folha_processamentos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      competencia VARCHAR(20) NOT NULL,
      qtd_colaboradores INT NOT NULL,
      total_bruto DOUBLE NOT NULL,
      total_inss DOUBLE NOT NULL,
      total_fgts DOUBLE NOT NULL,
      total_liquido DOUBLE NOT NULL,
      processado_por VARCHAR(100),
      processado_em DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS notas_fiscais (
      id INT AUTO_INCREMENT PRIMARY KEY,
      tipo VARCHAR(50) NOT NULL,
      numero VARCHAR(50) NOT NULL,
      serie VARCHAR(20),
      chave VARCHAR(100),
      data_emissao VARCHAR(30) NOT NULL,
      parceiro_id INT,
      parceiro_nome VARCHAR(255) NOT NULL,
      parceiro_doc VARCHAR(30),
      descricao TEXT,
      valor_total DOUBLE NOT NULL,
      valor_pago DOUBLE,
      conta_banco VARCHAR(100),
      conta_contrapartida VARCHAR(50),
      status_financeiro VARCHAR(50) DEFAULT 'Realizado',
      criado_por VARCHAR(100),
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS regras_bancarias (
      id INT AUTO_INCREMENT PRIMARY KEY,
      palavra_chave VARCHAR(255) NOT NULL,
      conta_contrapartida VARCHAR(50) NOT NULL,
      categoria VARCHAR(100),
      fornecedor_id INT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS auditoria (
      id INT AUTO_INCREMENT PRIMARY KEY,
      data_hora VARCHAR(30) NOT NULL,
      usuario VARCHAR(100) NOT NULL,
      acao VARCHAR(100) NOT NULL,
      entidade VARCHAR(100) NOT NULL,
      detalhe TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

    `CREATE TABLE IF NOT EXISTS modelos_email (
      id INT AUTO_INCREMENT PRIMARY KEY,
      titulo VARCHAR(255) NOT NULL,
      categoria VARCHAR(100) DEFAULT 'Geral',
      destinatario_padrao VARCHAR(255),
      assunto VARCHAR(255) NOT NULL,
      corpo TEXT NOT NULL,
      criado_por VARCHAR(100),
      atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ];

  for (const sql of tabelas) {
    await execRaw(sql);
  }

  // Garante colunas extras caso as tabelas já existam no MySQL sem elas
  await ensureColumn('fornecedores', 'tipo_parceiro', "VARCHAR(50) DEFAULT 'Fornecedor'");
  await ensureColumn('fornecedores', 'conta_contrapartida', 'VARCHAR(50)');
  await ensureColumn('contratos', 'conta_banco', 'VARCHAR(100)');
  await ensureColumn('tombo', 'fornecedor_id', 'INT');
  await ensureColumn('tombo', 'conta_ativo', 'VARCHAR(50)');
  await ensureColumn('tombo', 'conta_banco', 'VARCHAR(100)');
  await ensureColumn('caixa', 'nota_fiscal_id', 'INT');
  await ensureColumn('caixa', 'origem_banco', 'VARCHAR(100)');
  await ensureColumn('caixa', 'fitid', 'VARCHAR(100)');
  await ensureColumn('caixa', 'ignorar_dashboard', 'TINYINT DEFAULT 0');
  await ensureColumn('caixa', 'dispensar_nf', 'TINYINT DEFAULT 0');
  await ensureColumn('caixa', 'observacao', 'TEXT');
  await ensureColumn('folha', 'tipo_vinculo', "VARCHAR(50) DEFAULT 'CLT'");
  await ensureColumn('folha', 'incide_inss', 'TINYINT DEFAULT 1');
  await ensureColumn('folha', 'incide_fgts', 'TINYINT DEFAULT 1');
  await ensureColumn('notas_fiscais', 'valor_pago', 'DOUBLE');

  const userCount = await queryOne('SELECT COUNT(*) AS total FROM usuarios');
  if (!userCount || Number(userCount.total) === 0) {
    await runSql(
      'INSERT INTO usuarios (username, nome, senha_hash, perfil, ativo) VALUES (?, ?, ?, ?, 1)',
      ['admin', 'Administrador', hashPassword('admin123'), 'Admin']
    );
  }

  const emailCount = await queryOne('SELECT COUNT(*) AS total FROM modelos_email');
  if (!emailCount || Number(emailCount.total) === 0) {
    for (const m of getModelosEmailPadrao()) {
      await runSql(
        'INSERT INTO modelos_email (titulo, categoria, destinatario_padrao, assunto, corpo, criado_por) VALUES (?, ?, ?, ?, ?, ?)',
        [m.titulo, m.categoria, m.destinatario_padrao, m.assunto, m.corpo, 'sistema']
      );
    }
  }
}

async function initDatabase() {
  const conn = await getPool().getConnection();
  conn.release();
  await initSchema();
  return { DB_TYPE: 'MySQL (Railway)', DB_CONNECTED: true };
}

module.exports = {
  initDatabase,
  saveDb,
  queryAll,
  queryOne,
  runSql,
  execRaw,
  registrarAuditoria,
  getPool
};
