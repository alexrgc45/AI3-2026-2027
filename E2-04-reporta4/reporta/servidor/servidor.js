const mongoose = require('mongoose');
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { distanciaEmMetros } = require('./geo');
const { Ocorrencia, Fotografia, ChaveIdempotencia, Contador } = require('./modelos');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const COOKIE_SESSAO = 'reporta_sessao';
const COOKIE_OAUTH = 'reporta_oauth';
const COOKIE_OAUTH_PATH = '/v1/auth';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIXO_JPEG = 'data:image/jpeg;base64,';

const categorias = [
  { id: 'buraco', nome: 'Buraco ou abatimento no pavimento', raio: 15 },
  { id: 'iluminacao', nome: 'Iluminacao publica', raio: 30 },
  { id: 'lixo', nome: 'Lixo ou entulho na via publica', raio: 20 },
  { id: 'semaforo', nome: 'Semaforo avariado', raio: 25 },
  { id: 'sinalizacao', nome: 'Sinalizacao rodoviaria', raio: 20 }
];
const categoriasPorId = new Map(categorias.map((categoria) => [categoria.id, categoria]));

let perdaRespostaSimuladaUsada = false;
let simulacoes503Restantes = Math.max(0, Number.parseInt(process.env.SIMULAR_503 || '0', 10) || 0);

app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  if (req.path.startsWith('/v1/')) {
    res.set('Cache-Control', 'no-store');
  }
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

// Encaminha os erros das rotas async para o tratamento de erros (necessário no Express 4).
const rota = (funcao) => (req, res, next) => funcao(req, res, next).catch(next);

function segredoSessao() {
  const segredo = process.env.SESSAO_SEGREDO;
  return segredo && segredo.length >= 32 ? segredo : null;
}

function opcoesCookie(maxAge, cookiePath = '/') {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: cookiePath,
    maxAge
  };
}

function limparCookie(res, nome, cookiePath = '/') {
  res.clearCookie(nome, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: cookiePath
  });
}

function lerCookie(req, nome) {
  const cabecalho = req.get('Cookie');
  if (!cabecalho) return null;
  for (const parte of cabecalho.split(';')) {
    const separador = parte.indexOf('=');
    if (separador >= 0 && parte.slice(0, separador).trim() === nome) {
      return parte.slice(separador + 1).trim();
    }
  }
  return null;
}

function configuracaoOAuth() {
  const { OAUTH_CLIENT_ID, OAUTH_CLIENT_SECRET, OAUTH_URL_RETORNO } = process.env;
  if (!OAUTH_CLIENT_ID || !OAUTH_CLIENT_SECRET || !OAUTH_URL_RETORNO) {
    return null;
  }
  return { clientId: OAUTH_CLIENT_ID, clientSecret: OAUTH_CLIENT_SECRET, redirectUri: OAUTH_URL_RETORNO };
}

function lerSessao(req, res) {
  const token = lerCookie(req, COOKIE_SESSAO);
  if (token === null) return { autenticado: false, presente: false };
  const segredo = segredoSessao();
  if (!segredo) {
    responderErro(res, 503, 'SESSAO_SEGREDO tem de ter pelo menos 32 caracteres.');
    return { erro: true };
  }
  try {
    const sessao = jwt.verify(token, segredo, { issuer: 'reporta' });
    if (sessao && typeof sessao === 'object' &&
        typeof sessao.sub === 'string' &&
        sessao.fornecedor === 'github' &&
        sessao.sub.startsWith(`${sessao.fornecedor}:`) &&
        sessao.sub.length > sessao.fornecedor.length + 1 &&
        typeof sessao.nome === 'string') {
      return {
        autenticado: true,
        id: sessao.sub.slice(sessao.fornecedor.length + 1),
        fornecedor: sessao.fornecedor,
        nome: sessao.nome,
        presente: true
      };
    }
  } catch (erro) {
    // Cookies expirados ou inválidos deixam de autenticar e são removidos.
  }
  limparCookie(res, COOKIE_SESSAO);
  return { autenticado: false, presente: true };
}

app.get('/v1/auth/github/inicio', rota(async (req, res) => {
  const configuracao = configuracaoOAuth();
  if (!configuracao) return responderErro(res, 503, 'A autenticação OAuth não está configurada no servidor.');
  const segredo = segredoSessao();
  if (!segredo) return responderErro(res, 503, 'SESSAO_SEGREDO tem de ter pelo menos 32 caracteres.');
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const transacao = jwt.sign({ state, verifier }, segredo, { issuer: 'reporta', expiresIn: '10m' });

  res.cookie(COOKIE_OAUTH, transacao, opcoesCookie(10 * 60 * 1000, COOKIE_OAUTH_PATH));
  const autorizacao = new URL('https://github.com/login/oauth/authorize');
  autorizacao.search = new URLSearchParams({
    response_type: 'code',
    client_id: configuracao.clientId,
    redirect_uri: configuracao.redirectUri,
    scope: 'read:user',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  }).toString();
  res.redirect(302, autorizacao.toString());
}));

app.get('/v1/auth/github/retorno', rota(async (req, res) => {
  limparCookie(res, COOKIE_OAUTH, COOKIE_OAUTH_PATH);
  if (typeof req.query.state !== 'string') {
    return responderErro(res, 400, 'Resposta OAuth inválida: state em falta.');
  }

  const segredo = segredoSessao();
  if (!segredo) return responderErro(res, 503, 'SESSAO_SEGREDO tem de ter pelo menos 32 caracteres.');
  const transacaoRaw = lerCookie(req, COOKIE_OAUTH);
  let transacao;
  try {
    transacao = jwt.verify(transacaoRaw || '', segredo, { issuer: 'reporta' });
  } catch (erro) {
    return responderErro(res, 400, 'A sessão de autenticação expirou ou é inválida.');
  }
  if (!transacao || typeof transacao !== 'object' ||
      transacao.state !== req.query.state || typeof transacao.verifier !== 'string') {
    return responderErro(res, 400, 'O parâmetro state OAuth não corresponde.');
  }

  if (typeof req.query.error === 'string') return res.redirect(302, '/?login=cancelled');
  if (typeof req.query.code !== 'string') {
    return responderErro(res, 400, 'Resposta OAuth inválida.');
  }

  const configuracao = configuracaoOAuth();
  if (!configuracao) return responderErro(res, 503, 'A autenticação OAuth não está configurada no servidor.');
  const respostaToken = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Reporta'
    },
    body: new URLSearchParams({
      client_id: configuracao.clientId,
      client_secret: configuracao.clientSecret,
      code: req.query.code,
      redirect_uri: configuracao.redirectUri,
      code_verifier: transacao.verifier
    })
  });
  if (!respostaToken.ok) {
    console.error('O GitHub recusou a troca do código OAuth:', respostaToken.status);
    return responderErro(res, 502, 'Não foi possível concluir a autenticação no GitHub.');
  }
  const dadosToken = await respostaToken.json();
  if (!dadosToken || typeof dadosToken.access_token !== 'string') {
    console.error('A resposta de token do GitHub não contém access_token.');
    return responderErro(res, 502, 'O GitHub devolveu uma resposta de autenticação inválida.');
  }

  const respostaIdentidade = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${dadosToken.access_token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Reporta'
    }
  });
  if (!respostaIdentidade.ok) {
    console.error('O GitHub recusou a leitura da identidade:', respostaIdentidade.status);
    return responderErro(res, 502, 'Não foi possível obter a identidade da conta GitHub.');
  }
  const utilizador = await respostaIdentidade.json();
  if (!utilizador || !Number.isSafeInteger(utilizador.id) || typeof utilizador.login !== 'string') {
    console.error('A resposta de identidade do GitHub é inválida.');
    return responderErro(res, 502, 'O GitHub devolveu uma identidade inválida.');
  }

  const nome = typeof utilizador.name === 'string' && utilizador.name.trim()
    ? utilizador.name
    : utilizador.login;
  const sessao = jwt.sign({
    fornecedor: 'github',
    nome
  }, segredo, {
    issuer: 'reporta',
    subject: `github:${utilizador.id}`,
    expiresIn: '8h'
  });
  res.cookie(COOKIE_SESSAO, sessao, opcoesCookie(8 * 60 * 60 * 1000));
  res.redirect(302, '/');
}));

app.get('/v1/sessao', (req, res) => {
  const sessao = lerSessao(req, res);
  if (sessao.erro) return;
  if (!sessao.autenticado) return res.json({ autenticado: false });
  return res.json({
    autenticado: true,
    fornecedor: sessao.fornecedor,
    id: sessao.id,
    nome: sessao.nome
  });
});

app.delete('/v1/sessao', (req, res) => {
  limparCookie(res, COOKIE_SESSAO);
  return res.status(204).end();
});

// Filas de promessas: as tarefas com o mesmo nome correm uma de cada vez.
const filas = new Map();

function emFila(nome, tarefa) {
  const anterior = filas.get(nome) || Promise.resolve();
  const atual = anterior.then(tarefa);
  const cauda = atual.catch(() => {}).then(() => {
    if (filas.get(nome) === cauda) filas.delete(nome);
  });
  filas.set(nome, cauda);
  return atual;
}

async function proximaVersao() {
  const contador = await Contador.findOneAndUpdate(
    { _id: 'versao' },
    { $inc: { valor: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return contador.valor;
}

// Obter a versão e gravá-la passa por uma única fila. Assim, o pull nunca devolve
// um cursor à frente de uma escrita que ainda não terminou.
function comVersao(escrita) {
  return emFila('versao', async () => escrita(await proximaVersao()));
}

function responderErro(res, status, mensagem) {
  return res.status(status).json({ erro: mensagem });
}

function cidadaoValido(req, res) {
  if (lerCookie(req, COOKIE_SESSAO) !== null) {
    const sessao = lerSessao(req, res);
    if (sessao.erro) return null;
    if (sessao.autenticado) return `${sessao.fornecedor}:${sessao.id}`;
    responderErro(res, 401, 'A sessão do cidadão é inválida ou expirou.');
    return null;
  }

  const cidadao = req.get('X-Cidadao');
  if (cidadao && UUID_RE.test(cidadao)) return cidadao;
  responderErro(res, 401, 'Identificacao do cidadao em falta ou invalida.');
  return null;
}

function chaveValida(req, res) {
  const chave = req.get('Idempotency-Key');
  if (!chave || !UUID_RE.test(chave)) {
    responderErro(res, 400, 'Idempotency-Key mal formada.');
    return null;
  }
  return chave;
}

function ocorrenciaPublica(ocorrencia) {
  return {
    id: ocorrencia._id,
    categoria: ocorrencia.categoria,
    descricao: ocorrencia.descricao,
    localizacao: {
      lat: ocorrencia.localizacao.lat,
      lng: ocorrencia.localizacao.lng,
      precisao: ocorrencia.localizacao.precisao
    },
    temFotografia: Boolean(ocorrencia.temFotografia),
    estado: ocorrencia.estado,
    comunicacoes: ocorrencia.comunicacoes,
    criadaEm: ocorrencia.criadaEm.toISOString(),
    atualizadaEm: ocorrencia.atualizadaEm.toISOString(),
    versao: ocorrencia.versao
  };
}

function canonico(valor) {
  if (valor === null || valor === undefined) return '';
  const normalizar = (item) => {
    if (Array.isArray(item)) return item.map(normalizar);
    if (item && typeof item === 'object') {
      return Object.keys(item).sort().reduce((resultado, chave) => {
        resultado[chave] = normalizar(item[chave]);
        return resultado;
      }, {});
    }
    return item;
  };
  return JSON.stringify(normalizar(valor));
}

// Resumo do pedido, para não guardar a fotografia junto de cada chave.
function resumo(valor) {
  return crypto.createHash('sha256').update(canonico(valor)).digest('hex');
}

// Função pura: decide apenas com as candidatas que recebe.
function procurarSemelhantes(categoria, localizacao, excluir = [], candidatas = []) {
  const dadosCategoria = categoriasPorId.get(categoria);
  if (!dadosCategoria) return [];
  const excluidos = new Set(Array.isArray(excluir) ? excluir : []);
  return candidatas
    .filter((ocorrencia) =>
      ocorrencia.categoria === categoria &&
      ocorrencia.estado !== 'resolvida' &&
      !excluidos.has(ocorrencia._id))
    .map((ocorrencia) => ({
      ocorrencia,
      distancia: distanciaEmMetros(localizacao, ocorrencia.localizacao)
    }))
    .filter((candidata) => candidata.distancia <= dadosCategoria.raio)
    .sort((a, b) => a.distancia - b.distancia || String(a.ocorrencia._id).localeCompare(String(b.ocorrencia._id)));
}

function lerCandidatas(categoria) {
  return Ocorrencia.find({ categoria, estado: { $ne: 'resolvida' } }).lean();
}

function validarLocalizacao(localizacao) {
  return Boolean(localizacao && typeof localizacao === 'object') &&
    typeof localizacao.lat === 'number' && Number.isFinite(localizacao.lat) &&
    localizacao.lat >= -90 && localizacao.lat <= 90 &&
    typeof localizacao.lng === 'number' && Number.isFinite(localizacao.lng) &&
    localizacao.lng >= -180 && localizacao.lng <= 180 &&
    typeof localizacao.precisao === 'number' && Number.isFinite(localizacao.precisao) &&
    localizacao.precisao >= 0;
}

function validarFotografia(fotografia) {
  if (fotografia === null || fotografia === undefined) return { valida: true, valor: null };
  if (typeof fotografia !== 'string') return { valida: false };
  if (!fotografia.startsWith(PREFIXO_JPEG)) return { valida: false };
  const dados = fotografia.slice(PREFIXO_JPEG.length);
  if (!dados || !/^[A-Za-z0-9+/]*={0,2}$/.test(dados)) return { valida: false };
  const bytes = Buffer.from(dados, 'base64');
  if (bytes.length > 300 * 1024) return { valida: false };
  return { valida: true, valor: bytes };
}

function procurarIdempotencia(cidadao, chave) {
  // O índice TTL só apaga de minuto a minuto, por isso filtra-se também pela data.
  const limite = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return ChaveIdempotencia.findOne({ cidadao, chave, criadoEm: { $gte: limite } }).lean();
}

function repetir(res, anterior, fingerprint, mensagemConflito) {
  if (anterior.fingerprint !== fingerprint) {
    return responderErro(res, 409, mensagemConflito);
  }
  res.set('Location', anterior.location);
  res.set('Idempotent-Replayed', 'true');
  return res.status(anterior.status).json(anterior.body);
}

// Grava a chave (só depois de a operação ter sucesso) e responde.
async function concluir(res, { cidadao, chave, fingerprint, status, body, location }, mensagemConflito) {
  try {
    await ChaveIdempotencia.create({ cidadao, chave, fingerprint, status, body, location });
  } catch (erro) {
    if (erro.code !== 11000) throw erro;
    let anterior = await procurarIdempotencia(cidadao, chave);
    if (!anterior) {
      // Chave expirada que o TTL ainda não apagou: substitui-se.
      await ChaveIdempotencia.replaceOne(
        { cidadao, chave },
        { cidadao, chave, fingerprint, status, body, location, criadoEm: new Date() },
        { upsert: true }
      );
    } else {
      return repetir(res, anterior, fingerprint, mensagemConflito);
    }
  }
  res.set('Location', location);
  if (fecharSeSimularPerdaResposta(res)) return;
  return res.status(status).json(body);
}

// Reforço numa única operação atómica.
// Devolve { resultado, ocorrencia }, com resultado:
// 'reforcada', 'ja-comunicada', 'resolvida' ou 'inexistente'.
function reforcar(id, cidadao) {
  return comVersao(async (versao) => {
    const { modifiedCount } = await Ocorrencia.updateOne(
      { _id: id, participantes: { $ne: cidadao }, estado: { $ne: 'resolvida' } },
      {
        $inc: { comunicacoes: 1 },
        $addToSet: { participantes: cidadao },
        $set: { versao, atualizadaEm: new Date() }
      }
    );
    const ocorrencia = await Ocorrencia.findById(id).lean();
    if (modifiedCount === 1) return { resultado: 'reforcada', ocorrencia };
    if (!ocorrencia) return { resultado: 'inexistente' };
    if (ocorrencia.estado === 'resolvida') return { resultado: 'resolvida' };
    return { resultado: 'ja-comunicada', ocorrencia };
  });
}

async function criarOcorrencia(corpo, cidadao, fotografia) {
  const id = crypto.randomUUID();
  if (fotografia) await Fotografia.create({ _id: id, dados: fotografia });
  return comVersao(async (versao) => {
    const agora = new Date();
    let ocorrencia;
    try {
      ocorrencia = await Ocorrencia.create({
        _id: id,
        categoria: corpo.categoria,
        descricao: corpo.descricao,
        localizacao: {
          lat: corpo.localizacao.lat,
          lng: corpo.localizacao.lng,
          precisao: corpo.localizacao.precisao
        },
        temFotografia: Boolean(fotografia),
        estado: 'aberta',
        comunicacoes: 1,
        criadaEm: agora,
        atualizadaEm: agora,
        versao,
        participantes: [cidadao]
      });
    } catch (erro) {
      // Não deixar fotografia órfã se a ocorrência não chegar a ser criada.
      if (fotografia) await Fotografia.deleteOne({ _id: id });
      throw erro;
    }
    return ocorrencia.toObject();
  });
}

// Secção procurar -> decidir -> escrever. Só é chamada dentro da fila da categoria.
async function comunicar(corpo, cidadao, fotografia) {
  for (;;) {
    const candidatas = await lerCandidatas(corpo.categoria);
    const candidata = procurarSemelhantes(
      corpo.categoria, corpo.localizacao, corpo.recusadas || [], candidatas)[0];

    if (!candidata) {
      const ocorrencia = await criarOcorrencia(corpo, cidadao, fotografia);
      return { status: 201, resultado: 'criada', ocorrencia };
    }

    const reforco = await reforcar(candidata.ocorrencia._id, cidadao);
    if (reforco.ocorrencia) return { status: 200, ...reforco };
    // A candidata foi resolvida entretanto: volta a procurar.
  }
}

function simular503(req, res) {
  if (simulacoes503Restantes > 0) {
    simulacoes503Restantes -= 1;
    res.set('Retry-After', '2');
    responderErro(res, 503, 'Servidor temporariamente indisponivel.');
    return true;
  }
  return false;
}

function fecharSeSimularPerdaResposta(res) {
  if (process.env.SIMULAR_PERDA_RESPOSTA === '1' && !perdaRespostaSimuladaUsada) {
    perdaRespostaSimuladaUsada = true;
    res.destroy();
    return true;
  }
  return false;
}

app.get('/v1/categorias', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json(categorias);
});

app.get('/v1/ocorrencias/semelhantes', rota(async (req, res) => {
  const categoria = req.query.categoria;
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!categoriasPorId.has(categoria) ||
      typeof req.query.lat !== 'string' || typeof req.query.lng !== 'string' ||
      req.query.lat.trim() === '' || req.query.lng.trim() === '' ||
      !Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return responderErro(res, 400, 'Parametros de consulta invalidos ou em falta.');
  }
  const todas = await lerCandidatas(categoria);
  const candidatas = procurarSemelhantes(categoria, { lat, lng }, [], todas)
    .slice(0, 5)
    .map((item) => ({
      ocorrencia: ocorrenciaPublica(item.ocorrencia),
      distancia: Number(item.distancia.toFixed(2))
    }));
  res.set('Cache-Control', 'no-store');
  res.json({ candidatas });
}));

app.get('/v1/ocorrencias/alteracoes', rota(async (req, res) => {
  const cidadao = cidadaoValido(req, res);
  if (!cidadao) return;
  if (typeof req.query.desde !== 'string' || !/^\d+$/.test(req.query.desde)) {
    return responderErro(res, 400, 'Parametro desde invalido.');
  }
  const desde = Number(req.query.desde);
  if (!Number.isSafeInteger(desde) || desde < 0) {
    return responderErro(res, 400, 'Parametro desde invalido.');
  }
  const resposta = await emFila('versao', async () => {
    const contador = await Contador.findById('versao').lean();
    const alteradas = await Ocorrencia
      .find({ participantes: cidadao, versao: { $gt: desde } })
      .sort({ versao: 1, _id: 1 })
      .lean();
    return { alteracoes: alteradas.map(ocorrenciaPublica), cursor: contador?.valor ?? 0 };
  });
  res.set('Cache-Control', 'no-store');
  res.json(resposta);
}));

app.get('/v1/ocorrencias', rota(async (req, res) => {
  if (typeof req.query.bbox !== 'string') {
    return responderErro(res, 400, 'Parametro bbox invalido.');
  }
  const partes = req.query.bbox.split(',').map((parte) => Number(parte));
  if (partes.length !== 4 || partes.some((valor) => !Number.isFinite(valor))) {
    return responderErro(res, 400, 'Parametro bbox invalido.');
  }
  const [minLng, minLat, maxLng, maxLat] = partes;
  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90 ||
      minLng > maxLng || minLat > maxLat) {
    return responderErro(res, 400, 'Parametro bbox invalido.');
  }
  const ocorrencias = await Ocorrencia
    .find({
      estado: { $ne: 'resolvida' },
      'localizacao.lng': { $gte: minLng, $lte: maxLng },
      'localizacao.lat': { $gte: minLat, $lte: maxLat }
    })
    .sort({ criadaEm: 1 })
    .lean();
  res.set('Cache-Control', 'no-store');
  res.json(ocorrencias.map(ocorrenciaPublica));
}));

app.post('/v1/ocorrencias', rota(async (req, res) => {
  const cidadao = cidadaoValido(req, res);
  if (!cidadao) return;
  const chave = chaveValida(req, res);
  if (!chave) return;
  if (simular503(req, res)) return;

  const corpo = req.body;
  if (!corpo || typeof corpo !== 'object' ||
      !categoriasPorId.has(corpo.categoria) ||
      typeof corpo.descricao !== 'string' ||
      corpo.descricao.length < 10 || corpo.descricao.length > 500 ||
      !validarLocalizacao(corpo.localizacao)) {
    return responderErro(res, 400, 'Dados invalidos.');
  }
  if (corpo.recusadas !== undefined &&
      (!Array.isArray(corpo.recusadas) ||
       corpo.recusadas.some((id) => typeof id !== 'string' || !UUID_RE.test(id)))) {
    return responderErro(res, 400, 'Dados invalidos.');
  }
  const fotografia = validarFotografia(corpo.fotografia);
  if (!fotografia.valida) {
    return responderErro(res, 400, 'Dados invalidos ou fotografia acima de 300 KB.');
  }

  const fingerprint = resumo({ cidadao, corpo });
  const conflito = 'Idempotency-Key reutilizada com um corpo de pedido diferente.';

  // Primeiro uma fila por chave (repetições simultâneas), depois uma por categoria.
  await emFila(`chave:${cidadao}:${chave}`, () => emFila(`categoria:${corpo.categoria}`, async () => {
    const anterior = await procurarIdempotencia(cidadao, chave);
    if (anterior) return repetir(res, anterior, fingerprint, conflito);

    const { status, resultado, ocorrencia } = await comunicar(corpo, cidadao, fotografia.valor);
    return concluir(res, {
      cidadao,
      chave,
      fingerprint,
      status,
      body: { resultado, ocorrencia: ocorrenciaPublica(ocorrencia) },
      location: `/v1/ocorrencias/${ocorrencia._id}`
    }, conflito);
  }));
}));

app.post('/v1/ocorrencias/:id/reforcos', rota(async (req, res) => {
  const cidadao = cidadaoValido(req, res);
  if (!cidadao) return;
  const chave = chaveValida(req, res);
  if (!chave) return;
  if (simular503(req, res)) return;

  if (req.body !== undefined && (req.body === null || typeof req.body !== 'object')) {
    return responderErro(res, 400, 'Pedido ou cabecalhos invalidos.');
  }
  if (req.body?.comentario !== undefined &&
      (typeof req.body.comentario !== 'string' || req.body.comentario.length > 500)) {
    return responderErro(res, 400, 'Pedido ou cabecalhos invalidos.');
  }

  const fingerprint = resumo({ cidadao, id: req.params.id, corpo: req.body || {} });
  const conflito = 'Idempotency-Key reutilizada com corpo diferente.';

  await emFila(`chave:${cidadao}:${chave}`, async () => {
    const anterior = await procurarIdempotencia(cidadao, chave);
    if (anterior) return repetir(res, anterior, fingerprint, conflito);

    const { resultado, ocorrencia } = await reforcar(req.params.id, cidadao);
    if (resultado === 'inexistente') return responderErro(res, 404, 'Ocorrencia nao encontrada.');
    if (resultado === 'resolvida') {
      return responderErro(res, 410, 'A ocorrencia ja se encontra resolvida.');
    }
    return concluir(res, {
      cidadao,
      chave,
      fingerprint,
      status: resultado === 'reforcada' ? 201 : 200,
      body: { resultado, ocorrencia: ocorrenciaPublica(ocorrencia) },
      location: `/v1/ocorrencias/${ocorrencia._id}`
    }, conflito);
  });
}));

app.get('/v1/ocorrencias/:id/fotografia', rota(async (req, res) => {
  const fotografia = await Fotografia.findById(req.params.id);
  if (!fotografia) {
    return responderErro(res, 404, 'Ocorrencia inexistente ou sem fotografia associada.');
  }
  res.set('Cache-Control', 'no-store');
  res.type('jpeg').send(fotografia.dados);
}));

app.patch('/v1/admin/ocorrencias/:id', rota(async (req, res) => {
  const token = process.env.ADMIN_TOKEN || 'segredo-admin-reporta';
  if (!req.get('X-Admin-Token') || req.get('X-Admin-Token') !== token) {
    return responderErro(res, 403, 'Token de administracao invalido ou em falta.');
  }
  const { id } = req.params;
  let ocorrencia = await Ocorrencia.findById(id).lean();
  if (!ocorrencia) return responderErro(res, 404, 'Ocorrencia nao encontrada.');
  if (!req.body || typeof req.body.estado !== 'string' ||
      !['aberta', 'em-resolucao', 'resolvida'].includes(req.body.estado)) {
    return responderErro(res, 400, 'Estado invalido.');
  }
  const novoEstado = req.body.estado;
  if (ocorrencia.estado !== novoEstado) {
    ocorrencia = await comVersao(async (versao) => {
      await Ocorrencia.updateOne(
        { _id: id, estado: { $ne: novoEstado } },
        { $set: { estado: novoEstado, versao, atualizadaEm: new Date() } }
      );
      return Ocorrencia.findById(id).lean();
    });
  }
  res.set('Cache-Control', 'no-store');
  res.json(ocorrenciaPublica(ocorrencia));
}));

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return responderErro(res, 400, 'Pedido invalido.');
  }
  if (err.status && err.status < 500) return next(err);
  console.error(err);
  if (res.headersSent) return next(err);
  return responderErro(res, 500, 'Erro interno do servidor.');
});

app.use((req, res) => {
  responderErro(res, 404, 'Recurso nao encontrado.');
});

async function arrancar() {
  try {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI nao esta definida no .env');
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
    // Garante que os índices (único e TTL) existem antes de aceitar pedidos.
    await Promise.all([Ocorrencia.init(), Fotografia.init(), ChaveIdempotencia.init(), Contador.init()]);
  } catch (erro) {
    console.error('Nao foi possivel ligar ao MongoDB:', erro.message);
    process.exit(1);
  }
  console.log('Ligado ao MongoDB');

  app.listen(PORT, () => {
    console.log(`Servidor Reporta a correr em http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  arrancar();
}

module.exports = app;
module.exports.procurarSemelhantes = procurarSemelhantes;
