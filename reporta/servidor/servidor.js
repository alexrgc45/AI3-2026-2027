const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { distanciaEmMetros } = require('./geo');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'admin-token-dev';

const DATA_DIR = __dirname;
const DATA_FILE = path.join(DATA_DIR, 'dados-ocorrencias.json');
const MAX_FOTO_BYTES = 300 * 1024;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 1. Categorias e raios (se algum raio for alterado, justificar em registo.md)
const CATEGORIAS = [
  { id: 'buraco', nome: 'Buraco ou abatimento no pavimento', raio: 15 },
  { id: 'iluminacao', nome: 'Iluminacao publica avariada', raio: 20 },
  { id: 'lixo', nome: 'Residuos ou contentores na via', raio: 15 },
  { id: 'sinalizacao', nome: 'Sinalizacao danificada ou em falta', raio: 15 },
  { id: 'espacos-verdes', nome: 'Queda de ramos ou manutencao de espacos verdes', raio: 25 },
];
const categoriasPorId = new Map(CATEGORIAS.map((c) => [c.id, c]));

// Estruturas em memória
const ocorrencias = new Map(); // id (number) -> ocorrencia
const fotografias = new Map(); // id (number) -> Buffer (JPEG)
const participacoesCidadao = new Map(); // cidadaoUuid -> Set<ocorrenciaId>
const idempotenciaStore = new Map(); // `${cidadaoUuid}:${key}` -> entrada

let proximoId = 1;
let versaoGlobal = 0;

// Simulação de falhas
let perdaRespostaConsumida = false;
let falhas503Restantes = Number.parseInt(process.env.SIMULAR_503 || '0', 10) || 0;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(valor) {
  return typeof valor === 'string' && UUID_REGEX.test(valor.trim());
}

function erroJson(res, status, mensagem, extraHeaders = {}) {
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  return res.status(status).json({ erro: mensagem });
}

function hashCorpo(obj) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(obj ?? {}))
    .digest('hex');
}

function limparIdempotenciaExpirada(agora = Date.now()) {
  for (const [chave, entrada] of idempotenciaStore.entries()) {
    if (entrada.expiresAt <= agora) {
      idempotenciaStore.delete(chave);
    }
  }
}

function caminhoFoto(id) {
  return path.join(DATA_DIR, `.foto-${id}.jpg`);
}

function persistirEmDisco() {
  const snapshot = {
    proximoId,
    versaoGlobal,
    ocorrencias: Array.from(ocorrencias.values()),
    participacoes: Array.from(participacoesCidadao.entries()).map(([cid, ids]) => [
      cid,
      Array.from(ids),
    ]),
  };
  fs.writeFileSync(DATA_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
}

function carregarDoDisco() {
  if (!fs.existsSync(DATA_FILE)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    proximoId = Number(raw.proximoId) || 1;
    versaoGlobal = Number(raw.versaoGlobal) || 0;

    if (Array.isArray(raw.ocorrencias)) {
      for (const oc of raw.ocorrencias) {
        const idNum = Number(oc.id);
        ocorrencias.set(idNum, oc);
        const fotoFile = caminhoFoto(idNum);
        if (oc.temFotografia && fs.existsSync(fotoFile)) {
          fotografias.set(idNum, fs.readFileSync(fotoFile));
        }
      }
    }

    if (Array.isArray(raw.participacoes)) {
      for (const [cid, ids] of raw.participacoes) {
        participacoesCidadao.set(cid, new Set((ids || []).map(Number)));
      }
    }
  } catch (err) {
    console.error('Erro ao carregar dados do ficheiro JSON:', err.message);
  }
}

function guardarFotografia(id, dataUrl) {
  if (dataUrl === undefined || dataUrl === null || dataUrl === '') {
    return { ok: true, buffer: null };
  }
  if (typeof dataUrl !== 'string') {
    return { ok: false, erro: 'Fotografia invalida.' };
  }
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) {
    return { ok: false, erro: 'A fotografia deve ser um data URL JPEG valido.' };
  }
  const base64Clean = match[1].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Clean, 'base64');
  if (!buffer.length || buffer.length > MAX_FOTO_BYTES) {
    return { ok: false, erro: 'A fotografia excede o limite de 300 KB.' };
  }
  fotografias.set(id, buffer);
  fs.writeFileSync(caminhoFoto(id), buffer);
  return { ok: true, buffer };
}

function registarParticipacao(cidadaoId, ocorrenciaId) {
  let setIds = participacoesCidadao.get(cidadaoId);
  if (!setIds) {
    setIds = new Set();
    participacoesCidadao.set(cidadaoId, setIds);
  }
  setIds.add(Number(ocorrenciaId));
}

function cidadaoJaParticipou(cidadaoId, ocorrenciaId) {
  const setIds = participacoesCidadao.get(cidadaoId);
  return Boolean(setIds && setIds.has(Number(ocorrenciaId)));
}

// 2. Função pura de procura de semelhantes
function procurarSemelhantes(categoria, localizacao, excluir = []) {
  const catObj = categoriasPorId.get(categoria);
  if (!catObj || !localizacao) return [];

  const excluirSet = new Set(Array.isArray(excluir) ? excluir.map(Number) : []);
  const candidatas = [];

  for (const oc of ocorrencias.values()) {
    if (oc.categoria !== categoria) continue;
    if (oc.estado === 'resolvida') continue;
    if (excluirSet.has(Number(oc.id))) continue;

    const distancia = distanciaEmMetros(
      { lat: localizacao.lat, lng: localizacao.lng },
      { lat: oc.localizacao.lat, lng: oc.localizacao.lng }
    );

    if (distancia <= catObj.raio) {
      candidatas.push({ ocorrencia: oc, distancia });
    }
  }

  candidatas.sort((a, b) => a.distancia - b.distancia);
  return candidatas;
}

// Simulação de 503
app.use((req, res, next) => {
  if (falhas503Restantes > 0) {
    falhas503Restantes -= 1;
    return erroJson(res, 503, 'Servico temporariamente indisponivel.', {
      'Retry-After': '2',
      'Cache-Control': 'no-store',
    });
  }
  return next();
});

function exigirCidadao(req, res, next) {
  const cidadao = req.header('X-Cidadao');
  if (!isUuid(cidadao)) {
    return erroJson(res, 401, 'Cabecalho X-Cidadao em falta ou invalido.');
  }
  req.cidadaoId = cidadao.trim();
  return next();
}

function validarLocalizacao(loc) {
  if (!loc || typeof loc !== 'object') return false;
  return (
    typeof loc.lat === 'number' &&
    Number.isFinite(loc.lat) &&
    loc.lat >= -90 &&
    loc.lat <= 90 &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lng) &&
    loc.lng >= -180 &&
    loc.lng <= 180 &&
    typeof loc.precisao === 'number' &&
    Number.isFinite(loc.precisao) &&
    loc.precisao >= 0
  );
}

function validarNovaOcorrencia(body) {
  if (!body || typeof body !== 'object') return 'Corpo do pedido invalido.';
  if (!categoriasPorId.has(body.categoria)) return 'Categoria invalida.';
  if (
    typeof body.descricao !== 'string' ||
    body.descricao.trim().length < 10 ||
    body.descricao.length > 500
  ) {
    return 'Descricao deve ter entre 10 e 500 caracteres.';
  }
  if (!validarLocalizacao(body.localizacao)) {
    return 'Localizacao invalida.';
  }
  if (body.recusadas !== undefined) {
    if (
      !Array.isArray(body.recusadas) ||
      !body.recusadas.every((n) => Number.isInteger(n))
    ) {
      return 'Campo recusadas deve ser uma lista de inteiros.';
    }
  }
  return null;
}

function verificarIdempotencia(req, res, next) {
  limparIdempotenciaExpirada();
  const key = req.header('Idempotency-Key');
  if (!isUuid(key)) {
    return erroJson(res, 400, 'Cabecalho Idempotency-Key invalido.');
  }
  req.idempotencyKey = key.trim();

  const storeKey = `${req.cidadaoId}:${req.idempotencyKey}`;
  const existente = idempotenciaStore.get(storeKey);
  if (existente) {
    if (existente.bodyHash !== hashCorpo(req.body)) {
      return erroJson(
        res,
        409,
        'Idempotency-Key reutilizada com um corpo diferente.'
      );
    }
    for (const [k, v] of Object.entries(existente.headers || {})) {
      res.setHeader(k, v);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Idempotent-Replayed', 'true');
    return res.status(existente.status).json(existente.body);
  }

  return next();
}

function responderComIdempotencia(req, res, status, payload, extraHeaders = {}) {
  const headers = { 'Cache-Control': 'no-store', ...extraHeaders };
  const storeKey = `${req.cidadaoId}:${req.idempotencyKey}`;

  idempotenciaStore.set(storeKey, {
    bodyHash: hashCorpo(req.body),
    status,
    headers,
    body: payload,
    expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
  });

  if (
    process.env.SIMULAR_PERDA_RESPOSTA === '1' &&
    !perdaRespostaConsumida &&
    status >= 200 &&
    status < 300
  ) {
    perdaRespostaConsumida = true;
    req.socket.destroy();
    return;
  }

  for (const [k, v] of Object.entries(headers)) {
    res.setHeader(k, v);
  }
  return res.status(status).json(payload);
}

// --- ROTAS /v1 ---

// 1. GET /v1/categorias
app.get('/v1/categorias', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.status(200).json(CATEGORIAS);
});

// 2. GET /v1/ocorrencias/semelhantes
app.get('/v1/ocorrencias/semelhantes', (req, res) => {
  const { categoria, lat, lng } = req.query;
  const latNum = Number(lat);
  const lngNum = Number(lng);

  if (
    typeof categoria !== 'string' ||
    !categoriasPorId.has(categoria) ||
    !Number.isFinite(latNum) ||
    !Number.isFinite(lngNum)
  ) {
    return erroJson(res, 400, 'Parametros categoria, lat e lng sao obrigatorios.');
  }

  const candidatas = procurarSemelhantes(categoria, { lat: latNum, lng: lngNum }, []).slice(
    0,
    5
  );
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ candidatas });
});

// 3. GET /v1/ocorrencias?bbox=
app.get('/v1/ocorrencias', (req, res) => {
  const { bbox } = req.query;
  if (typeof bbox !== 'string') {
    return erroJson(res, 400, 'Parametro bbox em falta.');
  }
  const partes = bbox.split(',').map(Number);
  if (partes.length !== 4 || partes.some((n) => !Number.isFinite(n))) {
    return erroJson(res, 400, 'Parametro bbox invalido.');
  }

  const [minLng, minLat, maxLng, maxLat] = partes;
  if (minLng > maxLng || minLat > maxLat) {
    return erroJson(res, 400, 'Intervalo bbox invalido.');
  }

  const lista = [];
  for (const oc of ocorrencias.values()) {
    if (oc.estado === 'resolvida') continue;
    const { lat, lng } = oc.localizacao;
    if (lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat) {
      lista.push(oc);
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(lista);
});

// 4. POST /v1/ocorrencias (sem await entre procura e escrita)
app.post('/v1/ocorrencias', exigirCidadao, verificarIdempotencia, (req, res) => {
  const erroValidacao = validarNovaOcorrencia(req.body);
  if (erroValidacao) {
    return erroJson(res, 400, erroValidacao);
  }

  const { categoria, descricao, localizacao, fotografia, recusadas } = req.body;
  const semelhantes = procurarSemelhantes(categoria, localizacao, recusadas || []);

  if (semelhantes.length > 0) {
    const alvo = semelhantes[0].ocorrencia;

    if (cidadaoJaParticipou(req.cidadaoId, alvo.id)) {
      return responderComIdempotencia(
        req,
        res,
        200,
        { resultado: 'ja-comunicada', ocorrencia: alvo },
        { Location: `/v1/ocorrencias/${alvo.id}` }
      );
    }

    alvo.comunicacoes += 1;
    alvo.versao = ++versaoGlobal;
    alvo.atualizadaEm = new Date().toISOString();
    registarParticipacao(req.cidadaoId, alvo.id);
    persistirEmDisco();

    return responderComIdempotencia(
      req,
      res,
      200,
      { resultado: 'reforcada', ocorrencia: alvo },
      { Location: `/v1/ocorrencias/${alvo.id}` }
    );
  }

  const id = proximoId++;
  const resFoto = guardarFotografia(id, fotografia);
  if (!resFoto.ok) {
    proximoId -= 1;
    return erroJson(res, 400, resFoto.erro);
  }

  const agora = new Date().toISOString();
  const nova = {
    id,
    categoria,
    descricao: descricao.trim(),
    localizacao: {
      lat: localizacao.lat,
      lng: localizacao.lng,
      precisao: localizacao.precisao,
    },
    temFotografia: Boolean(resFoto.buffer),
    estado: 'aberta',
    comunicacoes: 1,
    criadaEm: agora,
    atualizadaEm: agora,
    versao: ++versaoGlobal,
  };

  ocorrencias.set(id, nova);
  registarParticipacao(req.cidadaoId, id);
  persistirEmDisco();

  return responderComIdempotencia(
    req,
    res,
    201,
    { resultado: 'criada', ocorrencia: nova },
    { Location: `/v1/ocorrencias/${id}` }
  );
});

// 5. POST /v1/ocorrencias/:id/reforcos
app.post('/v1/ocorrencias/:id/reforcos', exigirCidadao, verificarIdempotencia, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return erroJson(res, 400, 'ID de ocorrencia invalido.');
  }

  const oc = ocorrencias.get(id);
  if (!oc) {
    return erroJson(res, 404, 'Ocorrencia nao encontrada.');
  }
  if (oc.estado === 'resolvida') {
    return erroJson(res, 410, 'A ocorrencia ja se encontra resolvida.');
  }

  if (cidadaoJaParticipou(req.cidadaoId, id)) {
    return responderComIdempotencia(
      req,
      res,
      200,
      { resultado: 'ja-comunicada', ocorrencia: oc },
      { Location: `/v1/ocorrencias/${id}` }
    );
  }

  oc.comunicacoes += 1;
  oc.versao = ++versaoGlobal;
  oc.atualizadaEm = new Date().toISOString();
  registarParticipacao(req.cidadaoId, id);
  persistirEmDisco();

  return responderComIdempotencia(
    req,
    res,
    201,
    { resultado: 'reforcada', ocorrencia: oc },
    { Location: `/v1/ocorrencias/${id}` }
  );
});

// 6. GET /v1/ocorrencias/:id/fotografia
app.get('/v1/ocorrencias/:id/fotografia', (req, res) => {
  const id = Number(req.params.id);
  const oc = ocorrencias.get(id);
  const buf = fotografias.get(id);

  if (!oc || !oc.temFotografia || !buf) {
    return erroJson(res, 404, 'Fotografia nao encontrada.');
  }

  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.status(200).send(buf);
});

// 7. GET /v1/ocorrencias/alteracoes?desde=
app.get('/v1/ocorrencias/alteracoes', exigirCidadao, (req, res) => {
  const desde = Number(req.query.desde);
  if (!Number.isInteger(desde) || desde < 0) {
    return erroJson(res, 400, 'Parametro desde invalido.');
  }

  const idsDoCidadao = participacoesCidadao.get(req.cidadaoId) || new Set();
  const alteracoes = [];

  for (const id of idsDoCidadao) {
    const oc = ocorrencias.get(id);
    if (oc && oc.versao > desde) {
      alteracoes.push(oc);
    }
  }

  alteracoes.sort((a, b) => a.versao - b.versao);
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    alteracoes,
    cursor: versaoGlobal,
  });
});

// 8. PATCH /v1/admin/ocorrencias/:id
app.patch('/v1/admin/ocorrencias/:id', (req, res) => {
  const token = req.header('X-Admin-Token');
  if (!token || token !== ADMIN_TOKEN) {
    return erroJson(res, 403, 'Token de administracao invalido ou em falta.');
  }

  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return erroJson(res, 400, 'ID de ocorrencia invalido.');
  }

  const { estado } = req.body || {};
  if (!['aberta', 'em-resolucao', 'resolvida'].includes(estado)) {
    return erroJson(res, 400, 'Estado invalido.');
  }

  const oc = ocorrencias.get(id);
  if (!oc) {
    return erroJson(res, 404, 'Ocorrencia nao encontrada.');
  }

  oc.estado = estado;
  oc.versao = ++versaoGlobal;
  oc.atualizadaEm = new Date().toISOString();
  persistirEmDisco();

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(oc);
});

// 404 para rotas não existentes
app.use((req, res) => {
  return erroJson(res, 404, 'Recurso nao encontrado.');
});

carregarDoDisco();

app.listen(PORT, () => {
  console.log(`Servidor Reporta a correr em http://localhost:${PORT}`);
});

module.exports = { app, procurarSemelhantes };