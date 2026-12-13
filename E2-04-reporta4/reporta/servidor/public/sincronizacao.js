/*
 * sincronizacao.js — fila de saída (push) e pull com cursor.
 * Corre no service worker (importScripts). Depende de bd.js. A página nunca chama isto.
 */
(function (global) {
  'use strict';

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const IDENTIDADE_CONTA_RE = /^[a-z][a-z0-9_-]*:.+$/i;

  function eConta(identidade) {
    return typeof identidade === 'string' &&
      IDENTIDADE_CONTA_RE.test(identidade) &&
      !UUID_RE.test(identidade);
  }

  function blobParaDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const leitor = new FileReader();
      leitor.onload = () => resolve(leitor.result);
      leitor.onerror = () => reject(leitor.error);
      leitor.readAsDataURL(blob);
    });
  }

  async function pedidoDe(pendente) {
    const identidade = pendente.cidadao;
    const eIdentidadeConta = eConta(identidade);
    const cabecalhos = {
      'Content-Type': 'application/json',
      'Idempotency-Key': pendente.chave
    };
    const opcoesAutenticacao = eIdentidadeConta
      ? { credentials: 'same-origin' }
      : { credentials: 'omit', headers: { 'X-Cidadao': identidade } };
    Object.assign(cabecalhos, opcoesAutenticacao.headers || {});

    if (pendente.tipo === 'reforco') {
      return {
        url: `/v1/ocorrencias/${encodeURIComponent(pendente.ocorrenciaId)}/reforcos`,
        opcoes: {
          ...opcoesAutenticacao,
          method: 'POST',
          headers: cabecalhos,
          body: JSON.stringify(pendente.comentario ? { comentario: pendente.comentario } : {})
        }
      };
    }
    const corpo = {
      categoria: pendente.categoria,
      descricao: pendente.descricao,
      localizacao: pendente.localizacao
    };
    if (pendente.fotografia) corpo.fotografia = await blobParaDataUrl(pendente.fotografia);
    if (pendente.recusadas && pendente.recusadas.length) corpo.recusadas = pendente.recusadas;
    return {
      url: '/v1/ocorrencias',
      opcoes: {
        ...opcoesAutenticacao,
        method: 'POST',
        headers: cabecalhos,
        body: JSON.stringify(corpo)
      }
    };
  }

  async function lerErro(resposta) {
    try {
      const json = await resposta.json();
      return `${resposta.status} — ${json.erro || 'pedido recusado'}`;
    } catch (_) {
      return `${resposta.status} — pedido recusado`;
    }
  }

  async function executarSincronizacao() {
    const resumo = { criadas: 0, reforcadas: 0, recusadas: 0, recebidas: 0, porEnviar: 0 };
    async function terminar(tipo, extra) {
      const restantes = (await BD.lerTodasPendentes()).filter((p) => !p.erro);
      return Object.assign({ tipo }, resumo, { porEnviar: restantes.length }, extra);
    }

    const fila = (await BD.lerTodasPendentes()).filter((p) => !p.erro);
    let sessaoVerificada = false;
    let sessaoServidor = null;

    for (const pendente of fila) {
      if (eConta(pendente.cidadao)) {
        if (!sessaoVerificada) {
          let respostaSessao;
          try {
            respostaSessao = await fetch('/v1/sessao', {
              credentials: 'same-origin',
              cache: 'no-store'
            });
          } catch (erro) {
            return terminar('erro', { mensagem: 'Sem ligação ao servidor.' });
          }
          if (respostaSessao.status === 401) {
            return terminar('sessao-expirada');
          }
          if (!respostaSessao.ok) {
            return terminar('erro', { mensagem: `Servidor indisponível (${respostaSessao.status}).` });
          }
          try {
            sessaoServidor = await respostaSessao.json();
            await BD.guardarSessao(sessaoServidor);
          } catch (erro) {
            return terminar('erro', { mensagem: 'Resposta da sessão ilegível.' });
          }
          sessaoVerificada = true;
        }
        const identidadeSessao = sessaoServidor && sessaoServidor.autenticado
          ? `${sessaoServidor.fornecedor}:${sessaoServidor.id}`
          : null;
        if (identidadeSessao !== pendente.cidadao) {
          return terminar('sessao-expirada');
        }
      }

      await BD.registarTentativa(pendente.idLocal);
      let resposta;
      try {
        const { url, opcoes } = await pedidoDe(pendente);
        resposta = await fetch(url, opcoes);
      } catch (erro) {
        return terminar('erro', { mensagem: 'Sem ligação ao servidor.' });
      }

      if (resposta.status === 200 || resposta.status === 201) {
        let corpo;
        try {
          corpo = await resposta.json();
          await BD.confirmarPendente(pendente.idLocal, corpo.resultado, corpo.ocorrencia);
        } catch (erro) {
          return terminar('erro', { mensagem: 'Resposta do servidor ilegível.' });
        }
        if (corpo.resultado === 'criada') resumo.criadas += 1;
        else if (corpo.resultado === 'reforcada') resumo.reforcadas += 1;
        continue;
      }
      if (resposta.status === 401) return terminar('sessao-expirada');
      if (resposta.status >= 500 || resposta.status === 408 || resposta.status === 429) {
        return terminar('erro', { mensagem: `Servidor indisponível (${resposta.status}).` });
      }
      await BD.marcarErro(pendente.idLocal, await lerErro(resposta));
      resumo.recusadas += 1;
    }

    const identidade = await BD.obterIdentidade();
    const cursor = await BD.lerCursor(identidade);
    const eIdentidadeConta = eConta(identidade);
    const opcoesPull = eIdentidadeConta
      ? { credentials: 'same-origin' }
      : { credentials: 'omit', headers: { 'X-Cidadao': identidade } };
    let respostaPull;
    try {
      respostaPull = await fetch(`/v1/ocorrencias/alteracoes?desde=${cursor}`, {
        ...opcoesPull,
        cache: 'no-store'
      });
    } catch (erro) {
      return terminar('erro', { mensagem: 'Sem ligação ao servidor.' });
    }
    if (respostaPull.status === 401) return terminar('sessao-expirada');
    if (!respostaPull.ok) {
      return terminar('erro', { mensagem: `Servidor indisponível (${respostaPull.status}).` });
    }
    try {
      const { alteracoes, cursor: novoCursor } = await respostaPull.json();
      await BD.aplicarAlteracoes(identidade, alteracoes, novoCursor);
      resumo.recebidas = alteracoes.length;
    } catch (erro) {
      return terminar('erro', { mensagem: 'Resposta do servidor ilegível.' });
    }

    return terminar('sincronizado');
  }

  global.executarSincronizacao = executarSincronizacao;
})(self);
