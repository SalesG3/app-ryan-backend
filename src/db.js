const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const { hashPassword } = require('./auth');
const { getModelosEmailPadrao } = require('./business');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'dados');
const DB_PATH = path.join(DATA_DIR, 'empresa.db');
const SEED_DB_PATH = path.join(__dirname, 'dados_iniciais', 'empresa.db');

let db = null;

function ensureDataDirAndSeed() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  // No primeiro deploy no Railway (Volume vazio), copia automaticamente o banco com seus dados reais
  if (!fs.existsSync(DB_PATH) && fs.existsSync(SEED_DB_PATH)) {
    fs.copyFileSync(SEED_DB_PATH, DB_PATH);
    console.log(`[BACKEND] Banco inicial copiado de ${SEED_DB_PATH} para ${DB_PATH}`);
  }
}

function saveDb() {
  const data = db.export();
  const buffer = Buffer.from(data);
  const tempPath = DB_PATH + '.tmp';
  fs.writeFileSync(tempPath, buffer);
  fs.renameSync(tempPath, DB_PATH);
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows.length ? rows[0] : null;
}

function runSql(sql, params = []) {
  db.run(sql, params);
  const lastIdRow = queryOne('SELECT last_insert_rowid() AS id');
  saveDb();
  return lastIdRow ? lastIdRow.id : null;
}

function execRaw(sql, params = []) {
  db.run(sql, params);
}

function ensureColumn(table, column, definition) {
  const cols = queryAll(`PRAGMA table_info(${table})`);
  if (!cols.some(c => c.name === column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function registrarAuditoria(usuario, acao, entidade, detalhe) {
  const agora = new Date().toISOString().replace('T', ' ').substring(0, 19);
  db.run(
    'INSERT INTO auditoria (data_hora, usuario, acao, entidade, detalhe) VALUES (?, ?, ?, ?, ?)',
    [agora, usuario || 'sistema', acao, entidade, detalhe || '']
  );
  saveDb();
}

function initSchema() {
  db.run(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      nome TEXT NOT NULL,
      senha_hash TEXT NOT NULL,
      perfil TEXT DEFAULT 'Operador',
      ativo INTEGER DEFAULT 1,
      criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS empresas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      razao_social TEXT NOT NULL,
      nome_fantasia TEXT,
      cnpj TEXT NOT NULL,
      ie TEXT, im TEXT, regime_tributario TEXT, cnae TEXT,
      endereco TEXT, cidade_uf TEXT, cep TEXT, telefone TEXT, email TEXT,
      resp_nome TEXT, resp_cpf TEXT, resp_cargo TEXT, resp_telefone TEXT, resp_email TEXT,
      cont_nome TEXT, cont_cpf TEXT, cont_crc TEXT, cont_escritorio TEXT, cont_telefone TEXT, cont_email TEXT,
      principal INTEGER DEFAULT 1,
      criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS plano_contas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT UNIQUE NOT NULL,
      nome TEXT NOT NULL,
      tipo TEXT NOT NULL,
      natureza TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fornecedores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo_parceiro TEXT DEFAULT 'Fornecedor',
      nome TEXT NOT NULL, doc TEXT, categoria TEXT, conta_contrapartida TEXT,
      telefone TEXT, email TEXT, endereco TEXT, obs TEXT
    );
    CREATE TABLE IF NOT EXISTS contratos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      numero TEXT NOT NULL, tipo TEXT NOT NULL, parte TEXT NOT NULL,
      fornecedor_id INTEGER, descricao TEXT, valor REAL NOT NULL,
      inicio TEXT, fim TEXT, status TEXT DEFAULT 'Ativo',
      periodicidade TEXT DEFAULT 'Mensal', conta_banco TEXT, conta_codigo TEXT
    );
    CREATE TABLE IF NOT EXISTS caixa (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data TEXT NOT NULL, tipo TEXT NOT NULL, descricao TEXT NOT NULL,
      categoria TEXT, valor REAL NOT NULL, status TEXT DEFAULT 'Realizado',
      conta_banco TEXT, conta_contrapartida TEXT, fornecedor_id INTEGER,
      contrato_id INTEGER, nota_fiscal_id INTEGER, origem_banco TEXT,
      fitid TEXT, contabilizado INTEGER DEFAULT 0, criado_por TEXT
    );
    CREATE TABLE IF NOT EXISTS diario (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data TEXT NOT NULL, historico TEXT NOT NULL,
      conta_debito TEXT NOT NULL, conta_credito TEXT NOT NULL,
      valor REAL NOT NULL, origem TEXT DEFAULT 'Manual',
      origem_id INTEGER, estornado INTEGER DEFAULT 0,
      criado_por TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS tombo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT UNIQUE NOT NULL, descricao TEXT NOT NULL,
      categoria TEXT, fornecedor_id INTEGER, data_aquisicao TEXT NOT NULL,
      valor_aquisicao REAL NOT NULL, vida_util_meses INTEGER DEFAULT 60,
      localizacao TEXT, conta_ativo TEXT, conta_banco TEXT, status TEXT DEFAULT 'Ativo'
    );
    CREATE TABLE IF NOT EXISTS folha (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL, cpf TEXT, cargo TEXT, admissao TEXT,
      salario_bruto REAL NOT NULL, beneficios REAL DEFAULT 0,
      descontos REAL DEFAULT 0, status TEXT DEFAULT 'Ativo'
    );
    CREATE TABLE IF NOT EXISTS folha_processamentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      competencia TEXT NOT NULL, qtd_colaboradores INTEGER NOT NULL,
      total_bruto REAL NOT NULL, total_inss REAL NOT NULL,
      total_fgts REAL NOT NULL, total_liquido REAL NOT NULL,
      processado_por TEXT, processado_em TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS notas_fiscais (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL, numero TEXT NOT NULL, serie TEXT, chave TEXT,
      data_emissao TEXT NOT NULL, parceiro_id INTEGER, parceiro_nome TEXT NOT NULL,
      parceiro_doc TEXT, descricao TEXT, valor_total REAL NOT NULL,
      conta_banco TEXT, conta_contrapartida TEXT,
      status_financeiro TEXT DEFAULT 'Realizado',
      criado_por TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS regras_bancarias (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      palavra_chave TEXT NOT NULL, conta_contrapartida TEXT NOT NULL,
      categoria TEXT, fornecedor_id INTEGER
    );
    CREATE TABLE IF NOT EXISTS auditoria (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data_hora TEXT NOT NULL, usuario TEXT NOT NULL,
      acao TEXT NOT NULL, entidade TEXT NOT NULL, detalhe TEXT
    );
    CREATE TABLE IF NOT EXISTS modelos_email (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL, categoria TEXT DEFAULT 'Geral',
      destinatario_padrao TEXT, assunto TEXT NOT NULL, corpo TEXT NOT NULL,
      criado_por TEXT, atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  ensureColumn('fornecedores', 'tipo_parceiro', "TEXT DEFAULT 'Fornecedor'");
  ensureColumn('fornecedores', 'conta_contrapartida', 'TEXT');
  ensureColumn('contratos', 'conta_banco', 'TEXT');
  ensureColumn('tombo', 'fornecedor_id', 'INTEGER');
  ensureColumn('tombo', 'conta_ativo', 'TEXT');
  ensureColumn('tombo', 'conta_banco', 'TEXT');
  ensureColumn('caixa', 'nota_fiscal_id', 'INTEGER');
  ensureColumn('caixa', 'origem_banco', 'TEXT');
  ensureColumn('caixa', 'fitid', 'TEXT');
  ensureColumn('caixa', 'ignorar_dashboard', 'INTEGER DEFAULT 0');
  ensureColumn('folha', 'tipo_vinculo', "TEXT DEFAULT 'CLT'");
  ensureColumn('folha', 'incide_inss', 'INTEGER DEFAULT 1');
  ensureColumn('folha', 'incide_fgts', 'INTEGER DEFAULT 1');
  ensureColumn('notas_fiscais', 'valor_pago', 'REAL');
  ensureColumn('caixa', 'dispensar_nf', 'INTEGER DEFAULT 0');
  ensureColumn('caixa', 'observacao', 'TEXT');

  const userCount = queryOne('SELECT COUNT(*) AS total FROM usuarios');
  if (!userCount || userCount.total === 0) {
    db.run(
      'INSERT INTO usuarios (username, nome, senha_hash, perfil, ativo) VALUES (?, ?, ?, ?, 1)',
      ['admin', 'Administrador', hashPassword('admin123'), 'Admin']
    );
  }

  const emailCount = queryOne('SELECT COUNT(*) AS total FROM modelos_email');
  if (!emailCount || emailCount.total === 0) {
    for (const m of getModelosEmailPadrao()) {
      db.run(
        'INSERT INTO modelos_email (titulo, categoria, destinatario_padrao, assunto, corpo, criado_por) VALUES (?, ?, ?, ?, ?, ?)',
        [m.titulo, m.categoria, m.destinatario_padrao, m.assunto, m.corpo, 'sistema']
      );
    }
  }
  saveDb();
}

async function initDatabase() {
  ensureDataDirAndSeed();
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }
  initSchema();
  return { DB_PATH, DATA_DIR };
}

module.exports = {
  initDatabase,
  saveDb,
  queryAll,
  queryOne,
  runSql,
  execRaw,
  registrarAuditoria,
  DB_PATH,
  DATA_DIR
};
