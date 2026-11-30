 const express = require('express');
const path = require('path');
const {
  initDatabase, saveDb, queryAll, queryOne, runSql, execRaw, registrarAuditoria
} = require('./src/db');
const { hashPassword, verifyPassword, createToken, verifyToken } = require('./src/auth');
const {
  calcularINSSColaborador, getModelosEmailPadrao,
  spedDigits, spedClean, spedDate, spedVal, spedLine, buildBloco9
} = require('./src/business');

const PORT = process.env.PORT || 3000;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const SERVE_FRONTEND = process.env.SERVE_FRONTEND === 'true';

async function startApi() {
  await initDatabase();

  const app = express();
  app.use(express.json({ limit: '20mb' }));

  // CORS para permitir Frontend separado ou integrações externas
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Rota raiz informativa da API
  app.get('/', (req, res) => {
    res.json({
      servico: 'Sistema da Empresa - API Backend',
      status: 'online',
      healthcheck: '/api/health'
    });
  });

  // Healthcheck para o Railway (testa conexão real com o MySQL)
  app.get('/api/health', async (req, res) => {
    try {
      await queryOne('SELECT 1 AS ok');
      res.json({
        status: 'ok',
        version: '4.5.0-railway',
        db: 'mysql-railway-conectado',
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      res.status(500).json({
        status: 'erro',
        version: '4.5.0-railway',
        db: 'falha-conexao-mysql',
        detalhe: err.message,
        timestamp: new Date().toISOString()
      });
    }
  });

  function authRequired(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : req.query.token;
    const user = verifyToken(token);
    if (!user) {
      return res.status(401).json({ erro: 'Sessão expirada ou não autenticada.' });
    }
    req.user = user;
    next();
  }

  // --- AUTENTICAÇÃO (STATELESS HMAC - NÃO DESLOGA AO REINICIAR NO RAILWAY) ---
  app.post('/api/login', async (req, res) => {
    try {
      const { username, password } = req.body || {};
      if (!username || !password) return res.status(400).json({ erro: 'Informe usuário e senha.' });
      const user = await queryOne('SELECT * FROM usuarios WHERE username = ? AND ativo = 1', [username.trim()]);
      if (!user || !verifyPassword(password, user.senha_hash)) {
        return res.status(401).json({ erro: 'Usuário ou senha inválidos.' });
      }
      const sessionUser = { id: user.id, username: user.username, nome: user.nome, perfil: user.perfil };
      const token = createToken(sessionUser);
      await registrarAuditoria(user.username, 'LOGIN', 'Sistema', 'Acesso realizado');
      res.json({ token, user: sessionUser });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/logout', authRequired, (req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/me', authRequired, (req, res) => res.json({ user: req.user }));

  // --- BOOTSTRAP ---
  app.get('/api/bootstrap', authRequired, async (req, res) => {
    try {
      const [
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
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- EMPRESA ---
  app.post('/api/empresas', authRequired, async (req, res) => {
    try {
      const b = req.body;
      if (!b.razao_social || !b.cnpj) return res.status(400).json({ erro: 'Informe Razão Social e CNPJ.' });
      const principal = b.principal ? 1 : 0;
      if (principal === 1) await execRaw('UPDATE empresas SET principal = 0');
      const id = await runSql(
        `INSERT INTO empresas (
          razao_social, nome_fantasia, cnpj, ie, im, regime_tributario, cnae,
          endereco, cidade_uf, cep, telefone, email,
          resp_nome, resp_cpf, resp_cargo, resp_telefone, resp_email,
          cont_nome, cont_cpf, cont_crc, cont_escritorio, cont_telefone, cont_email, principal
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          b.razao_social, b.nome_fantasia || '', b.cnpj, b.ie || '', b.im || '',
          b.regime_tributario || '', b.cnae || '', b.endereco || '', b.cidade_uf || '',
          b.cep || '', b.telefone || '', b.email || '',
          b.resp_nome || '', b.resp_cpf || '', b.resp_cargo || '', b.resp_telefone || '', b.resp_email || '',
          b.cont_nome || '', b.cont_cpf || '', b.cont_crc || '', b.cont_escritorio || '', b.cont_telefone || '', b.cont_email || '',
          principal
        ]
      );
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Empresa', `${b.razao_social} (${b.cnpj})`);
      res.json({ id, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/empresas/:id', authRequired, async (req, res) => {
    try {
      const b = req.body;
      const principal = b.principal ? 1 : 0;
      if (principal === 1) await execRaw('UPDATE empresas SET principal = 0');
      await runSql(
        `UPDATE empresas SET
          razao_social=?, nome_fantasia=?, cnpj=?, ie=?, im=?, regime_tributario=?, cnae=?,
          endereco=?, cidade_uf=?, cep=?, telefone=?, email=?,
          resp_nome=?, resp_cpf=?, resp_cargo=?, resp_telefone=?, resp_email=?,
          cont_nome=?, cont_cpf=?, cont_crc=?, cont_escritorio=?, cont_telefone=?, cont_email=?, principal=?
         WHERE id=?`,
        [
          b.razao_social, b.nome_fantasia || '', b.cnpj, b.ie || '', b.im || '',
          b.regime_tributario || '', b.cnae || '', b.endereco || '', b.cidade_uf || '',
          b.cep || '', b.telefone || '', b.email || '',
          b.resp_nome || '', b.resp_cpf || '', b.resp_cargo || '', b.resp_telefone || '', b.resp_email || '',
          b.cont_nome || '', b.cont_cpf || '', b.cont_crc || '', b.cont_escritorio || '', b.cont_telefone || '', b.cont_email || '',
          principal, req.params.id
        ]
      );
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Empresa', `ID ${req.params.id} - ${b.razao_social}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/empresas/:id', authRequired, async (req, res) => {
    try {
      await runSql('DELETE FROM empresas WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Empresa', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- USUÁRIOS ---
  app.post('/api/usuarios', authRequired, async (req, res) => {
    if (req.user.perfil !== 'Admin') return res.status(403).json({ erro: 'Apenas administradores podem incluir usuários.' });
    const { username, nome, password, perfil, ativo } = req.body;
    if (!username || !nome || !password) return res.status(400).json({ erro: 'Preencha usuário, nome e senha.' });
    try {
      const id = await runSql(
        'INSERT INTO usuarios (username, nome, senha_hash, perfil, ativo) VALUES (?, ?, ?, ?, ?)',
        [username.trim(), nome.trim(), hashPassword(password), perfil || 'Operador', Number(ativo) === 0 ? 0 : 1]
      );
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Usuário', username);
      res.json({ id, ok: true });
    } catch (e) {
      res.status(400).json({ erro: 'Nome de usuário já existe.' });
    }
  });

  app.put('/api/usuarios/:id', authRequired, async (req, res) => {
    if (req.user.perfil !== 'Admin') return res.status(403).json({ erro: 'Apenas administradores podem alterar usuários.' });
    const { username, nome, password, perfil, ativo } = req.body;
    try {
      if (password && password.trim().length > 0) {
        await runSql('UPDATE usuarios SET username=?, nome=?, senha_hash=?, perfil=?, ativo=? WHERE id=?',
          [username.trim(), nome.trim(), hashPassword(password), perfil || 'Operador', Number(ativo) ? 1 : 0, req.params.id]);
      } else {
        await runSql('UPDATE usuarios SET username=?, nome=?, perfil=?, ativo=? WHERE id=?',
          [username.trim(), nome.trim(), perfil || 'Operador', Number(ativo) ? 1 : 0, req.params.id]);
      }
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Usuário', `ID ${req.params.id} - ${username}`);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ erro: 'Erro ao atualizar usuário.' });
    }
  });

  app.delete('/api/usuarios/:id', authRequired, async (req, res) => {
    if (req.user.perfil !== 'Admin') return res.status(403).json({ erro: 'Apenas administradores podem excluir usuários.' });
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ erro: 'Você não pode excluir o próprio usuário logado.' });
    try {
      await runSql('DELETE FROM usuarios WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Usuário', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/alterar-senha', authRequired, async (req, res) => {
    try {
      const { senhaAtual, novaSenha } = req.body;
      if (!senhaAtual || !novaSenha || novaSenha.length < 4) return res.status(400).json({ erro: 'Senha inválida (mín. 4 caracteres).' });
      const user = await queryOne('SELECT * FROM usuarios WHERE id = ?', [req.user.id]);
      if (!verifyPassword(senhaAtual, user.senha_hash)) return res.status(400).json({ erro: 'Senha atual incorreta.' });
      await runSql('UPDATE usuarios SET senha_hash = ? WHERE id = ?', [hashPassword(novaSenha), req.user.id]);
      await registrarAuditoria(req.user.username, 'ALTERAR_SENHA', 'Usuário', 'Alterou a própria senha');
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- PARCEIROS (COM CONTRA-PARTIDA PADRÃO) ---
  app.post('/api/fornecedores', authRequired, async (req, res) => {
    try {
      const { tipo_parceiro, nome, doc, categoria, conta_contrapartida, telefone, email, endereco, obs } = req.body;
      if (!nome) return res.status(400).json({ erro: 'Informe o nome ou razão social.' });
      const id = await runSql(
        'INSERT INTO fornecedores (tipo_parceiro, nome, doc, categoria, conta_contrapartida, telefone, email, endereco, obs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [tipo_parceiro || 'Fornecedor', nome.trim(), doc || '', categoria || '', conta_contrapartida || '', telefone || '', email || '', endereco || '', obs || '']
      );
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Parceiro', `${tipo_parceiro || 'Fornecedor'} - ${nome}${conta_contrapartida ? ' (Contra-partida: ' + conta_contrapartida + ')' : ''}`);
      res.json({ id, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/fornecedores/:id', authRequired, async (req, res) => {
    try {
      const { tipo_parceiro, nome, doc, categoria, conta_contrapartida, telefone, email, endereco, obs } = req.body;
      await runSql('UPDATE fornecedores SET tipo_parceiro=?, nome=?, doc=?, categoria=?, conta_contrapartida=?, telefone=?, email=?, endereco=?, obs=? WHERE id=?',
        [tipo_parceiro || 'Fornecedor', nome.trim(), doc || '', categoria || '', conta_contrapartida || '', telefone || '', email || '', endereco || '', obs || '', req.params.id]);
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Parceiro', `ID ${req.params.id} - ${nome}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/fornecedores/:id', authRequired, async (req, res) => {
    try {
      const id = req.params.id;
      const c1 = Number((await queryOne('SELECT COUNT(*) AS t FROM contratos WHERE fornecedor_id = ?', [id])).t);
      const c2 = Number((await queryOne('SELECT COUNT(*) AS t FROM caixa WHERE fornecedor_id = ?', [id])).t);
      const c3 = Number((await queryOne('SELECT COUNT(*) AS t FROM notas_fiscais WHERE parceiro_id = ?', [id])).t);
      if (c1 + c2 + c3 > 0) {
        return res.status(400).json({
          erro: `DEPENDÊNCIA DE CADASTRO: Este cliente/fornecedor está vinculado a ${c1} contrato(s), ${c2} lançamento(s) no caixa e ${c3} nota(s) fiscal(is). Remova os vínculos antes de excluir.`
        });
      }
      await runSql('DELETE FROM fornecedores WHERE id = ?', [id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Fornecedor', `ID ${id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- CONTRATOS ---
  app.post('/api/contratos', authRequired, async (req, res) => {
    try {
      const { numero, tipo, fornecedor_id, parte, descricao, valor, inicio, fim, status, periodicidade, conta_banco, conta_codigo } = req.body;
      if (!fornecedor_id) return res.status(400).json({ erro: 'Selecione um Cliente/Fornecedor cadastrado.' });
      if (!conta_codigo) return res.status(400).json({ erro: 'Selecione a Conta Contábil.' });
      const parc = await queryOne('SELECT nome FROM fornecedores WHERE id = ?', [fornecedor_id]);
      const nomeParte = parc ? parc.nome : (parte || '');
      const id = await runSql(
        `INSERT INTO contratos (numero, tipo, parte, fornecedor_id, descricao, valor, inicio, fim, status, periodicidade, conta_banco, conta_codigo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [numero, tipo, nomeParte, Number(fornecedor_id), descricao || '', Number(valor), inicio || '', fim || '', status || 'Ativo', periodicidade || 'Mensal', conta_banco || '', conta_codigo]
      );
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Contrato', `${numero} - ${nomeParte}`);
      res.json({ id, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/contratos/:id', authRequired, async (req, res) => {
    try {
      const { numero, tipo, fornecedor_id, parte, descricao, valor, inicio, fim, status, periodicidade, conta_banco, conta_codigo } = req.body;
      const parc = fornecedor_id ? await queryOne('SELECT nome FROM fornecedores WHERE id = ?', [fornecedor_id]) : null;
      const nomeParte = parc ? parc.nome : (parte || '');
      await runSql(
        `UPDATE contratos SET numero=?, tipo=?, parte=?, fornecedor_id=?, descricao=?, valor=?, inicio=?, fim=?, status=?, periodicidade=?, conta_banco=?, conta_codigo=? WHERE id=?`,
        [numero, tipo, nomeParte, fornecedor_id ? Number(fornecedor_id) : null, descricao || '', Number(valor), inicio || '', fim || '', status || 'Ativo', periodicidade || 'Mensal', conta_banco || '', conta_codigo || '', req.params.id]
      );
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Contrato', `ID ${req.params.id} - ${numero}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/contratos/:id/gerar-lancamento', authRequired, async (req, res) => {
    try {
      const c = await queryOne('SELECT * FROM contratos WHERE id = ?', [req.params.id]);
      if (!c) return res.status(404).json({ erro: 'Contrato não encontrado.' });
      if (!c.conta_codigo || !c.conta_banco) return res.status(400).json({ erro: 'Defina Conta Caixa/Banco e Conta Contábil no contrato.' });
      const hoje = new Date().toISOString().substring(0, 10);
      const tipoCaixa = c.tipo === 'Receita' ? 'Entrada' : 'Saída';
      const desc = `Contrato ${c.numero} - ${c.parte}${c.descricao ? ' (' + c.descricao + ')' : ''}`;
      const caixaId = await runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, contabilizado, criado_por)
         VALUES (?, ?, ?, 'Contrato', ?, 'Realizado', ?, ?, ?, ?, 1, ?)`,
        [hoje, tipoCaixa, desc, c.valor, c.conta_banco, c.conta_codigo, c.fornecedor_id || null, c.id, req.user.username]
      );
      const debito = tipoCaixa === 'Entrada' ? c.conta_banco : c.conta_codigo;
      const credito = tipoCaixa === 'Entrada' ? c.conta_codigo : c.conta_banco;
      await runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
         VALUES (?, ?, ?, ?, ?, 'Contrato', ?, ?)`,
        [hoje, desc, debito, credito, c.valor, caixaId, req.user.username]
      );
      await registrarAuditoria(req.user.username, 'FATURAR_CONTRATO', 'Contrato', `${c.numero} - R$ ${c.valor}`);
      res.json({ ok: true, caixaId });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/contratos/:id', authRequired, async (req, res) => {
    try {
      const vinc = await queryOne('SELECT COUNT(*) AS total FROM caixa WHERE contrato_id = ?', [req.params.id]);
      if (vinc && Number(vinc.total) > 0) {
        return res.status(400).json({
          erro: `DEPENDÊNCIA FINANCEIRA: Existem ${vinc.total} lançamento(s) no Fluxo de Caixa vinculados a este contrato. Exclua ou estorne os lançamentos vinculados antes de apagar o contrato.`
        });
      }
      await runSql('DELETE FROM contratos WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Contrato', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- CAIXA ---
  app.post('/api/caixa', authRequired, async (req, res) => {
    try {
      const { data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, origem_banco, fitid, ignorar_dashboard, dispensar_nf, observacao } = req.body;
      if (!conta_banco || !conta_contrapartida) return res.status(400).json({ erro: 'Selecione as contas contábeis.' });
      const val = Number(valor);
      const st = status || 'Realizado';
      const contab = st === 'Realizado' ? 1 : 0;
      const igDash = (ignorar_dashboard === true || ignorar_dashboard === '1' || ignorar_dashboard === 1) ? 1 : 0;
      const dispNf = (dispensar_nf === true || dispensar_nf === '1' || dispensar_nf === 1) ? 1 : 0;
      const caixaId = await runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, origem_banco, fitid, contabilizado, criado_por, ignorar_dashboard, dispensar_nf, observacao)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [data, tipo, descricao, categoria || 'Geral', val, st, conta_banco, conta_contrapartida, fornecedor_id ? Number(fornecedor_id) : null, contrato_id ? Number(contrato_id) : null, origem_banco || '', fitid || '', contab, req.user.username, igDash, dispNf, observacao || '']
      );
      if (contab === 1) {
        const debito = tipo === 'Entrada' ? conta_banco : conta_contrapartida;
        const credito = tipo === 'Entrada' ? conta_contrapartida : conta_banco;
        await runSql(
          `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
           VALUES (?, ?, ?, ?, ?, 'Fluxo de Caixa', ?, ?)`,
          [data, descricao, debito, credito, val, caixaId, req.user.username]
        );
      }
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Caixa', `${tipo} R$ ${val} - ${descricao}`);
      res.json({ id: caixaId, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/caixa/:id', authRequired, async (req, res) => {
    try {
      const { data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contrato_id, ignorar_dashboard, dispensar_nf, observacao } = req.body;
      const igDash = (ignorar_dashboard === true || ignorar_dashboard === '1' || ignorar_dashboard === 1) ? 1 : 0;
      const dispNf = (dispensar_nf === true || dispensar_nf === '1' || dispensar_nf === 1) ? 1 : 0;
      await runSql(
        `UPDATE caixa SET data=?, tipo=?, descricao=?, categoria=?, valor=?, status=?, conta_banco=?, conta_contrapartida=?, fornecedor_id=?, contrato_id=?, ignorar_dashboard=?, dispensar_nf=?, observacao=? WHERE id=?`,
        [data, tipo, descricao, categoria || 'Geral', Number(valor), status || 'Realizado', conta_banco || '', conta_contrapartida || '', fornecedor_id ? Number(fornecedor_id) : null, contrato_id ? Number(contrato_id) : null, igDash, dispNf, observacao || '', req.params.id]
      );
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Caixa', `ID ${req.params.id} - ${descricao}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/caixa/:id/baixar', authRequired, async (req, res) => {
    try {
      const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
      if (!item) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
      if (item.status === 'Realizado') return res.json({ ok: true });

      const cb = item.conta_banco || '1.1.1.02';
      const contaTransitoria = item.tipo === 'Entrada' ? '1.1.2.01' : '2.1.1.01';
      const cc = item.contabilizado === 1 ? contaTransitoria : (item.conta_contrapartida || contaTransitoria);
      const debito = item.tipo === 'Entrada' ? cb : cc;
      const credito = item.tipo === 'Entrada' ? cc : cb;
      const dataBaixa = (req.body && req.body.data_baixa) ? req.body.data_baixa : new Date().toISOString().substring(0, 10);

      await runSql('UPDATE caixa SET status = ?, contabilizado = 1 WHERE id = ?', ['Realizado', item.id]);
      await runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
         VALUES (?, ?, ?, ?, ?, 'Baixa Caixa', ?, ?)`,
        [dataBaixa, `Baixa (${item.tipo === 'Entrada' ? 'Recebimento' : 'Pagamento'}): ${item.descricao}`, debito, credito, item.valor, item.id, req.user.username]
      );
      if (item.nota_fiscal_id) {
        await runSql('UPDATE notas_fiscais SET status_financeiro = ? WHERE id = ?', ['Realizado', item.nota_fiscal_id]);
      }
      await registrarAuditoria(req.user.username, 'BAIXAR_FASE2', 'Caixa', `ID ${item.id} - ${item.descricao}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/caixa/:id/estornar-baixa', authRequired, async (req, res) => {
    try {
      const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
      if (!item) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
      if (item.status !== 'Realizado') return res.status(400).json({ erro: 'Este lançamento não está baixado.' });

      const novoStatus = item.tipo === 'Entrada' ? 'Emitida' : 'Liquidado';
      await runSql('UPDATE caixa SET status = ? WHERE id = ?', [novoStatus, item.id]);
      await runSql("DELETE FROM diario WHERE origem = 'Baixa Caixa' AND origem_id = ?", [item.id]);
      if (item.nota_fiscal_id) {
        await runSql('UPDATE notas_fiscais SET status_financeiro = ? WHERE id = ?', [novoStatus, item.nota_fiscal_id]);
      }
      await registrarAuditoria(req.user.username, 'ESTORNAR_BAIXA', 'Caixa', `Estornou baixa do ID ${item.id} (${item.descricao})`);
      res.json({ ok: true, status: novoStatus });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/caixa/:id/contabilizar-diario', authRequired, async (req, res) => {
    try {
      const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
      if (!item) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
      const ja = await queryOne('SELECT id FROM diario WHERE origem_id = ?', [item.id]);
      if (ja) return res.status(400).json({ erro: 'Este lançamento já possui registro no Livro Diário / Razão.' });
      if (!item.conta_banco || !item.conta_contrapartida) {
        return res.status(400).json({ erro: 'Defina Conta Banco e Contra-Partida neste lançamento antes de contabilizar.' });
      }
      const debito = item.tipo === 'Entrada' ? item.conta_banco : item.conta_contrapartida;
      const credito = item.tipo === 'Entrada' ? item.conta_contrapartida : item.conta_banco;
      await runSql(
        `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
         VALUES (?, ?, ?, ?, ?, 'Conferência Caixa', ?, ?)`,
        [item.data, item.descricao, debito, credito, item.valor, item.id, req.user.username]
      );
      await runSql('UPDATE caixa SET contabilizado = 1 WHERE id = ?', [item.id]);
      await registrarAuditoria(req.user.username, 'CONTABILIZAR_DIARIO', 'Conferência', `Contabilizou Caixa #${item.id} no Diário/Razão`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/caixa/:id/dispensar-nf', authRequired, async (req, res) => {
    try {
      const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
      if (!item) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
      const { dispensar_nf, observacao } = req.body || {};
      const flag = (dispensar_nf === false || dispensar_nf === 0 || dispensar_nf === '0') ? 0 : 1;
      await runSql('UPDATE caixa SET dispensar_nf = ?, observacao = ? WHERE id = ?', [flag, observacao || '', item.id]);
      await registrarAuditoria(req.user.username, flag ? 'DISPENSAR_NF' : 'REATIVAR_NF', 'Conferência', `Caixa #${item.id}${observacao ? ' - Motivo: ' + observacao : ''}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/caixa/:id', authRequired, async (req, res) => {
    try {
      const item = await queryOne('SELECT * FROM caixa WHERE id = ?', [req.params.id]);
      if (!item) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
      if (item.status === 'Realizado') {
        return res.status(400).json({
          erro: 'DEPENDÊNCIA DE BAIXA: Este lançamento já foi baixado (Pago/Recebido). Desmarque o checkbox de Baixa primeiro para estornar a movimentação bancária e só então excluir o registro.'
        });
      }
      if (item.nota_fiscal_id) {
        return res.status(400).json({
          erro: `DEPENDÊNCIA DE NOTA FISCAL: Este título está vinculado à Nota Fiscal #${item.nota_fiscal_id}. Exclua diretamente pela aba de Notas Fiscais para manter a amarração contábil.`
        });
      }
      if (item.origem_banco && item.origem_banco.startsWith('FOLHA:')) {
        return res.status(400).json({
          erro: 'DEPENDÊNCIA DE FOLHA: Este título foi gerado pelo processamento da Folha de Pagamento. Exclua o processamento na aba Folha de Pagamento para remover todos os vínculos.'
        });
      }
      await runSql("DELETE FROM diario WHERE origem IN ('Fluxo de Caixa', 'Baixa Caixa', 'Liquidação', 'Emissão NF') AND origem_id = ?", [item.id]);
      await runSql('DELETE FROM caixa WHERE id = ?', [item.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Caixa', `ID ${item.id} - ${item.descricao}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- IMPORTAÇÃO BANCÁRIA EM LOTE ---
  app.post('/api/importar/extrato', authRequired, async (req, res) => {
    try {
      const { banco, conta_banco, itens } = req.body;
      if (!conta_banco || !Array.isArray(itens) || !itens.length) {
        return res.status(400).json({ erro: 'Informe a conta bancária e pelo menos um lançamento para importar.' });
      }
      let importados = 0;
      let duplicados = 0;

      for (const it of itens) {
        if (!it.conta_contrapartida) continue;
        const val = Math.abs(Number(it.valor));
        if (!val || !it.data) continue;

        let dup = null;
        if (it.fitid) dup = await queryOne('SELECT id FROM caixa WHERE fitid = ? AND conta_banco = ?', [it.fitid, conta_banco]);
        if (!dup) dup = await queryOne('SELECT id FROM caixa WHERE data = ? AND valor = ? AND descricao = ? AND conta_banco = ?', [it.data, val, it.descricao, conta_banco]);
        if (dup) { duplicados++; continue; }

        const tipo = it.tipo === 'Entrada' ? 'Entrada' : 'Saída';
        const cxId = await runSql(
          `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, origem_banco, fitid, contabilizado, criado_por)
           VALUES (?, ?, ?, ?, ?, 'Realizado', ?, ?, ?, ?, ?, 1, ?)`,
          [it.data, tipo, it.descricao, it.categoria || `Extrato ${banco}`, val, conta_banco, it.conta_contrapartida, it.fornecedor_id ? Number(it.fornecedor_id) : null, banco, it.fitid || '', req.user.username]
        );
        const debito = tipo === 'Entrada' ? conta_banco : it.conta_contrapartida;
        const credito = tipo === 'Entrada' ? it.conta_contrapartida : conta_banco;
        await runSql(
          `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [it.data, `[${banco}] ${it.descricao}`, debito, credito, val, `Extrato ${banco}`, cxId, req.user.username]
        );
        importados++;
      }

      await registrarAuditoria(req.user.username, 'IMPORTAR_EXTRATO', 'Financeiro', `${banco}: ${importados} importados, ${duplicados} ignorados`);
      res.json({ ok: true, importados, duplicados });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- IMPORTAÇÃO DE NOTAS FISCAIS XML EM LOTE ---
  app.post('/api/importar/notas-fiscais', authRequired, async (req, res) => {
    try {
      const { itens } = req.body;
      if (!Array.isArray(itens) || !itens.length) {
        return res.status(400).json({ erro: 'Nenhuma Nota Fiscal selecionada para importar.' });
      }
      let importadas = 0;
      let duplicadas = 0;

      for (const nf of itens) {
        if (!nf.numero || !nf.data_emissao || !nf.valor_total) continue;
        if (nf.chave) {
          const jaExiste = await queryOne('SELECT id FROM notas_fiscais WHERE chave = ?', [nf.chave]);
          if (jaExiste) { duplicadas++; continue; }
        }
        const val = Number(nf.valor_total);
        const parcId = nf.parceiro_id ? Number(nf.parceiro_id) : null;
        const st = nf.status_financeiro || 'Realizado';

        const nfId = await runSql(
          `INSERT INTO notas_fiscais (tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, conta_banco, conta_contrapartida, status_financeiro, criado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [nf.tipo, nf.numero, nf.serie || '1', nf.chave || '', nf.data_emissao, parcId, nf.parceiro_nome || 'Não informado', nf.parceiro_doc || '', nf.descricao || '', val, nf.conta_banco || '', nf.conta_contrapartida || '', st, req.user.username]
        );

        if (nf.integrar !== false && nf.conta_banco && nf.conta_contrapartida) {
          const tipoCaixa = nf.tipo === 'Emitida' ? 'Entrada' : 'Saída';
          const contab = st === 'Realizado' ? 1 : 0;
          const hist = `NF ${nf.tipo} nº ${nf.numero}${nf.serie ? '/' + nf.serie : ''} - ${nf.parceiro_nome || ''}`;
          const cxId = await runSql(
            `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, nota_fiscal_id, contabilizado, criado_por)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [nf.data_emissao, tipoCaixa, hist, `NF ${nf.tipo}`, val, st, nf.conta_banco, nf.conta_contrapartida, parcId, nfId, contab, req.user.username]
          );
          if (contab === 1) {
            const debito = tipoCaixa === 'Entrada' ? nf.conta_banco : nf.conta_contrapartida;
            const credito = tipoCaixa === 'Entrada' ? nf.conta_contrapartida : nf.conta_banco;
            await runSql(
              `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [nf.data_emissao, hist, debito, credito, val, `XML NF ${nf.tipo}`, cxId, req.user.username]
            );
          }
        }
        importadas++;
      }

      await registrarAuditoria(req.user.username, 'IMPORTAR_XML_LOTE', 'Notas Fiscais', `${importadas} importadas, ${duplicadas} duplicadas`);
      res.json({ ok: true, importadas, duplicadas });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- REGRAS BANCÁRIAS ---
  app.post('/api/regras-bancarias', authRequired, async (req, res) => {
    try {
      const { palavra_chave, conta_contrapartida, categoria, fornecedor_id } = req.body;
      if (!palavra_chave || !conta_contrapartida) return res.status(400).json({ erro: 'Informe palavra-chave e conta contábil.' });
      const id = await runSql(
        'INSERT INTO regras_bancarias (palavra_chave, conta_contrapartida, categoria, fornecedor_id) VALUES (?, ?, ?, ?)',
        [palavra_chave.trim(), conta_contrapartida, categoria || '', fornecedor_id ? Number(fornecedor_id) : null]
      );
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Regra Bancária', `${palavra_chave} -> ${conta_contrapartida}`);
      res.json({ id, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/regras-bancarias/:id', authRequired, async (req, res) => {
    try {
      await runSql('DELETE FROM regras_bancarias WHERE id = ?', [req.params.id]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- NOTAS FISCAIS (INDIVIDUAL + LANÇAMENTO NO CAIXA) ---
  app.post('/api/notas-fiscais', authRequired, async (req, res) => {
    try {
      const { tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, valor_pago, conta_banco, conta_contrapartida, status_financeiro, integrar, vincular_caixa_id } = req.body;
      if (!numero || !data_emissao || !valor_total) return res.status(400).json({ erro: 'Informe número, data e valor da nota.' });
      if (chave) {
        const jaExiste = await queryOne('SELECT id FROM notas_fiscais WHERE chave = ?', [chave]);
        if (jaExiste) return res.status(400).json({ erro: 'Esta Nota Fiscal (mesma Chave de Acesso) já foi importada.' });
      }

      let finalParceiroId = parceiro_id ? Number(parceiro_id) : null;
      let finalParceiroNome = parceiro_nome || 'Não informado';
      let finalParceiroDoc = parceiro_doc || '';
      if (finalParceiroId) {
        const p = await queryOne('SELECT * FROM fornecedores WHERE id = ?', [finalParceiroId]);
        if (p) {
          if (!parceiro_nome) finalParceiroNome = p.nome;
          if (!parceiro_doc) finalParceiroDoc = p.doc || '';
        }
      }

      const val = Number(valor_total);
      const valPago = (valor_pago !== undefined && valor_pago !== null && String(valor_pago).trim() !== '') ? Number(valor_pago) : null;
      const valFin = (valPago !== null && valPago > 0) ? valPago : val;
      const nfId = await runSql(
        `INSERT INTO notas_fiscais (tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, valor_pago, conta_banco, conta_contrapartida, status_financeiro, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [tipo, numero, serie || '', chave || '', data_emissao, finalParceiroId, finalParceiroNome, finalParceiroDoc, descricao || '', val, valPago, conta_banco || '', conta_contrapartida || '', status_financeiro || 'Realizado', req.user.username]
      );

      if (vincular_caixa_id) {
        const cxExist = await queryOne('SELECT * FROM caixa WHERE id = ?', [Number(vincular_caixa_id)]);
        if (cxExist) {
          await runSql('UPDATE caixa SET nota_fiscal_id = ? WHERE id = ?', [nfId, cxExist.id]);
          await runSql('UPDATE notas_fiscais SET status_financeiro = ?, valor_pago = COALESCE(valor_pago, ?) WHERE id = ?', [cxExist.status || 'Realizado', cxExist.valor, nfId]);
          const temDiario = await queryOne('SELECT id FROM diario WHERE origem_id = ?', [cxExist.id]);
          if (!temDiario && conta_banco && conta_contrapartida) {
            const debito = cxExist.tipo === 'Entrada' ? conta_banco : conta_contrapartida;
            const credito = cxExist.tipo === 'Entrada' ? conta_contrapartida : conta_banco;
            await runSql(
              `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
               VALUES (?, ?, ?, ?, ?, 'Conferência NF', ?, ?)`,
              [data_emissao, `NF ${tipo} nº ${numero} - ${finalParceiroNome}`, debito, credito, val, cxExist.id, req.user.username]
            );
          }
          await registrarAuditoria(req.user.username, 'VINCULAR_NF_CAIXA', 'Conferência', `NF ${numero} vinculada ao Caixa #${cxExist.id}`);
        }
      } else if ((integrar === true || integrar === '1') && conta_banco && conta_contrapartida) {
        const tipoCaixa = tipo === 'Emitida' ? 'Entrada' : 'Saída';
        const st = status_financeiro || 'Realizado';
        const contab = st === 'Realizado' ? 1 : 0;
        const hist = `NF ${tipo} nº ${numero}${serie ? '/' + serie : ''} - ${finalParceiroNome}`;
        const cxId = await runSql(
          `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, nota_fiscal_id, contabilizado, criado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [data_emissao, tipoCaixa, hist, `NF ${tipo}`, valFin, st, conta_banco, conta_contrapartida, finalParceiroId, nfId, contab, req.user.username]
        );
        if (contab === 1) {
          const debito = tipoCaixa === 'Entrada' ? conta_banco : conta_contrapartida;
          const credito = tipoCaixa === 'Entrada' ? conta_contrapartida : conta_banco;
          await runSql(
            `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [data_emissao, hist, debito, credito, valFin, `NF ${tipo}`, cxId, req.user.username]
          );
        }
      }

      await registrarAuditoria(req.user.username, 'INCLUIR', 'Notas Fiscais', `NF ${tipo} nº ${numero} - R$ ${val}`);
      res.json({ id: nfId, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/notas-fiscais/:id/lancar-caixa', authRequired, async (req, res) => {
    try {
      const nf = await queryOne('SELECT * FROM notas_fiscais WHERE id = ?', [req.params.id]);
      if (!nf) return res.status(404).json({ erro: 'Nota Fiscal não encontrada.' });
      const ja = await queryOne('SELECT id FROM caixa WHERE nota_fiscal_id = ?', [nf.id]);
      if (ja) return res.status(400).json({ erro: 'Esta Nota Fiscal já está lançada no Fluxo de Caixa.' });
      if (!nf.conta_banco || !nf.conta_contrapartida) {
        return res.status(400).json({ erro: 'Defina Conta Banco e Conta Contábil nesta Nota Fiscal antes de lançar.' });
      }
      const tipoCaixa = nf.tipo === 'Emitida' ? 'Entrada' : 'Saída';
      const st = nf.status_financeiro || 'Realizado';
      const contab = st === 'Realizado' ? 1 : 0;
      const hist = `NF ${nf.tipo} nº ${nf.numero}${nf.serie ? '/' + nf.serie : ''} - ${nf.parceiro_nome || ''}`;
      const valFin = (nf.valor_pago && Number(nf.valor_pago) > 0) ? Number(nf.valor_pago) : Number(nf.valor_total);
      const cxId = await runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, nota_fiscal_id, contabilizado, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [nf.data_emissao, tipoCaixa, hist, `NF ${nf.tipo}`, valFin, st, nf.conta_banco, nf.conta_contrapartida, nf.parceiro_id || null, nf.id, contab, req.user.username]
      );
      if (contab === 1) {
        const debito = tipoCaixa === 'Entrada' ? nf.conta_banco : nf.conta_contrapartida;
        const credito = tipoCaixa === 'Entrada' ? nf.conta_contrapartida : nf.conta_banco;
        await runSql(
          `INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [nf.data_emissao, hist, debito, credito, valFin, `NF ${nf.tipo}`, cxId, req.user.username]
        );
      }
      await registrarAuditoria(req.user.username, 'LANCAR_NF_CAIXA', 'Notas Fiscais', `NF nº ${nf.numero} lançada no Caixa`);
      res.json({ ok: true, cxId });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/notas-fiscais/:id', authRequired, async (req, res) => {
    try {
      const { tipo, numero, serie, chave, data_emissao, parceiro_id, parceiro_nome, parceiro_doc, descricao, valor_total, valor_pago, conta_banco, conta_contrapartida, status_financeiro, vincular_caixa_id } = req.body;
      const valPago = (valor_pago !== undefined && valor_pago !== null && String(valor_pago).trim() !== '') ? Number(valor_pago) : null;
      let finalNome = parceiro_nome || '';
      let finalDoc = parceiro_doc || '';
      if (parceiro_id) {
        const p = await queryOne('SELECT nome, doc FROM fornecedores WHERE id = ?', [Number(parceiro_id)]);
        if (p) { finalNome = p.nome; finalDoc = p.doc || finalDoc; }
      }
      await runSql(
        `UPDATE notas_fiscais SET tipo=?, numero=?, serie=?, chave=?, data_emissao=?, parceiro_id=?, parceiro_nome=?, parceiro_doc=?, descricao=?, valor_total=?, valor_pago=?, conta_banco=?, conta_contrapartida=?, status_financeiro=? WHERE id=?`,
        [tipo, numero, serie || '', chave || '', data_emissao, parceiro_id ? Number(parceiro_id) : null, finalNome, finalDoc, descricao || '', Number(valor_total), valPago, conta_banco || '', conta_contrapartida || '', status_financeiro || 'Realizado', req.params.id]
      );
      if (vincular_caixa_id !== undefined) {
        const nfIdNum = Number(req.params.id);
        if (vincular_caixa_id && String(vincular_caixa_id).trim() !== '') {
          const cxIdNum = Number(vincular_caixa_id);
          await runSql('UPDATE caixa SET nota_fiscal_id = NULL WHERE nota_fiscal_id = ? AND id != ?', [nfIdNum, cxIdNum]);
          const cxExist = await queryOne('SELECT * FROM caixa WHERE id = ?', [cxIdNum]);
          if (cxExist) {
            await runSql('UPDATE caixa SET nota_fiscal_id = ? WHERE id = ?', [nfIdNum, cxIdNum]);
            await runSql('UPDATE notas_fiscais SET status_financeiro = ?, valor_pago = COALESCE(valor_pago, ?) WHERE id = ?', [cxExist.status || 'Realizado', cxExist.valor, nfIdNum]);
          }
        } else {
          await runSql('UPDATE caixa SET nota_fiscal_id = NULL WHERE nota_fiscal_id = ?', [nfIdNum]);
        }
      }
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Notas Fiscais', `ID ${req.params.id} - NF ${numero}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/notas-fiscais/:id', authRequired, async (req, res) => {
    try {
      const nf = await queryOne('SELECT * FROM notas_fiscais WHERE id = ?', [req.params.id]);
      if (!nf) return res.status(404).json({ erro: 'Nota Fiscal não encontrada.' });
      const cx = await queryAll('SELECT * FROM caixa WHERE nota_fiscal_id = ?', [nf.id]);
      const pagos = cx.filter(x => x.status === 'Realizado');
      if (pagos.length > 0) {
        return res.status(400).json({
          erro: `DEPENDÊNCIA DE BAIXA: A NF ${nf.numero} já possui recebimento/pagamento baixado no Financeiro. Desmarque o checkbox de baixa primeiro para depois excluir a Nota Fiscal.`
        });
      }
      for (const c of cx) {
        await runSql('DELETE FROM diario WHERE origem_id = ?', [c.id]);
        await runSql('DELETE FROM caixa WHERE id = ?', [c.id]);
      }
      await runSql("DELETE FROM diario WHERE origem = 'Nota Fiscal' AND origem_id = ?", [nf.id]);
      await runSql('DELETE FROM notas_fiscais WHERE id = ?', [nf.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR_NF_CASCATA', 'Nota Fiscal', `Excluiu NF ${nf.numero} e vínculos`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- PLANO DE CONTAS ---
  app.post('/api/plano-contas', authRequired, async (req, res) => {
    const { codigo, nome, tipo, natureza } = req.body;
    try {
      const id = await runSql('INSERT INTO plano_contas (codigo, nome, tipo, natureza) VALUES (?, ?, ?, ?)', [codigo.trim(), nome.trim(), tipo, natureza]);
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Plano de Contas', `${codigo} - ${nome}`);
      res.json({ id, ok: true });
    } catch (e) {
      res.status(400).json({ erro: 'Código de conta já cadastrado.' });
    }
  });

  app.put('/api/plano-contas/:id', authRequired, async (req, res) => {
    const { codigo, nome, tipo, natureza } = req.body;
    try {
      await runSql('UPDATE plano_contas SET codigo=?, nome=?, tipo=?, natureza=? WHERE id=?', [codigo.trim(), nome.trim(), tipo, natureza, req.params.id]);
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Plano de Contas', `ID ${req.params.id} - ${codigo}`);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ erro: 'Código de conta já existe.' });
    }
  });

  app.delete('/api/plano-contas/:id', authRequired, async (req, res) => {
    try {
      const conta = await queryOne('SELECT codigo FROM plano_contas WHERE id = ?', [req.params.id]);
      if (conta) {
        const usada = await queryOne('SELECT COUNT(*) AS total FROM diario WHERE conta_debito = ? OR conta_credito = ?', [conta.codigo, conta.codigo]);
        if (usada && Number(usada.total) > 0) return res.status(400).json({ erro: 'Conta já possui movimentações no Livro Diário.' });
      }
      await runSql('DELETE FROM plano_contas WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Plano de Contas', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/plano-contas/carregar-padrao', authRequired, async (req, res) => {
    try {
      const contasPadrao = [
        // 1. ATIVO (ITG 1000)
        ['1.1.1.01', 'Caixa Geral', 'Ativo', 'Devedora'],
        ['1.1.1.02', 'Bancos Conta Movimento (Consolidado)', 'Ativo', 'Devedora'],
        ['1.1.1.03', 'Aplicações Financeiras de Liquidez Imediata', 'Ativo', 'Devedora'],
        ['1.1.2.01', 'Clientes a Receber', 'Ativo', 'Devedora'],
        ['1.1.3.01', 'Estoques', 'Ativo', 'Devedora'],
        ['1.1.4.01', 'Impostos a Recuperar', 'Ativo', 'Devedora'],
        ['1.2.1.01', 'Imobilizado - Equipamentos, Móveis e Veículos', 'Ativo', 'Devedora'],
        ['1.2.1.99', '(-) Depreciação Acumulada', 'Ativo', 'Credora'],
        // 2. PASSIVO E PATRIMÔNIO LÍQUIDO (ITG 1000)
        ['2.1.1.01', 'Fornecedores a Pagar', 'Passivo', 'Credora'],
        ['2.1.2.01', 'Salários a Pagar', 'Passivo', 'Credora'],
        ['2.1.2.02', 'INSS e FGTS a Recolher', 'Passivo', 'Credora'],
        ['2.1.3.01', 'Impostos e Contribuições a Recolher', 'Passivo', 'Credora'],
        ['2.1.4.01', 'Empréstimos e Financiamentos CP', 'Passivo', 'Credora'],
        ['2.2.1.01', 'Empréstimos e Financiamentos LP', 'Passivo', 'Credora'],
        ['2.3.1.01', 'Capital Social', 'Patrimônio Líquido', 'Credora'],
        ['2.3.2.01', 'Lucros ou Prejuízos Acumulados', 'Patrimônio Líquido', 'Credora'],
        // 3. RECEITAS (ITG 1000)
        ['3.1.1.01', 'Receita de Prestação de Serviços', 'Receita', 'Credora'],
        ['3.1.1.02', 'Receita de Venda de Mercadorias', 'Receita', 'Credora'],
        ['3.1.1.03', 'Receita de Contratos Recorrentes', 'Receita', 'Credora'],
        ['3.2.1.01', '(-) Impostos sobre Vendas e Serviços', 'Receita', 'Devedora'],
        ['3.2.1.02', '(-) Cancelamentos e Descontos', 'Receita', 'Devedora'],
        ['3.3.1.01', 'Receitas Financeiras (Juros/Rendimentos)', 'Receita', 'Credora'],
        // 4. CUSTOS E DESPESAS (ITG 1000)
        ['4.1.1.01', 'Custos dos Serviços Prestados / Mercadorias', 'Despesa', 'Devedora'],
        ['4.2.1.01', 'Salários e Ordenados', 'Despesa', 'Devedora'],
        ['4.2.1.02', 'Encargos Sociais (INSS / FGTS)', 'Despesa', 'Devedora'],
        ['4.2.2.01', 'Aluguel, Energia, Água e Internet', 'Despesa', 'Devedora'],
        ['4.2.2.02', 'Despesas Administrativas e Materiais', 'Despesa', 'Devedora'],
        ['4.2.2.03', 'Serviços de Terceiros e Contabilidade', 'Despesa', 'Devedora'],
        ['4.2.2.04', 'Despesa de Depreciação', 'Despesa', 'Devedora'],
        ['4.3.1.01', 'Tarifas Bancárias e Despesas Financeiras', 'Despesa', 'Devedora']
      ];
      let inseridas = 0;
      for (const c of contasPadrao) {
        const existe = await queryOne('SELECT id FROM plano_contas WHERE codigo = ?', [c[0]]);
        if (!existe) {
          await runSql('INSERT INTO plano_contas (codigo, nome, tipo, natureza) VALUES (?, ?, ?, ?)', c);
          inseridas++;
        }
      }
      await registrarAuditoria(req.user.username, 'CARREGAR_PLANO_ITG1000', 'Plano de Contas', `Carregou ${inseridas} contas ITG 1000`);
      res.json({ ok: true, inseridas });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- DIÁRIO ---
  app.post('/api/diario', authRequired, async (req, res) => {
    try {
      const { data, historico, conta_debito, conta_credito, valor } = req.body;
      if (!conta_debito || !conta_credito) return res.status(400).json({ erro: 'Selecione Débito e Crédito.' });
      if (conta_debito === conta_credito) return res.status(400).json({ erro: 'Débito e crédito não podem ser iguais.' });
      const id = await runSql(`INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, criado_por) VALUES (?, ?, ?, ?, ?, 'Manual', ?)`,
        [data, historico, conta_debito, conta_credito, Number(valor), req.user.username]);
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Diário', `${historico} - R$ ${valor}`);
      res.json({ id, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/diario/:id', authRequired, async (req, res) => {
    try {
      const { data, historico, conta_debito, conta_credito, valor } = req.body;
      if (conta_debito === conta_credito) return res.status(400).json({ erro: 'Débito e crédito não podem ser iguais.' });
      await runSql('UPDATE diario SET data=?, historico=?, conta_debito=?, conta_credito=?, valor=? WHERE id=?',
        [data, historico, conta_debito, conta_credito, Number(valor), req.params.id]);
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Diário', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/diario/:id', authRequired, async (req, res) => {
    try {
      await runSql('DELETE FROM diario WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Diário', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/diario/:id/estornar', authRequired, async (req, res) => {
    try {
      const l = await queryOne('SELECT * FROM diario WHERE id = ?', [req.params.id]);
      if (!l) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
      if (l.estornado === 1) return res.status(400).json({ erro: 'Já estornado.' });
      await runSql('UPDATE diario SET estornado = 1 WHERE id = ?', [l.id]);
      const hoje = new Date().toISOString().substring(0, 10);
      await runSql(`INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, estornado, criado_por) VALUES (?, ?, ?, ?, ?, 'Estorno', ?, 1, ?)`,
        [hoje, `ESTORNO (#${l.id}): ${l.historico}`, l.conta_credito, l.conta_debito, l.valor, l.id, req.user.username]);
      await registrarAuditoria(req.user.username, 'ESTORNAR', 'Diário', `Estornou #${l.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- TOMBO ---
  app.post('/api/tombo', authRequired, async (req, res) => {
    const { codigo, descricao, categoria, fornecedor_id, data_aquisicao, valor_aquisicao, vida_util_meses, localizacao, conta_ativo, conta_banco, status, integrar } = req.body;
    let codFinal = (codigo || '').trim();
    try {
      if (!codFinal) {
        const ultimo = await queryOne('SELECT COUNT(*) AS total FROM tombo');
        codFinal = `TMB-${String((ultimo ? Number(ultimo.total) : 0) + 1).padStart(4, '0')}`;
      }
      const val = Number(valor_aquisicao);
      const id = await runSql(
        `INSERT INTO tombo (codigo, descricao, categoria, fornecedor_id, data_aquisicao, valor_aquisicao, vida_util_meses, localizacao, conta_ativo, conta_banco, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [codFinal, descricao, categoria || 'Equipamentos', fornecedor_id ? Number(fornecedor_id) : null, data_aquisicao, val, Number(vida_util_meses) || 60, localizacao || 'Sede', conta_ativo || '', conta_banco || '', status || 'Ativo']
      );
      if ((integrar === '1' || integrar === true) && conta_ativo && conta_banco) {
        const hist = `Aquisição Patrimônio ${codFinal} - ${descricao}`;
        await runSql(`INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, fornecedor_id, contabilizado, criado_por) VALUES (?, 'Saída', ?, 'Imobilizado', ?, 'Realizado', ?, ?, ?, 1, ?)`,
          [data_aquisicao, hist, val, conta_banco, conta_ativo, fornecedor_id ? Number(fornecedor_id) : null, req.user.username]);
        await runSql(`INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por) VALUES (?, ?, ?, ?, ?, 'Livro Tombo', ?, ?)`,
          [data_aquisicao, hist, conta_ativo, conta_banco, val, id, req.user.username]);
      }
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Livro Tombo', `${codFinal} - ${descricao}`);
      res.json({ id, codigo: codFinal, ok: true });
    } catch (e) {
      res.status(400).json({ erro: 'Código de tombo já existe.' });
    }
  });

  app.put('/api/tombo/:id', authRequired, async (req, res) => {
    const { codigo, descricao, categoria, fornecedor_id, data_aquisicao, valor_aquisicao, vida_util_meses, localizacao, conta_ativo, conta_banco, status } = req.body;
    try {
      await runSql(`UPDATE tombo SET codigo=?, descricao=?, categoria=?, fornecedor_id=?, data_aquisicao=?, valor_aquisicao=?, vida_util_meses=?, localizacao=?, conta_ativo=?, conta_banco=?, status=? WHERE id=?`,
        [codigo.trim(), descricao, categoria || '', fornecedor_id ? Number(fornecedor_id) : null, data_aquisicao, Number(valor_aquisicao), Number(vida_util_meses) || 60, localizacao || '', conta_ativo || '', conta_banco || '', status || 'Ativo', req.params.id]);
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Livro Tombo', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ erro: 'Código duplicado.' });
    }
  });

  app.delete('/api/tombo/:id', authRequired, async (req, res) => {
    try {
      await runSql('DELETE FROM tombo WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Livro Tombo', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- FOLHA ---
  app.post('/api/folha', authRequired, async (req, res) => {
    try {
      const { nome, cpf, cargo, admissao, salario_bruto, beneficios, descontos, status, tipo_vinculo, incide_inss, incide_fgts } = req.body;
      const vinc = tipo_vinculo || 'CLT';
      const hasInss = (incide_inss === undefined || incide_inss === '' || incide_inss === '1' || incide_inss === 1 || incide_inss === true) ? 1 : 0;
      const hasFgts = (incide_fgts === undefined || incide_fgts === '' || incide_fgts === '1' || incide_fgts === 1 || incide_fgts === true) ? 1 : 0;
      const id = await runSql(
        `INSERT INTO folha (nome, cpf, cargo, admissao, salario_bruto, beneficios, descontos, status, tipo_vinculo, incide_inss, incide_fgts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [nome, cpf || '', cargo || '', admissao || '', Number(salario_bruto), Number(beneficios) || 0, Number(descontos) || 0, status || 'Ativo', vinc, hasInss, hasFgts]
      );
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Colaborador', `${nome} (${vinc})`);
      res.json({ id, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/folha/:id', authRequired, async (req, res) => {
    try {
      const { nome, cpf, cargo, admissao, salario_bruto, beneficios, descontos, status, tipo_vinculo, incide_inss, incide_fgts } = req.body;
      const vinc = tipo_vinculo || 'CLT';
      const hasInss = (incide_inss === '1' || incide_inss === 1 || incide_inss === true) ? 1 : 0;
      const hasFgts = (incide_fgts === '1' || incide_fgts === 1 || incide_fgts === true) ? 1 : 0;
      await runSql(
        `UPDATE folha SET nome=?, cpf=?, cargo=?, admissao=?, salario_bruto=?, beneficios=?, descontos=?, status=?, tipo_vinculo=?, incide_inss=?, incide_fgts=? WHERE id=?`,
        [nome, cpf || '', cargo || '', admissao || '', Number(salario_bruto), Number(beneficios) || 0, Number(descontos) || 0, status || 'Ativo', vinc, hasInss, hasFgts, req.params.id]
      );
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Colaborador', `ID ${req.params.id} (${vinc})`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/folha/:id', authRequired, async (req, res) => {
    try {
      await runSql('DELETE FROM folha WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Colaborador', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/folha/processar', authRequired, async (req, res) => {
    try {
      const { competencia, conta_banco, conta_salarios, conta_encargos, conta_passivo_enc, gerar_inss, gerar_fgts } = req.body;
      const comp = competencia || new Date().toISOString().substring(0, 7);
      if (!conta_banco || !conta_salarios) return res.status(400).json({ erro: 'Selecione as contas contábeis.' });
      const ativos = await queryAll("SELECT * FROM folha WHERE status = 'Ativo'");
      if (!ativos.length) return res.status(400).json({ erro: 'Nenhum colaborador ativo.' });

      const aplicarInssLote = !(gerar_inss === '0' || gerar_inss === 0 || gerar_inss === false);
      const aplicarFgtsLote = !(gerar_fgts === '0' || gerar_fgts === 0 || gerar_fgts === false);

      let totalLiquido = 0, totalINSS = 0, totalFGTS = 0, totalBruto = 0;
      for (const f of ativos) {
        const inss = aplicarInssLote ? calcularINSSColaborador(f) : 0;
        const incFgtsColab = f.incide_fgts === undefined || f.incide_fgts === null ? 1 : Number(f.incide_fgts);
        const fgts = (aplicarFgtsLote && incFgtsColab === 1) ? Number((f.salario_bruto * 0.08).toFixed(2)) : 0;
        const liq = Number((f.salario_bruto + (f.beneficios || 0) - inss - (f.descontos || 0)).toFixed(2));
        totalBruto += f.salario_bruto + (f.beneficios || 0);
        totalINSS += inss;
        totalFGTS += fgts;
        totalLiquido += liq;
      }

      const procId = await runSql(
        `INSERT INTO folha_processamentos (competencia, qtd_colaboradores, total_bruto, total_inss, total_fgts, total_liquido, processado_por) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [comp, ativos.length, Number(totalBruto.toFixed(2)), Number(totalINSS.toFixed(2)), Number(totalFGTS.toFixed(2)), Number(totalLiquido.toFixed(2)), req.user.username]
      );

      const dataLanc = `${comp}-28`;
      const cxSal = await runSql(
        `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, origem_banco, contabilizado, criado_por)
         VALUES (?, 'Saída', ?, 'Folha de Pagamento', ?, 'Pendente', ?, ?, ?, 1, ?)`,
        [dataLanc, `Folha Salarial / Pró-Labore (${comp}) - ${ativos.length} colab.`, Number(totalLiquido.toFixed(2)), conta_banco, conta_salarios, `FOLHA:${procId}`, req.user.username]
      );
      await runSql(`INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por) VALUES (?, ?, ?, ?, ?, 'Folha', ?, ?)`,
        [dataLanc, `Provisão Folha / Pró-Labore (${comp})`, conta_salarios, '2.1.2.01', Number(totalLiquido.toFixed(2)), cxSal, req.user.username]);

      const totalEncargos = Number((totalINSS + totalFGTS).toFixed(2));
      if (totalEncargos > 0 && conta_encargos && conta_passivo_enc) {
        const partes = [];
        if (totalINSS > 0) partes.push(`INSS R$ ${totalINSS.toFixed(2)}`);
        if (totalFGTS > 0) partes.push(`FGTS R$ ${totalFGTS.toFixed(2)}`);
        const cxEnc = await runSql(
          `INSERT INTO caixa (data, tipo, descricao, categoria, valor, status, conta_banco, conta_contrapartida, origem_banco, contabilizado, criado_por)
           VALUES (?, 'Saída', ?, 'Encargos Sociais', ?, 'Pendente', ?, ?, ?, 1, ?)`,
          [dataLanc, `Encargos Folha (${comp}) - ${partes.join(' + ')}`, totalEncargos, conta_banco, conta_encargos, `FOLHA:${procId}`, req.user.username]
        );
        await runSql(`INSERT INTO diario (data, historico, conta_debito, conta_credito, valor, origem, origem_id, criado_por) VALUES (?, ?, ?, ?, ?, 'Folha', ?, ?)`,
          [dataLanc, `Provisão Encargos Sociais (${comp})`, conta_encargos, conta_passivo_enc, totalEncargos, cxEnc, req.user.username]);
      }

      await registrarAuditoria(req.user.username, 'PROCESSAR_FOLHA', 'Folha', `Competência ${comp} (INSS: R$ ${totalINSS.toFixed(2)}, FGTS: R$ ${totalFGTS.toFixed(2)})`);
      res.json({ ok: true, totalLiquido, totalINSS, totalFGTS, totalBruto });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- MODELOS DE E-MAIL ---
  app.post('/api/modelos-email', authRequired, async (req, res) => {
    try {
      const { titulo, categoria, destinatario_padrao, assunto, corpo } = req.body;
      if (!titulo || !assunto || !corpo) return res.status(400).json({ erro: 'Informe título, assunto e corpo do modelo.' });
      const id = await runSql(
        `INSERT INTO modelos_email (titulo, categoria, destinatario_padrao, assunto, corpo, criado_por) VALUES (?, ?, ?, ?, ?, ?)`,
        [titulo.trim(), categoria || 'Geral', destinatario_padrao || '', assunto.trim(), corpo, req.user.username]
      );
      await registrarAuditoria(req.user.username, 'INCLUIR', 'Modelo de E-mail', titulo);
      res.json({ id, ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.put('/api/modelos-email/:id', authRequired, async (req, res) => {
    try {
      const { titulo, categoria, destinatario_padrao, assunto, corpo } = req.body;
      if (!titulo || !assunto || !corpo) return res.status(400).json({ erro: 'Informe título, assunto e corpo do modelo.' });
      await runSql(
        `UPDATE modelos_email SET titulo=?, categoria=?, destinatario_padrao=?, assunto=?, corpo=?, atualizado_em=CURRENT_TIMESTAMP WHERE id=?`,
        [titulo.trim(), categoria || 'Geral', destinatario_padrao || '', assunto.trim(), corpo, req.params.id]
      );
      await registrarAuditoria(req.user.username, 'ALTERAR', 'Modelo de E-mail', `ID ${req.params.id} - ${titulo}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/modelos-email/:id', authRequired, async (req, res) => {
    try {
      await runSql('DELETE FROM modelos_email WHERE id = ?', [req.params.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR', 'Modelo de E-mail', `ID ${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/modelos-email/carregar-padrao', authRequired, async (req, res) => {
    try {
      const modelosPadrao = getModelosEmailPadrao();
      let inseridos = 0;
      for (const m of modelosPadrao) {
        const existe = await queryOne('SELECT id FROM modelos_email WHERE titulo = ?', [m.titulo]);
        if (!existe) {
          await runSql(
            'INSERT INTO modelos_email (titulo, categoria, destinatario_padrao, assunto, corpo, criado_por) VALUES (?, ?, ?, ?, ?, ?)',
            [m.titulo, m.categoria, m.destinatario_padrao, m.assunto, m.corpo, req.user.username]
          );
          inseridos++;
        }
      }
      await registrarAuditoria(req.user.username, 'CARREGAR_MODELOS_EMAIL', 'Modelo de E-mail', `Carregou ${inseridos} modelos padrão`);
      res.json({ ok: true, inseridos });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.delete('/api/folha-processamentos/:id', authRequired, async (req, res) => {
    try {
      const proc = await queryOne('SELECT * FROM folha_processamentos WHERE id = ?', [req.params.id]);
      if (!proc) return res.status(404).json({ erro: 'Processamento não encontrado.' });

      const vinculados = await queryAll(
        "SELECT * FROM caixa WHERE origem_banco = ? OR (categoria IN ('Folha de Pagamento', 'Encargos Sociais') AND descricao LIKE ?)",
        [`FOLHA:${proc.id}`, `%(${proc.competencia})%`]
      );
      const jaPagos = vinculados.filter(v => v.status === 'Realizado');
      if (jaPagos.length > 0) {
        const ids = jaPagos.map(x => '#' + x.id).join(', ');
        return res.status(400).json({
          erro: `BLOQUEIO POR DEPENDÊNCIA: Não é possível excluir a Folha (${proc.competencia}) pois existem ${jaPagos.length} pagamento(s) já baixado(s) no Fluxo de Caixa (${ids}). Volte ao Fluxo de Caixa, desmarque o checkbox de baixa desses itens e tente excluir a folha novamente.`
        });
      }

      for (const v of vinculados) {
        await runSql('DELETE FROM diario WHERE origem_id = ?', [v.id]);
        await runSql('DELETE FROM caixa WHERE id = ?', [v.id]);
      }
      await runSql("DELETE FROM diario WHERE origem = 'Folha' AND historico LIKE ?", [`%(${proc.competencia})%`]);
      await runSql('DELETE FROM folha_processamentos WHERE id = ?', [proc.id]);
      await registrarAuditoria(req.user.username, 'EXCLUIR_FOLHA_CASCATA', 'Folha', `Excluiu folha ${proc.competencia} e ${vinculados.length} lançamentos vinculados`);
      res.json({ ok: true, removidos: vinculados.length });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- EXPORTAÇÕES SPED (CONTÁBIL ECD & FISCAL EFD) ---
  app.get('/api/exportar/sped-ecd', authRequired, async (req, res) => {
    try {
      const anoAtual = new Date().getFullYear();
      const dtIni = req.query.dt_ini || `${anoAtual}-01-01`;
      const dtFin = req.query.dt_fin || `${anoAtual}-12-31`;
      const codMun = spedDigits(req.query.cod_mun || '2927408') || '2927408';
      const numOrd = String(req.query.num_ord || '1');

      const emp = (await queryOne('SELECT * FROM empresas ORDER BY principal DESC, id ASC')) || {};
      const uf = (emp.cidade_uf || '').split('/').pop()?.trim().toUpperCase().substring(0, 2) || 'BA';
      const cnpj = spedDigits(emp.cnpj);
      const ie = spedDigits(emp.ie);
      const im = spedDigits(emp.im);

      const plano = await queryAll('SELECT * FROM plano_contas ORDER BY codigo');
      const diario = await queryAll('SELECT * FROM diario WHERE data >= ? AND data <= ? ORDER BY data ASC, id ASC', [dtIni, dtFin]);

      const linhas = [];
      // BLOCO 0
      const b0 = [];
      b0.push(spedLine(['0000', 'LECD', spedDate(dtIni), spedDate(dtFin), emp.razao_social || 'EMPRESA NAO CADASTRADA', cnpj, uf, ie, codMun, im, '', '0', '0', '1', '0', '0', '', '', 'N', 'N', '', '0', '0']));
      b0.push(spedLine(['0001', '0']));
      b0.push(spedLine(['0007', '00', '']));
      b0.push(spedLine(['0990', String(b0.length + 1)]));
      linhas.push(...b0);

      // BLOCO I
      const bI = [];
      bI.push(spedLine(['I001', '0']));
      bI.push(spedLine(['I010', 'G', '9.00']));
      bI.push(spedLine(['I030', 'TERMO DE ABERTURA', numOrd, 'LIVRO DIARIO GERAL', '', emp.razao_social || 'EMPRESA', '', cnpj, '', '', spedDate(dtFin), emp.cidade_uf || '']));

      // I050 - Plano de Contas
      const codNatMap = { 'Ativo': '01', 'Passivo': '02', 'Patrimônio Líquido': '03', 'Receita': '04', 'Despesa': '04' };
      for (const c of plano) {
        const nivel = c.codigo.split('.').length;
        const ctaSup = nivel > 1 ? c.codigo.split('.').slice(0, -1).join('.') : '';
        bI.push(spedLine(['I050', spedDate(dtIni), codNatMap[c.tipo] || '09', 'A', String(nivel), c.codigo, ctaSup, c.nome]));
      }

      // I150 / I155 - Saldos Periódicos
      bI.push(spedLine(['I150', spedDate(dtIni), spedDate(dtFin)]));
      for (const c of plano) {
        const deb = diario.filter(d => d.conta_debito === c.codigo).reduce((s, d) => s + Number(d.valor || 0), 0);
        const cre = diario.filter(d => d.conta_credito === c.codigo).reduce((s, d) => s + Number(d.valor || 0), 0);
        if (deb === 0 && cre === 0) continue;
        const saldo = c.natureza === 'Devedora' ? (deb - cre) : (cre - deb);
        const indFin = (c.natureza === 'Devedora' ? saldo >= 0 : saldo < 0) ? 'D' : 'C';
        bI.push(spedLine(['I155', c.codigo, '', '0,00', 'D', spedVal(deb), spedVal(cre), spedVal(saldo), indFin]));
      }

      // I200 / I250 - Lançamentos Contábeis
      for (const d of diario) {
        bI.push(spedLine(['I200', String(d.id), spedDate(d.data), spedVal(d.valor), 'N', '']));
        bI.push(spedLine(['I250', d.conta_debito, '', spedVal(d.valor), 'D', '', '', d.historico || 'LANCAMENTO CONTABIL', '']));
        bI.push(spedLine(['I250', d.conta_credito, '', spedVal(d.valor), 'C', '', '', d.historico || 'LANCAMENTO CONTABIL', '']));
      }
      bI.push(spedLine(['I990', String(bI.length + 1)]));
      linhas.push(...bI);

      // BLOCO J
      const bJ = [];
      bJ.push(spedLine(['J001', '0']));
      bJ.push(spedLine(['J005', spedDate(dtIni), spedDate(dtFin), '1', '']));
      // J150 - DRE Resumida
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

      // BLOCO 9
      linhas.push(...buildBloco9(linhas));

      await registrarAuditoria(req.user.username, 'EXPORTAR_SPED_ECD', 'Exportações', `SPED Contábil (ECD) ${dtIni} a ${dtFin} (${diario.length} lanç.)`);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="SPED_ECD_${dtIni}_a_${dtFin}.txt"`);
      res.send(linhas.join('\r\n') + '\r\n');
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.get('/api/exportar/sped-efd', authRequired, async (req, res) => {
    try {
      const hoje = new Date();
      const ym = hoje.toISOString().substring(0, 7);
      const dtIni = req.query.dt_ini || `${ym}-01`;
      const dtFin = req.query.dt_fin || `${ym}-31`;
      const codMun = spedDigits(req.query.cod_mun || '2927408') || '2927408';
      const indPerfil = (req.query.ind_perfil || 'A').toUpperCase();
      const indAtiv = String(req.query.ind_ativ || '1');

      const emp = (await queryOne('SELECT * FROM empresas ORDER BY principal DESC, id ASC')) || {};
      const uf = (emp.cidade_uf || '').split('/').pop()?.trim().toUpperCase().substring(0, 2) || 'BA';
      const cnpj = spedDigits(emp.cnpj);
      const ie = spedDigits(emp.ie);
      const im = spedDigits(emp.im);

      const notas = await queryAll('SELECT * FROM notas_fiscais WHERE data_emissao >= ? AND data_emissao <= ? ORDER BY data_emissao ASC, id ASC', [dtIni, dtFin]);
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
      // BLOCO 0
      const b0 = [];
      b0.push(spedLine(['0000', '018', '0', spedDate(dtIni), spedDate(dtFin), emp.razao_social || 'EMPRESA NAO CADASTRADA', cnpj, '', uf, ie, codMun, im, '', indPerfil, indAtiv]));
      b0.push(spedLine(['0001', '0']));
      b0.push(spedLine(['0005', emp.nome_fantasia || emp.razao_social || 'EMPRESA', spedDigits(emp.cep), emp.endereco || '', '', '', '', spedDigits(emp.telefone), '', emp.email || '']));
      b0.push(spedLine(['0100', emp.cont_nome || 'CONTADOR', spedDigits(emp.cont_cpf), emp.cont_crc || '', '', '', '', '', '', '', spedDigits(emp.cont_telefone), '', emp.cont_email || '', codMun]));
      for (const p of parceirosMap.values()) {
        b0.push(spedLine(['0150', p.cod, p.nome, '1058', p.cnpj, p.cpf, '', codMun, '', '', '', '', '']));
      }
      b0.push(spedLine(['0990', String(b0.length + 1)]));
      linhas.push(...b0);

      // BLOCO B (Sem movimento)
      linhas.push(spedLine(['B001', '1']), spedLine(['B990', '2']));

      // BLOCO C (Documentos Fiscais)
      const bC = [];
      bC.push(spedLine(['C001', notas.length ? '0' : '1']));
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

      // Blocos obrigatórios sem movimento (D, E, G, H, K, 1)
      for (const blk of ['D', 'E', 'G', 'H', 'K', '1']) {
        linhas.push(spedLine([`${blk}001`, '1']), spedLine([`${blk}990`, '2']));
      }

      // BLOCO 9
      linhas.push(...buildBloco9(linhas));

      await registrarAuditoria(req.user.username, 'EXPORTAR_SPED_EFD', 'Exportações', `SPED Fiscal (EFD) ${dtIni} a ${dtFin} (${notas.length} NFs)`);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="SPED_EFD_${dtIni}_a_${dtFin}.txt"`);
      res.send(linhas.join('\r\n') + '\r\n');
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // --- BACKUPS & ZERAR ---
  app.get('/api/backup/db', authRequired, async (req, res) => {
    try {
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
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.get('/api/backup/json', authRequired, async (req, res) => {
    try {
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
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  app.post('/api/admin/zerar-banco', authRequired, async (req, res) => {
    if (req.user.perfil !== 'Admin') return res.status(403).json({ erro: 'Apenas administradores podem zerar o banco.' });
    try {
      const tabelas = ['empresas', 'plano_contas', 'fornecedores', 'contratos', 'caixa', 'diario', 'tombo', 'folha', 'folha_processamentos', 'notas_fiscais', 'regras_bancarias', 'auditoria'];
      for (const t of tabelas) {
        await execRaw(`DELETE FROM ${t}`);
      }
      await registrarAuditoria(req.user.username, 'ZERAR_BANCO', 'Sistema', 'Todos os registros foram zerados');
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ erro: err.message });
    }
  });

  // Opcional: serve o Frontend pelo mesmo serviço caso não queira subir 2 serviços separados no Railway
  if (SERVE_FRONTEND) {
    const frontDir = path.join(__dirname, '..', 'frontend');
    app.get('/config.js', (req, res) => {
      res.type('application/javascript').send(`window.APP_CONFIG = { API_URL: "" };`);
    });
    app.use(express.static(frontDir));
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log('=======================================================');
    console.log('   SISTEMA DA EMPRESA v4.5.0 - PRODUÇÃO (RAILWAY)');
    console.log('=======================================================');
    console.log(`   Porta:          ${PORT}`);
    console.log(`   Banco de dados: MySQL (Railway)`);
    console.log(`   Serve Frontend: ${SERVE_FRONTEND}`);
    console.log('=======================================================');
  });
}

startApi().catch(err => {
  console.error('Erro ao iniciar a API:', err);
  process.exit(1);
});
