/* Service worker do Reporta — cache da interface e sincronização. */
importScripts('/bd.js', '/sincronizacao.js'); // scripts clássicos (funcionam também no Firefox)

const CACHE = 'interface-v2';
const INTERFACE = [
  '/',
  '/index.html',
  '/estilos.css',
  '/app.js',
  '/autenticacao.js',
  '/formulario.js',
  '/bd.js',
  '/sincronizacao.js',
  '/manifest.webmanifest',
  '/icones/icone-192.png',
  '/icones/icone-512.png',
  '/vendor/leaflet/leaflet.js',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/images/marker-icon.png',
  '/vendor/leaflet/images/marker-icon-2x.png',
  '/vendor/leaflet/images/marker-shadow.png',
  '/vendor/leaflet/images/layers.png',
  '/vendor/leaflet/images/layers-2x.png'
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(INTERFACE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((nome) => nome !== CACHE).map((nome) => caches.delete(nome))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  if (pedido.method !== 'GET') return;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin) return;       // mosaicos do mapa e afins: network-only
  if (url.pathname.startsWith('/v1/')) return;            // a API nunca passa pela Cache API
  evento.respondWith(
    caches.match(pedido, { ignoreSearch: true }).then((guardado) => {
      if (guardado) return guardado;                      // cache-first
      if (pedido.mode === 'navigate') return caches.match('/index.html');
      return fetch(pedido);
    })
  );
});

/* ---------- sincronização ---------- */

let emCurso = null;
let repetirDepois = false;

async function avisarPaginas(resultado) {
  const paginas = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  paginas.forEach((pagina) => pagina.postMessage(resultado));
}

// Nunca há duas sincronizações em simultâneo. Um pedido que chegue a meio faz uma
// segunda passagem no fim (pode ter nascido uma pendente depois de a fila ser lida).
function sincronizar() {
  if (emCurso) {
    repetirDepois = true;
    return emCurso;
  }
  emCurso = (async () => {
    let resultado;
    do {
      repetirDepois = false;
      try {
        resultado = await executarSincronizacao();
      } catch (erro) {
        resultado = { tipo: 'erro', mensagem: String((erro && erro.message) || erro), porEnviar: 0 };
      }
      await avisarPaginas(resultado);
    } while (repetirDepois &&
      resultado.tipo !== 'erro' &&
      resultado.tipo !== 'sessao-expirada');
    return resultado;
  })().finally(() => { emCurso = null; });
  return emCurso;
}

self.addEventListener('sync', (evento) => {
  if (evento.tag !== 'sincronizar-reporta') return;
  // Se falhar, rejeitar a promessa pede ao browser para tentar mais tarde.
  evento.waitUntil(sincronizar().then((resultado) => {
    if (resultado.tipo === 'erro') throw new Error(resultado.mensagem);
  }));
});

self.addEventListener('message', (evento) => {
  if (evento.data && evento.data.tipo === 'sincronizar') evento.waitUntil(sincronizar());
});
