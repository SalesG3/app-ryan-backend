process.env.NODE_ENV = 'test';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword, createToken, verifyToken } = require('../src/services/auth.service');
const { gerarConteudoSpedEcd, spedDigits } = require('../src/services/sped.service');
const { createApp } = require('../src/app');

describe('1. Testes Unitários - Autenticação e SPED', () => {
  it('deve gerar hash scrypt e validar senha corretamente', () => {
    const hash = hashPassword('SenhaForte@2026');
    assert.ok(hash.includes(':'));
    assert.equal(verifyPassword('SenhaForte@2026', hash), true);
    assert.equal(verifyPassword('SenhaErrada', hash), false);
  });

  it('deve assinar e verificar token JWT/HMAC válido e rejeitar adulterado', () => {
    const token = createToken({ id: 1, username: 'admin', nome: 'Admin', perfil: 'Admin' });
    const decoded = verifyToken(token);
    assert.equal(decoded.username, 'admin');
    assert.equal(decoded.perfil, 'Admin');

    const adulterado = token.slice(0, -3) + 'xyz';
    assert.equal(verifyToken(adulterado), null);
  });

  it('deve limpar caracteres não numéricos e gerar estrutura SPED ECD válida', () => {
    assert.equal(spedDigits('12.345.678/0001-99'), '12345678000199');
    const txt = gerarConteudoSpedEcd({
      emp: { razao_social: 'EMPRESA TESTE LTDA', cnpj: '12345678000199', cidade_uf: 'Salvador/BA' },
      plano: [{ codigo: '1.01', nome: 'Caixa', tipo: 'Ativo', natureza: 'Devedora' }],
      diario: [],
      dtIni: '2026-01-01',
      dtFin: '2026-01-31',
      codMun: '2927408',
      numOrd: '1'
    });
    assert.ok(txt.startsWith('|0000|LECD|'));
    assert.ok(txt.includes('|9999|'));
  });
});

describe('2. Testes de Integração - Rotas HTTP e Segurança', () => {
  let server;
  let baseUrl;

  before(async () => {
    const app = createApp();
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(() => {
    if (server) server.close();
  });

  it('deve retornar headers de segurança e remover X-Powered-By', async () => {
    const res = await fetch(`${baseUrl}/api/rota-inexistente`);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-powered-by'), null);

    const body = await res.json();
    assert.match(body.erro, /Rota não encontrada/);
  });

  it('deve exigir autenticação em rotas protegidas (/api/bootstrap)', async () => {
    const res = await fetch(`${baseUrl}/api/bootstrap`);
    assert.equal(res.status, 401);
  });

  it('deve rejeitar login sem credenciais e aplicar Rate Limit após 10 tentativas', async () => {
    const resVazio = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(resVazio.status, 400);

    for (let i = 0; i < 9; i++) {
      const r = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      assert.equal(r.status, 400);
    }

    const resBloqueado = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(resBloqueado.status, 429);
  });
});