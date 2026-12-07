const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { distanciaEmMetros } = require('./geo');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = path.join(__dirname, 'dados.json');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const categorias = [
  { id: 'buraco', nome: 'Buraco ou abatimento no pavimento', raio: 15 },
  { id: 'iluminacao', nome: 'Iluminacao publica', raio: 30 },
  { id: 'lixo', nome: 'Lixo ou entulho na via publica', raio: 20 },
  { id: 'semaforo', nome: 'Semaforo avariado', raio: 25 },
  { id: 'sinalizacao', nome: 'Sinalizacao rodoviaria', raio: 20 }
];
const categoriasPorId = new Map(categorias.map((categoria) => [categoria.id, categoria]));

let estado = {
  ocorrencias: new Map(),
  ultimaVersao: 0,
  idempotencias: new Map()
};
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

function carregarEstado() {
  if (!fs.existsSync(DATA_FILE)) return;
  try {
    const dados = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    estado.ocorrencias = new Map(
      (Array.isArray(dados.ocorrencias) ? dados.ocorrencias : [])
        .map((ocorrencia) => [ocorrencia.id, ocorrencia])
    );
    estado.ultimaVersao = Number(dados.ultimaVersao) || 0;
    estado.idempotencias = new Map();
    if (dados.idempotencias && typeof dados.idempotencias === 'object') {
      for (const [cidadao, entradas] of Object.entries(dados.idempotencias)) {
        estado.idempotencias.set(cidadao, new Map(Object.entries(entradas)));
      }
    }
  } catch (erro) {
    console.error('Nao foi possivel carregar dados.json:', erro.message);
  }
}

function guardarEstado() {
  const idempotencias = {};
  for (const [cidadao, entradas] of estado.idempotencias) {
    idempotencias[cidadao] = Object.fromEntries(entradas);
  }
  fs.writeFileSync(DATA_FILE, JSON.stringify({
    ocorrencias: Array.from(estado.ocorrencias.values()),
    ultimaVersao: estado.ultimaVersao,
    idempotencias
  }, null, 2), 'utf8');
}

carregarEstado();

function responderErro(res, status, mensagem) {
  return res.status(status).json({ erro: mensagem });
}

function cidadaoValido(req, res) {
  const cidadao = req.get('X-Cidadao');
  if (!cidadao || !UUID_RE.test(cidadao)) {
    responderErro(res, 401, 'Identificacao do cidadao em falta ou invalida.');
    return null;
  }
  return cidadao;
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
    id: ocorrencia.id,
    categoria: ocorrencia.categoria,
    descricao: ocorrencia.descricao,
    localizacao: {
      lat: ocorrencia.localizacao.lat,
      lng: ocorrencia.localizacao.lng,
      precisao: ocorrencia.localizacao.precisao
    },
    temFotografia: Boolean(ocorrencia.fotografia),
    estado: ocorrencia.estado,
    comunicacoes: ocorrencia.comunicacoes,
    criadaEm: ocorrencia.criadaEm,
    atualizadaEm: ocorrencia.atualizadaEm,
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

function procurarSemelhantes(categoria, localizacao, excluir = []) {
  const dadosCategoria = categoriasPorId.get(categoria);
  if (!dadosCategoria) return [];
  const excluidos = new Set(Array.isArray(excluir) ? excluir : []);
  return Array.from(estado.ocorrencias.values())
    .filter((ocorrencia) =>
      ocorrencia.categoria === categoria &&
      ocorrencia.estado !== 'resolvida' &&
      !excluidos.has(ocorrencia.id))
    .map((ocorrencia) => ({
      ocorrencia,
      distancia: distanciaEmMetros(localizacao, ocorrencia.localizacao)
    }))
    .filter((candidata) => candidata.distancia <= dadosCategoria.raio)
    .sort((a, b) => a.distancia - b.distancia || String(a.ocorrencia.id).localeCompare(String(b.ocorrencia.id)));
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
  const prefixo = 'data:image/jpeg;base64,';
  if (!fotografia.startsWith(prefixo)) return { valida: false };
  const dados = fotografia.slice(prefixo.length);
  if (!dados || !/^[A-Za-z0-9+/]*={0,2}$/.test(dados)) return { valida: false };
  const bytes = Buffer.from(dados, 'base64');
  if (bytes.length > 300 * 1024) return { valida: false };
  return { valida: true, valor: fotografia };
}

function limparIdempotencias() {
  const limite = Date.now() - 24 * 60 * 60 * 1000;
  for (const [cidadao, entradas] of estado.idempotencias) {
    for (const [chave, entrada] of entradas) {
      if (!entrada || Number(entrada.criadoEm) < limite) entradas.delete(chave);
    }
    if (entradas.size === 0) estado.idempotencias.delete(cidadao);
  }
}

function procurarIdempotencia(cidadao, chave) {
  limparIdempotencias();
  return estado.idempotencias.get(cidadao)?.get(chave);
}

function guardarIdempotencia(cidadao, chave, fingerprint, status, body, location) {
  limparIdempotencias();
  if (!estado.idempotencias.has(cidadao)) estado.idempotencias.set(cidadao, new Map());
  estado.idempotencias.get(cidadao).set(chave, {
    criadoEm: Date.now(),
    fingerprint,
    status,
    body,
    location
  });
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

app.get('/v1/ocorrencias/semelhantes', (req, res) => {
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
  const candidatas = procurarSemelhantes(categoria, { lat, lng })
    .slice(0, 5)
    .map((item) => ({
      ocorrencia: ocorrenciaPublica(item.ocorrencia),
      distancia: Number(item.distancia.toFixed(2))
    }));
  res.set('Cache-Control', 'no-store');
  res.json({ candidatas });
});

app.get('/v1/ocorrencias/alteracoes', (req, res) => {
  const cidadao = cidadaoValido(req, res);
  if (!cidadao) return;
  if (typeof req.query.desde !== 'string' || !/^\d+$/.test(req.query.desde)) {
    return responderErro(res, 400, 'Parametro desde invalido.');
  }
  const desde = Number(req.query.desde);
  if (!Number.isSafeInteger(desde) || desde < 0) {
    return responderErro(res, 400, 'Parametro desde invalido.');
  }
  const alteracoes = Array.from(estado.ocorrencias.values())
    .filter((ocorrencia) =>
      ocorrencia.participantes.includes(cidadao) &&
      ocorrencia.versao > desde)
    .sort((a, b) => a.versao - b.versao || String(a.id).localeCompare(String(b.id)))
    .map(ocorrenciaPublica);
  res.set('Cache-Control', 'no-store');
  res.json({ alteracoes, cursor: estado.ultimaVersao });
});

app.get('/v1/ocorrencias', (req, res) => {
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
  const ocorrencias = Array.from(estado.ocorrencias.values())
    .filter((ocorrencia) =>
      ocorrencia.estado !== 'resolvida' &&
      ocorrencia.localizacao.lng >= minLng &&
      ocorrencia.localizacao.lng <= maxLng &&
      ocorrencia.localizacao.lat >= minLat &&
      ocorrencia.localizacao.lat <= maxLat)
    .map(ocorrenciaPublica);
  res.set('Cache-Control', 'no-store');
  res.json(ocorrencias);
});

app.post('/v1/ocorrencias', (req, res) => {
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

  const fingerprint = canonico({ cidadao, corpo });
  const anterior = procurarIdempotencia(cidadao, chave);
  if (anterior) {
    if (anterior.fingerprint !== fingerprint) {
      return responderErro(res, 409, 'Idempotency-Key reutilizada com um corpo de pedido diferente.');
    }
    res.set('Location', anterior.location);
    res.set('Idempotent-Replayed', 'true');
    return res.status(anterior.status).json(anterior.body);
  }

  const recusadas = Array.isArray(corpo.recusadas) ? corpo.recusadas : [];
  const candidata = procurarSemelhantes(corpo.categoria, corpo.localizacao, recusadas)[0];
  let status;
  let resultado;
  let ocorrencia;
  let location;

  if (candidata) {
    ocorrencia = candidata.ocorrencia;
    location = `/v1/ocorrencias/${ocorrencia.id}`;
    if (ocorrencia.participantes.includes(cidadao)) {
      status = 200;
      resultado = 'ja-comunicada';
    } else {
      ocorrencia.participantes.push(cidadao);
      ocorrencia.comunicacoes += 1;
      estado.ultimaVersao += 1;
      ocorrencia.versao = estado.ultimaVersao;
      ocorrencia.atualizadaEm = new Date().toISOString();
      status = 200;
      resultado = 'reforcada';
    }
  } else {
    const agora = new Date().toISOString();
    estado.ultimaVersao += 1;
    ocorrencia = {
      id: crypto.randomUUID(),
      categoria: corpo.categoria,
      descricao: corpo.descricao,
      localizacao: {
        lat: corpo.localizacao.lat,
        lng: corpo.localizacao.lng,
        precisao: corpo.localizacao.precisao
      },
      fotografia: fotografia.valor,
      estado: 'aberta',
      comunicacoes: 1,
      criadaEm: agora,
      atualizadaEm: agora,
      versao: estado.ultimaVersao,
      participantes: [cidadao]
    };
    estado.ocorrencias.set(ocorrencia.id, ocorrencia);
    status = 201;
    resultado = 'criada';
    location = `/v1/ocorrencias/${ocorrencia.id}`;
  }

  const resposta = { resultado, ocorrencia: ocorrenciaPublica(ocorrencia) };
  guardarIdempotencia(cidadao, chave, fingerprint, status, resposta, location);
  guardarEstado();
  res.set('Location', location);
  if (fecharSeSimularPerdaResposta(res)) return;
  res.status(status).json(resposta);
});

app.post('/v1/ocorrencias/:id/reforcos', (req, res) => {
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

  const fingerprint = canonico({ cidadao, id: req.params.id, corpo: req.body || {} });
  const anterior = procurarIdempotencia(cidadao, chave);
  if (anterior) {
    if (anterior.fingerprint !== fingerprint) {
      return responderErro(res, 409, 'Idempotency-Key reutilizada com corpo diferente.');
    }
    res.set('Location', anterior.location);
    res.set('Idempotent-Replayed', 'true');
    return res.status(anterior.status).json(anterior.body);
  }

  const ocorrencia = estado.ocorrencias.get(req.params.id);
  if (!ocorrencia) return responderErro(res, 404, 'Ocorrencia nao encontrada.');
  if (ocorrencia.estado === 'resolvida') {
    return responderErro(res, 410, 'A ocorrencia ja se encontra resolvida.');
  }

  let status;
  let resultado;
  if (ocorrencia.participantes.includes(cidadao)) {
    status = 200;
    resultado = 'ja-comunicada';
  } else {
    ocorrencia.participantes.push(cidadao);
    ocorrencia.comunicacoes += 1;
    estado.ultimaVersao += 1;
    ocorrencia.versao = estado.ultimaVersao;
    ocorrencia.atualizadaEm = new Date().toISOString();
    status = 201;
    resultado = 'reforcada';
  }

  const resposta = { resultado, ocorrencia: ocorrenciaPublica(ocorrencia) };
  const location = `/v1/ocorrencias/${ocorrencia.id}`;
  guardarIdempotencia(cidadao, chave, fingerprint, status, resposta, location);
  guardarEstado();
  res.set('Location', location);
  if (fecharSeSimularPerdaResposta(res)) return;
  res.status(status).json(resposta);
});

app.get('/v1/ocorrencias/:id/fotografia', (req, res) => {
  const ocorrencia = estado.ocorrencias.get(req.params.id);
  if (!ocorrencia?.fotografia) {
    return responderErro(res, 404, 'Ocorrencia inexistente ou sem fotografia associada.');
  }
  const prefixo = 'data:image/jpeg;base64,';
  res.set('Cache-Control', 'no-store');
  res.type('jpeg').send(Buffer.from(ocorrencia.fotografia.slice(prefixo.length), 'base64'));
});

app.patch('/v1/admin/ocorrencias/:id', (req, res) => {
  const token = process.env.ADMIN_TOKEN || 'segredo-admin-reporta';
  if (!req.get('X-Admin-Token') || req.get('X-Admin-Token') !== token) {
    return responderErro(res, 403, 'Token de administracao invalido ou em falta.');
  }
  const ocorrencia = estado.ocorrencias.get(req.params.id);
  if (!ocorrencia) return responderErro(res, 404, 'Ocorrencia nao encontrada.');
  if (!req.body || typeof req.body.estado !== 'string' ||
      !['aberta', 'em-resolucao', 'resolvida'].includes(req.body.estado)) {
    return responderErro(res, 400, 'Estado invalido.');
  }
  if (ocorrencia.estado !== req.body.estado) {
    ocorrencia.estado = req.body.estado;
    estado.ultimaVersao += 1;
    ocorrencia.versao = estado.ultimaVersao;
    ocorrencia.atualizadaEm = new Date().toISOString();
    guardarEstado();
  }
  res.set('Cache-Control', 'no-store');
  res.json(ocorrenciaPublica(ocorrencia));
});

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return responderErro(res, 400, 'Pedido invalido.');
  }
  next(err);
});

app.use((req, res) => {
  responderErro(res, 404, 'Recurso nao encontrado.');
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Servidor Reporta a correr em http://localhost:${PORT}`);
  });
}

module.exports = app;
module.exports.procurarSemelhantes = procurarSemelhantes;
