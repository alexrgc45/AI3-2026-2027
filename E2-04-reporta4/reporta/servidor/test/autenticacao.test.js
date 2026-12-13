const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { after, before, test } = require('node:test');
const jwt = require('jsonwebtoken');
const modelos = require('../modelos');

process.env.SESSAO_SEGREDO = 'test-secret-with-at-least-32-characters';
process.env.OAUTH_CLIENT_ID = 'test-client-id';
process.env.OAUTH_CLIENT_SECRET = 'test-client-secret';
process.env.OAUTH_URL_RETORNO = 'http://localhost:3000/v1/auth/github/retorno';

const app = require('../servidor');
const fetchOriginal = global.fetch;
let servidor;
let baseUrl;

function pedir(caminho, opcoes) {
  return new Promise((resolve, reject) => {
    const url = new URL(caminho, baseUrl);
    const pedido = http.request(url, opcoes || {}, (resposta) => {
      const partes = [];
      resposta.on('data', (parte) => partes.push(parte));
      resposta.on('end', () => resolve({
        status: resposta.statusCode,
        headers: resposta.headers,
        body: Buffer.concat(partes).toString('utf8')
      }));
    });
    pedido.on('error', reject);
    pedido.end();
  });
}

before(async () => {
  servidor = app.listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  global.fetch = fetchOriginal;
  servidor.closeAllConnections();
  await new Promise((resolve) => servidor.close(resolve));
});

test('OAuth GitHub usa PKCE no servidor e cria uma sessão sem expor o token', async () => {
  const clientId = process.env.OAUTH_CLIENT_ID;
  delete process.env.OAUTH_CLIENT_ID;
  const semConfiguracao = await pedir('/v1/auth/github/inicio');
  assert.equal(semConfiguracao.status, 503);
  assert.match(semConfiguracao.headers['cache-control'], /no-store/);
  process.env.OAUTH_CLIENT_ID = clientId;

  const anonimo = await pedir('/v1/categorias');
  assert.equal(anonimo.status, 200);
  assert.match(anonimo.headers['cache-control'], /max-age=3600/);

  const semIdentidade = await pedir('/v1/ocorrencias/alteracoes?desde=invalido');
  assert.equal(semIdentidade.status, 401);
  const anonimoComCabecalho = await pedir('/v1/ocorrencias/alteracoes?desde=invalido', {
    headers: { 'X-Cidadao': '123e4567-e89b-42d3-a456-426614174000' }
  });
  assert.equal(anonimoComCabecalho.status, 400);

  const inicio = await pedir('/v1/auth/github/inicio');
  assert.equal(inicio.status, 302);
  const destino = new URL(inicio.headers.location);
  assert.equal(destino.origin, 'https://github.com');
  assert.equal(destino.pathname, '/login/oauth/authorize');
  assert.equal(destino.searchParams.get('response_type'), 'code');
  assert.equal(destino.searchParams.get('code_challenge_method'), 'S256');

  const cookieOAuth = inicio.headers['set-cookie']
    .find((cookie) => cookie.startsWith('reporta_oauth='));
  assert.ok(cookieOAuth);
  assert.match(cookieOAuth, /HttpOnly/i);
  assert.match(cookieOAuth, /Secure/i);
  assert.match(cookieOAuth, /SameSite=Lax/i);
  assert.match(cookieOAuth, /Path=\/v1\/auth/i);
  assert.match(cookieOAuth, /Max-Age=600/i);
  const valorCookieOAuth = cookieOAuth.split(';', 1)[0].slice('reporta_oauth='.length);
  const transacao = jwt.verify(valorCookieOAuth, process.env.SESSAO_SEGREDO, { issuer: 'reporta' });
  assert.equal(transacao.state, destino.searchParams.get('state'));
  assert.equal(
    destino.searchParams.get('code_challenge'),
    crypto.createHash('sha256').update(transacao.verifier).digest('base64url')
  );

  global.fetch = async () => {
    throw new Error('Uma transação com state inválido não deve chamar o GitHub.');
  };
  const stateInvalido = await pedir(
    `/v1/auth/github/retorno?code=one-time-code&state=invalid`,
    { headers: { Cookie: `reporta_oauth=${valorCookieOAuth}` } }
  );
  assert.equal(stateInvalido.status, 400);
  assert.ok(stateInvalido.headers['set-cookie'].some((cookie) =>
    cookie.startsWith('reporta_oauth=;') && /Path=\/v1\/auth/i.test(cookie)));
  const stateEmFalta = await pedir(
    '/v1/auth/github/retorno?code=one-time-code',
    { headers: { Cookie: `reporta_oauth=${valorCookieOAuth}` } }
  );
  assert.equal(stateEmFalta.status, 400);
  assert.ok(stateEmFalta.headers['set-cookie'].some((cookie) => cookie.startsWith('reporta_oauth=;')));
  const erroComStateInvalido = await pedir(
    '/v1/auth/github/retorno?error=access_denied&state=invalid',
    { headers: { Cookie: `reporta_oauth=${valorCookieOAuth}` } }
  );
  assert.equal(erroComStateInvalido.status, 400);
  const erroComStateValido = await pedir(
    `/v1/auth/github/retorno?error=access_denied&state=${encodeURIComponent(transacao.state)}`,
    { headers: { Cookie: `reporta_oauth=${valorCookieOAuth}` } }
  );
  assert.equal(erroComStateValido.status, 302);
  assert.equal(erroComStateValido.headers.location, '/?login=cancelled');
  assert.ok(erroComStateValido.headers['set-cookie'].some((cookie) =>
    cookie.startsWith('reporta_oauth=;') && /Path=\/v1\/auth/i.test(cookie)));

  global.fetch = async (url, opcoes) => {
    if (url === 'https://github.com/login/oauth/access_token') {
      const formulario = new URLSearchParams(opcoes.body);
      assert.equal(formulario.get('code'), 'one-time-code');
      assert.equal(formulario.get('code_verifier'), transacao.verifier);
      assert.equal(formulario.get('client_secret'), process.env.OAUTH_CLIENT_SECRET);
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'gho_test_access_token' })
      };
    }
    assert.equal(url, 'https://api.github.com/user');
    assert.equal(opcoes.headers.Authorization, 'Bearer gho_test_access_token');
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 1234, login: 'test-user', name: 'Test User', avatar_url: null })
    };
  };

  const callback = await pedir(
    `/v1/auth/github/retorno?code=one-time-code&state=${encodeURIComponent(transacao.state)}`,
    { headers: { Cookie: `reporta_oauth=${valorCookieOAuth}` } }
  );
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.location, '/');
  const cookieSessao = callback.headers['set-cookie']
    .find((cookie) => cookie.startsWith('reporta_sessao='));
  assert.ok(cookieSessao);
  assert.match(cookieSessao, /HttpOnly/i);
  assert.match(cookieSessao, /Secure/i);
  assert.match(cookieSessao, /SameSite=Lax/i);
  assert.doesNotMatch(cookieSessao, /gho_test_access_token/);

  const valorCookieSessao = cookieSessao.split(';', 1)[0].slice('reporta_sessao='.length);
  const claimsSessao = jwt.verify(valorCookieSessao, process.env.SESSAO_SEGREDO, { issuer: 'reporta' });
  assert.equal(claimsSessao.sub, 'github:1234');
  assert.equal(claimsSessao.fornecedor, 'github');
  assert.equal(typeof claimsSessao.exp, 'number');
  assert.doesNotMatch(JSON.stringify(claimsSessao), /gho_test_access_token/);

  const findByIdOriginal = modelos.Contador.findById;
  const findOriginal = modelos.Ocorrencia.find;
  const identidadesConsultadas = [];
  modelos.Contador.findById = () => ({ lean: async () => ({ valor: 0 }) });
  modelos.Ocorrencia.find = (filtro) => {
    identidadesConsultadas.push(filtro.participantes);
    return {
      sort() { return this; },
      lean: async () => []
    };
  };
  try {
    const consultaConta = await pedir('/v1/ocorrencias/alteracoes?desde=0', {
      headers: {
        Cookie: `reporta_sessao=${valorCookieSessao}`,
        'X-Cidadao': '123e4567-e89b-42d3-a456-426614174000'
      }
    });
    assert.equal(consultaConta.status, 200);
    const consultaAnonima = await pedir('/v1/ocorrencias/alteracoes?desde=0', {
      headers: { 'X-Cidadao': '123e4567-e89b-42d3-a456-426614174000' }
    });
    assert.equal(consultaAnonima.status, 200);
    assert.deepEqual(identidadesConsultadas, [
      'github:1234',
      '123e4567-e89b-42d3-a456-426614174000'
    ]);
  } finally {
    modelos.Contador.findById = findByIdOriginal;
    modelos.Ocorrencia.find = findOriginal;
  }

  const cookieInvalidoComCidadao = await pedir('/v1/ocorrencias/alteracoes?desde=0', {
    headers: {
      Cookie: 'reporta_sessao=invalid',
      'X-Cidadao': '123e4567-e89b-42d3-a456-426614174000'
    }
  });
  assert.equal(cookieInvalidoComCidadao.status, 401);

  const sessao = await pedir('/v1/sessao', {
    headers: { Cookie: `reporta_sessao=${valorCookieSessao}` }
  });
  assert.equal(sessao.status, 200);
  assert.deepEqual(JSON.parse(sessao.body), {
    autenticado: true,
    fornecedor: 'github',
    id: '1234',
    nome: 'Test User'
  });
  assert.doesNotMatch(sessao.body, /gho_test_access_token/);

  const sessaoComoAlternativa = await pedir('/v1/ocorrencias/alteracoes?desde=invalido', {
    headers: { Cookie: `reporta_sessao=${valorCookieSessao}` }
  });
  assert.equal(sessaoComoAlternativa.status, 400);

  const logout = await pedir('/v1/sessao', {
    method: 'DELETE',
    headers: { Cookie: `reporta_sessao=${valorCookieSessao}` }
  });
  assert.equal(logout.status, 204);
  assert.equal(logout.body, '');
  assert.ok(logout.headers['set-cookie'].some((cookie) => cookie.startsWith('reporta_sessao=;')));
});
