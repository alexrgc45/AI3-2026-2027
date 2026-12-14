/*
 * app.js — registo do service worker, pedido de sincronização (pedirSync) e a vista
 * «As minhas comunicações». O formulário está em formulario.js.
 *
 * A página NUNCA envia ela própria os POST: grava em IndexedDB e pede ao service worker
 * que sincronize.
 */
(function () {
  'use strict';

  const INTERVALO_PULL = 15000; // ms entre pedidos de sincronização, com a página visível e online
  const temBackgroundSync = 'serviceWorker' in navigator && 'SyncManager' in window;

  const $ = (id) => document.getElementById(id);

  // Categorias conhecidas ({ nome, raio } por id), preenchidas por formulario.js.
  const categorias = new Map();

  let falhas = 0;
  let temporizador = null;
  let cidadaoAtual = null;

  function texto(etiqueta, classe, conteudo) {
    const elemento = document.createElement(etiqueta);
    if (classe) elemento.className = classe;
    elemento.textContent = conteudo;
    return elemento;
  }

  const curto = (id) => String(id).slice(0, 8).toUpperCase();
  const nomeCategoria = (id) => (categorias.get(id) || {}).nome || id;

  /* ---------- backoff ---------- */

  /**
   * Tempo de espera, em ms, depois de `numeroDeFalhas` falhas seguidas (>= 1):
   * 1 s, 2 s, 4 s, 8 s… com um máximo de 60 s e uma variação aleatória de ±25 %.
   * (Se o Anexo do enunciado trouxer outra definição, substitua esta função.)
   */
  function tempoDeEspera(numeroDeFalhas) {
    const base = Math.min(60000, 1000 * 2 ** Math.max(0, numeroDeFalhas - 1));
    return Math.round(base * (0.75 + Math.random() * 0.5));
  }

  /* ---------- sincronização ---------- */

  async function pedirSync() {
    if (!('serviceWorker' in navigator)) return;
    const registo = await navigator.serviceWorker.ready;
    if ('sync' in registo) {
      try {
        await registo.sync.register('sincronizar-reporta');
        return;
      } catch (_) { /* cai para o plano B */ }
    }
    // Plano B: pedir ao service worker por mensagem.
    if (registo.active) registo.active.postMessage({ tipo: 'sincronizar' });
  }

  // Os gatilhos (arranque, visível, temporizador) não furam uma espera de backoff em curso.
  function pedirSyncSePossivel() {
    if (temporizador !== null) return;
    pedirSync().catch(() => {});
  }

  function aoReceberMensagem(evento) {
    const r = evento.data;
    if (r && r.tipo === 'sessao-expirada') {
      falhas = 0;
      clearTimeout(temporizador);
      temporizador = null;
      $('estado-sincronizacao').textContent =
        'Sessão expirada. Entre de novo para sincronizar as comunicações da conta.';
      BD.obterIdentidade()
        .then((id) => {
          cidadaoAtual = id;
          return atualizarVista();
        })
        .catch((erro) => {
          $('estado-alteracoes').textContent = `Não foi possível atualizar a identidade: ${erro.message}`;
        });
      window.dispatchEvent(new Event('reporta-sessao-expirada'));
      return;
    }
    if (!r || (r.tipo !== 'sincronizado' && r.tipo !== 'erro')) return;
    const linha = $('estado-sincronizacao');
    if (r.tipo === 'sincronizado') {
      falhas = 0;
      clearTimeout(temporizador);
      temporizador = null;
      linha.textContent = `Sincronizado: ${r.criadas} criada(s), ${r.reforcadas} reforçada(s), ` +
        `${r.recusadas} recusada(s), ${r.recebidas} recebida(s). Por enviar: ${r.porEnviar}.`;
    } else {
      let mensagem = `Falha na sincronização: ${r.mensagem} Por enviar: ${r.porEnviar}.`;
      if (!temBackgroundSync) {
        // Plano B: a página repete com backoff exponencial.
        falhas += 1;
        const espera = tempoDeEspera(falhas);
        clearTimeout(temporizador);
        temporizador = setTimeout(() => { temporizador = null; pedirSync().catch(() => {}); }, espera);
        mensagem += ` Nova tentativa em ${(espera / 1000).toFixed(1)} s.`;
      }
      linha.textContent = mensagem;
    }
    atualizarVista();
  }

  /* ---------- «As minhas comunicações» ---------- */

  const ESTADOS = {
    aberta: '○ aberta',
    'em-resolucao': '◐ em resolução',
    resolvida: '● resolvida'
  };

  function linhaEstadoAtual(ocorrencia) {
    return ocorrencia ? texto('p', '', `Estado atual: ${ESTADOS[ocorrencia.estado] || ocorrencia.estado}`) : null;
  }

  function botao(rotulo, classe, aoClicar) {
    const b = texto('button', classe, rotulo);
    b.type = 'button';
    b.addEventListener('click', aoClicar);
    return b;
  }

  function cartaoPendente(p) {
    const original = p.original || p;
    const titulo = p.tipo === 'reforco'
      ? `Reforço da n.º ${curto(p.ocorrenciaId)}`
      : 'Nova ocorrência';
    const corpo = [
      texto('p', '', `${titulo} — ${nomeCategoria(original.categoria)}`),
      texto('p', '', original.descricao)
    ];
    if (p.comentario) corpo.push(texto('p', '', `Comentário: ${p.comentario}`));

    const cartao = document.createElement('article');
    if (!p.erro) {
      cartao.className = 'comunicacao por-enviar';
      cartao.append(texto('p', 'estado-comunicacao', `⏳ Por enviar (${p.tentativas || 0} tentativas)`), ...corpo);
      return cartao;
    }
    cartao.className = 'comunicacao com-erro';
    cartao.append(texto('p', 'estado-comunicacao', `⚠ Erro: ${p.erro}`), ...corpo);
    if (/^410/.test(p.erro)) {
      cartao.append(texto('p', '', 'A ocorrência já foi resolvida. Pode comunicar o problema como novo.'));
    }
    const acoes = document.createElement('div');
    acoes.className = 'acoes-comunicacao';
    if (p.tipo === 'reforco') {
      acoes.append(botao('Comunicar como nova', 'botao-secundario', async () => {
        await BD.substituirPorNova(p.idLocal);
        await atualizarVista();
        pedirSync().catch(() => {});
      }));
    }
    acoes.append(botao('Descartar', 'botao-secundario', async () => {
      await BD.descartarPendente(p.idLocal);
      await atualizarVista();
    }));
    cartao.append(acoes);
    return cartao;
  }

  function cartaoMinha(m, ocorrencia) {
    const n = curto(m.ocorrenciaId);
    let estado;
    if (m.resultado === 'criada') estado = `✔ Criada — n.º ${n}`;
    else if (m.resultado === 'reforcada') {
      estado = `✔ Juntada à n.º ${n} (${ocorrencia ? ocorrencia.comunicacoes : '?'} comunicações)`;
    } else estado = 'ℹ Já tinha comunicado';
    const cartao = document.createElement('article');
    cartao.className = 'comunicacao confirmada';
    cartao.append(
      texto('p', 'estado-comunicacao', estado),
      texto('p', '', `${nomeCategoria(m.categoria)} — ${m.descricao}`)
    );
    if (m.resultado === 'ja-comunicada') cartao.append(texto('p', '', `Ocorrência n.º ${n}`));
    const atual = linhaEstadoAtual(ocorrencia);
    if (atual) cartao.append(atual);
    return cartao;
  }

  let aAtualizar = false;
  let atualizarOutraVez = false;

  async function atualizarVista() {
    if (!cidadaoAtual) return;
    if (aAtualizar) { atualizarOutraVez = true; return; }
    aAtualizar = true;
    try {
      do {
        atualizarOutraVez = false;
        const vista = await BD.lerVista(cidadaoAtual);
        const ocorrencias = new Map(vista.ocorrencias.map((o) => [o.id, o]));
        const itens = [
          ...vista.pendentes.map((p) => ({ idLocal: p.idLocal, no: () => cartaoPendente(p) })),
          ...vista.minhas.map((m) => ({ idLocal: m.idLocal, no: () => cartaoMinha(m, ocorrencias.get(m.ocorrenciaId)) }))
        ].sort((a, b) => b.idLocal - a.idLocal);
        $('lista-alteracoes').replaceChildren(...itens.map((i) => i.no()));
        const porEnviar = vista.pendentes.filter((p) => !p.erro).length;
        const comErro = vista.pendentes.length - porEnviar;
        $('estado-alteracoes').textContent = itens.length === 0
          ? 'Ainda não comunicou nada neste dispositivo.'
          : `${itens.length} comunicação(ões): ${porEnviar} por enviar, ${comErro} com erro.`;
        $('cursor-atual').textContent = `Cursor guardado: ${await BD.lerCursor(cidadaoAtual)}`;
      } while (atualizarOutraVez);
    } finally {
      aAtualizar = false;
    }
  }

  // O que formulario.js (carregado antes deste ficheiro) usa.
  window.Reporta = {
    categorias,
    pedirSync,
    atualizarVista,
    definirCidadao(id) {
      cidadaoAtual = id;
      atualizarVista();
    }
  };

  /* ---------- arranque ---------- */

  document.addEventListener('DOMContentLoaded', async () => {
    await pedirArmazenamentoPersistente();
    const estadoEl = $('estado-sw');

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', aoReceberMensagem);
      try {
        await navigator.serviceWorker.register('/sw.js');
        estadoEl.textContent = 'Service Worker registado e ativo.';
      } catch (erro) {
        estadoEl.textContent = `Erro ao registar Service Worker: ${erro.message}`;
      }
    } else {
      estadoEl.textContent = 'Este browser não suporta Service Worker.';
    }

    try {
      cidadaoAtual = await BD.obterIdentidade();
      await atualizarVista();
    } catch (erro) {
      $('estado-alteracoes').textContent = `Não foi possível abrir a base de dados: ${erro.message}`;
      $('estado-alteracoes').classList.add('erro');
      return;
    }

    $('atualizar-alteracoes').addEventListener('click', () => {
      clearTimeout(temporizador);
      temporizador = null;
      falhas = 0;
      pedirSync().catch(() => {});
    });
    $('reiniciar-cursor').addEventListener('click', async () => {
      await BD.reiniciarCursor(cidadaoAtual);
      await atualizarVista();
      pedirSync().catch(() => {});
    });

    window.addEventListener('online', () => {
      // A rede voltou: é informação nova, por isso cancela a espera do backoff e recomeça.
      clearTimeout(temporizador);
      temporizador = null;
      falhas = 0;
      pedirSync().catch(() => {});
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { atualizarVista(); pedirSyncSePossivel(); }
    });
    // Mantém a vista atualizada (por exemplo, quando um administrador resolve uma ocorrência).
    setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) pedirSyncSePossivel();
    }, INTERVALO_PULL);

    pedirSyncSePossivel(); // arranque
  });
})();


async function pedirArmazenamentoPersistente() {
  if (!navigator.storage || !navigator.storage.persist) {
    console.log('[Storage] API navigator.storage.persist() nao suportada.');
    return null;
  }

  try {
    const concedido = await navigator.storage.persist();
    console.log(`[Storage] navigator.storage.persist() -> ${concedido}`);
    return concedido;
  } catch (erro) {
    console.warn('[Storage] Erro ao pedir persistencia:', erro);
    return false;
  }
}