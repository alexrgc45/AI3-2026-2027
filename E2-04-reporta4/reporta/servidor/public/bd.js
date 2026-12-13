/*
 * bd.js — acesso à base IndexedDB «reporta-bd».
 *
 * Script clássico (sem import/export), carregado pela página com <script> e pelo
 * service worker com importScripts(). Não usa window, document nem localStorage:
 * só indexedDB, crypto e self. Cada função devolve uma Promise que só resolve no
 * evento «complete» da transação (e não no «success» do pedido), ou seja, depois
 * de os dados estarem realmente gravados.
 */
(function (global) {
  'use strict';

  const NOME = 'reporta-bd';
  const VERSAO = 1;

  let abertura = null;

  function abrir() {
    if (!abertura) {
      abertura = new Promise((resolve, reject) => {
        const pedido = indexedDB.open(NOME, VERSAO);
        pedido.onupgradeneeded = () => {
          const bd = pedido.result;
          const ocorrencias = bd.createObjectStore('ocorrencias', { keyPath: 'id' });
          ocorrencias.createIndex('porEstado', 'estado');
          const pendentes = bd.createObjectStore('pendentes', { keyPath: 'idLocal', autoIncrement: true });
          pendentes.createIndex('porCidadao', 'cidadao');
          const minhas = bd.createObjectStore('minhas', { keyPath: 'idLocal' });
          minhas.createIndex('porOcorrencia', 'ocorrenciaId');
          bd.createObjectStore('meta'); // inclui 'cidadao', 'sessao' e 'cursor:<identidade>'
        };
        pedido.onsuccess = () => {
          const bd = pedido.result;
          bd.onversionchange = () => { bd.close(); abertura = null; };
          resolve(bd);
        };
        pedido.onerror = () => { abertura = null; reject(pedido.error); };
        pedido.onblocked = () => { abertura = null; reject(new Error('Abertura da base de dados bloqueada.')); };
      });
    }
    return abertura;
  }

  /**
   * Executa `trabalho(tx, devolver)` numa transação. A Promise resolve no «complete»
   * com o valor passado a `devolver(valor)` (ou undefined).
   * Dentro de `trabalho` nunca se pode fazer await a nada que não seja um pedido
   * IndexedDB: a transação fechar-se-ia sozinha.
   */
  function transacao(lojas, modo, trabalho) {
    return abrir().then((bd) => new Promise((resolve, reject) => {
      const tx = bd.transaction(lojas, modo);
      let resultado;
      tx.oncomplete = () => resolve(resultado);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transação abortada.'));
      try {
        trabalho(tx, (valor) => { resultado = valor; });
      } catch (erro) {
        try { tx.abort(); } catch (_) { /* já terminada */ }
        reject(erro);
      }
    }));
  }

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    const b = global.crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  // Só grava se a versão que chega não for mais antiga do que a que já existe.
  function gravarOcorrencia(loja, ocorrencia) {
    const leitura = loja.get(ocorrencia.id);
    leitura.onsuccess = () => {
      const atual = leitura.result;
      if (!atual || atual.versao <= ocorrencia.versao) loja.put(ocorrencia);
    };
  }

  /* ---------- meta ---------- */

  // Gera o UUID do cidadão na primeira utilização (ler e gravar na mesma transação,
  // para a página e o service worker nunca gerarem dois).
  function obterCidadao() {
    return transacao('meta', 'readwrite', (tx, devolver) => {
      const meta = tx.objectStore('meta');
      const leitura = meta.get('cidadao');
      leitura.onsuccess = () => {
        if (leitura.result) {
          devolver(leitura.result);
        } else {
          const novo = uuid();
          meta.put(novo, 'cidadao');
          devolver(novo);
        }
      };
    });
  }

  function guardarSessao(sessao) {
    const guardada = sessao && sessao.autenticado === true &&
      typeof sessao.fornecedor === 'string' &&
      typeof sessao.id === 'string' &&
      typeof sessao.nome === 'string'
      ? {
        autenticado: true,
        fornecedor: sessao.fornecedor,
        id: sessao.id,
        nome: sessao.nome
      }
      : { autenticado: false };
    return transacao('meta', 'readwrite', (tx) => {
      tx.objectStore('meta').put(guardada, 'sessao');
    });
  }

  function lerSessao() {
    return transacao('meta', 'readonly', (tx, devolver) => {
      const leitura = tx.objectStore('meta').get('sessao');
      leitura.onsuccess = () => devolver(leitura.result || { autenticado: false });
    });
  }

  function obterIdentidade() {
    return transacao('meta', 'readwrite', (tx, devolver) => {
      const meta = tx.objectStore('meta');
      let sessao;
      let cidadao;
      let sessaoLida = false;
      let cidadaoLido = false;

      function concluir() {
        if (!sessaoLida || !cidadaoLido) return;
        if (sessao && sessao.autenticado === true &&
            typeof sessao.fornecedor === 'string' && typeof sessao.id === 'string') {
          devolver(`${sessao.fornecedor}:${sessao.id}`);
          return;
        }
        if (cidadao) {
          devolver(cidadao);
          return;
        }
        cidadao = uuid();
        meta.put(cidadao, 'cidadao');
        devolver(cidadao);
      }

      const leituraSessao = meta.get('sessao');
      leituraSessao.onsuccess = () => {
        sessao = leituraSessao.result;
        sessaoLida = true;
        concluir();
      };

      const leituraCidadao = meta.get('cidadao');
      leituraCidadao.onsuccess = () => {
        cidadao = leituraCidadao.result;
        cidadaoLido = true;
        concluir();
      };
    });
  }

  function guardarCategorias(categorias) {
    return transacao('meta', 'readwrite', (tx) => { tx.objectStore('meta').put(categorias, 'categorias'); });
  }

  function lerCategorias() {
    return transacao('meta', 'readonly', (tx, devolver) => {
      const leitura = tx.objectStore('meta').get('categorias');
      leitura.onsuccess = () => devolver(leitura.result || []);
    });
  }

  function lerCursor(cidadao) {
    return transacao('meta', 'readonly', (tx, devolver) => {
      const leitura = tx.objectStore('meta').get(`cursor:${cidadao}`);
      leitura.onsuccess = () => devolver(leitura.result || 0);
    });
  }

  // Volta a consultar as alterações desde o início (usado pelo botão «Consultar desde o início»).
  function reiniciarCursor(cidadao) {
    return transacao('meta', 'readwrite', (tx) => { tx.objectStore('meta').put(0, `cursor:${cidadao}`); });
  }

  /* ---------- pendentes ---------- */

  /**
   * dados: { tipo: 'ocorrencia', categoria, descricao, localizacao, fotografia?: Blob, recusadas?: string[] }
   *     ou { tipo: 'reforco', ocorrenciaId, original: { categoria, descricao, localizacao, fotografia? } }
   * A Idempotency-Key é gerada agora, no momento da criação, e fica guardada com a pendente:
   * todas as tentativas de envio usam a mesma chave.
   */
  function acrescentarPendente(dados, cidadao) {
    return transacao('pendentes', 'readwrite', (tx, devolver) => {
      const registo = Object.assign({}, dados, {
        cidadao,
        chave: uuid(),
        criadaEm: new Date().toISOString(),
        tentativas: 0,
        erro: null
      });
      const pedido = tx.objectStore('pendentes').add(registo);
      pedido.onsuccess = () => devolver(pedido.result);
    });
  }

  // Ordenadas por idLocal (o índice ordena por cidadão e, dentro dele, pela chave primária).
  function lerPendentesDe(cidadao) {
    return transacao('pendentes', 'readonly', (tx, devolver) => {
      const pedido = tx.objectStore('pendentes').index('porCidadao').getAll(cidadao);
      pedido.onsuccess = () => devolver(pedido.result.sort((a, b) => a.idLocal - b.idLocal));
    });
  }

  function lerTodasPendentes() {
    return transacao('pendentes', 'readonly', (tx, devolver) => {
      const pedido = tx.objectStore('pendentes').getAll();
      pedido.onsuccess = () => devolver(pedido.result.sort((a, b) => a.idLocal - b.idLocal));
    });
  }

  function atualizarPendente(idLocal, alterar) {
    return transacao('pendentes', 'readwrite', (tx) => {
      const loja = tx.objectStore('pendentes');
      const leitura = loja.get(idLocal);
      leitura.onsuccess = () => {
        if (leitura.result) loja.put(alterar(leitura.result));
      };
    });
  }

  function registarTentativa(idLocal) {
    return atualizarPendente(idLocal, (p) => Object.assign(p, {
      tentativas: (p.tentativas || 0) + 1,
      ultimaTentativa: new Date().toISOString()
    }));
  }

  function marcarErro(idLocal, mensagem) {
    return atualizarPendente(idLocal, (p) => Object.assign(p, { erro: String(mensagem), erroEm: new Date().toISOString() }));
  }

  function descartarPendente(idLocal) {
    return transacao('pendentes', 'readwrite', (tx) => { tx.objectStore('pendentes').delete(idLocal); });
  }

  /**
   * Uma pendente de reforço que falhou (por exemplo, 410) passa a ser uma pendente de nova
   * ocorrência, com os dados que o cidadão tinha escrito. Numa única transação: a nova nasce
   * (com chave nova) e a antiga desaparece.
   */
  function substituirPorNova(idLocal) {
    return transacao('pendentes', 'readwrite', (tx, devolver) => {
      const loja = tx.objectStore('pendentes');
      const leitura = loja.get(idLocal);
      leitura.onsuccess = () => {
        const antiga = leitura.result;
        if (!antiga || !antiga.original) return;
        const registo = Object.assign({}, antiga.original, {
          tipo: 'ocorrencia',
          recusadas: antiga.ocorrenciaId ? [antiga.ocorrenciaId] : [],
          cidadao: antiga.cidadao,
          chave: uuid(),
          criadaEm: new Date().toISOString(),
          tentativas: 0,
          erro: null
        });
        const novo = loja.add(registo);
        novo.onsuccess = () => devolver(novo.result);
        loja.delete(idLocal);
      };
    });
  }

  /**
   * Numa única transação: apaga a pendente, grava em «minhas» o resultado e faz put da
   * ocorrência devolvida pelo servidor. Se a transação falhar, nada muda e a pendente
   * continua a existir (reenvia-se com a mesma chave); se tivesse sido em transações
   * separadas, uma falha a meio perdia o registo do cidadão ou deixava a pendente a duplicar.
   */
  function confirmarPendente(idLocal, resultado, ocorrencia) {
    return transacao(['pendentes', 'minhas', 'ocorrencias'], 'readwrite', (tx) => {
      const pendentes = tx.objectStore('pendentes');
      const leitura = pendentes.get(idLocal);
      leitura.onsuccess = () => {
        const p = leitura.result;
        if (p) {
          pendentes.delete(idLocal);
          tx.objectStore('minhas').put({
            idLocal,
            cidadao: p.cidadao,
            tipo: p.tipo,
            resultado, // 'criada' | 'reforcada' | 'ja-comunicada'
            ocorrenciaId: ocorrencia.id,
            categoria: p.categoria || (p.original && p.original.categoria) || ocorrencia.categoria,
            descricao: p.descricao || (p.original && p.original.descricao) || ocorrencia.descricao,
            criadaEm: p.criadaEm,
            confirmadaEm: new Date().toISOString()
          });
        }
        gravarOcorrencia(tx.objectStore('ocorrencias'), ocorrencia);
      };
    });
  }

  /* ---------- pull ---------- */

  // Grava as ocorrências e avança o cursor na mesma transação (o cursor nunca recua).
  function aplicarAlteracoes(cidadao, alteracoes, cursor) {
    return transacao(['ocorrencias', 'meta'], 'readwrite', (tx) => {
      const loja = tx.objectStore('ocorrencias');
      alteracoes.forEach((ocorrencia) => gravarOcorrencia(loja, ocorrencia));
      const meta = tx.objectStore('meta');
      const chave = `cursor:${cidadao}`;
      const leitura = meta.get(chave);
      leitura.onsuccess = () => {
        if ((leitura.result || 0) < cursor) meta.put(cursor, chave);
      };
    });
  }

  /* ---------- leitura para a vista ---------- */

  // Um instantâneo coerente das três lojas, numa só transação.
  function lerVista(cidadao) {
    return transacao(['pendentes', 'minhas', 'ocorrencias'], 'readonly', (tx, devolver) => {
      const vista = { pendentes: [], minhas: [], ocorrencias: [] };
      devolver(vista); // o objeto é preenchido pelos pedidos antes do «complete»
      const pendentes = tx.objectStore('pendentes').index('porCidadao').getAll(cidadao);
      pendentes.onsuccess = () => { vista.pendentes = pendentes.result; };
      const minhas = tx.objectStore('minhas').getAll();
      minhas.onsuccess = () => { vista.minhas = minhas.result.filter((m) => m.cidadao === cidadao); };
      const ocorrencias = tx.objectStore('ocorrencias').getAll();
      ocorrencias.onsuccess = () => { vista.ocorrencias = ocorrencias.result; };
    });
  }

  global.BD = {
    abrir,
    obterCidadao,
    obterIdentidade,
    guardarSessao,
    lerSessao,
    guardarCategorias,
    lerCategorias,
    lerCursor,
    reiniciarCursor,
    acrescentarPendente,
    lerPendentesDe,
    lerTodasPendentes,
    registarTentativa,
    marcarErro,
    descartarPendente,
    substituirPorNova,
    confirmarPendente,
    aplicarAlteracoes,
    lerVista
  };
})(typeof self !== 'undefined' ? self : this);
