/*
 * sincronizacao.js — fila de saída (push) e pull com cursor.
 * Corre no service worker (importScripts). Depende de bd.js. A página nunca chama isto.
 */
(function (global) {
  'use strict';

  function blobParaDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const leitor = new FileReader();
      leitor.onload = () => resolve(leitor.result);
      leitor.onerror = () => reject(leitor.error);
      leitor.readAsDataURL(blob);
    });
  }

  async function pedidoDe(pendente, cidadao) {
    const cabecalhos = {
      'Content-Type': 'application/json',
      'X-Cidadao': cidadao,
      'Idempotency-Key': pendente.chave // a mesma em todas as tentativas desta pendente
    };
    if (pendente.tipo === 'reforco') {
      return {
        url: `/v1/ocorrencias/${encodeURIComponent(pendente.ocorrenciaId)}/reforcos`,
        opcoes: { method: 'POST', headers: cabecalhos, body: JSON.stringify(pendente.comentario ? { comentario: pendente.comentario } : {}) }
      };
    }
    const corpo = {
      categoria: pendente.categoria,
      descricao: pendente.descricao,
      localizacao: pendente.localizacao
    };
    if (pendente.fotografia) corpo.fotografia = await blobParaDataUrl(pendente.fotografia);
    if (pendente.recusadas && pendente.recusadas.length) corpo.recusadas = pendente.recusadas;
    return { url: '/v1/ocorrencias', opcoes: { method: 'POST', headers: cabecalhos, body: JSON.stringify(corpo) } };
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
    const cidadao = await BD.obterCidadao();

    async function terminar(tipo, extra) {
      const restantes = (await BD.lerPendentesDe(cidadao)).filter((p) => !p.erro);
      return Object.assign({ tipo }, resumo, { porEnviar: restantes.length }, extra);
    }

    // Pendentes já marcadas com erro não se reenviam: ficam à espera de uma ação do cidadão.
    const fila = (await BD.lerPendentesDe(cidadao)).filter((p) => !p.erro);

    for (const pendente of fila) {
      await BD.registarTentativa(pendente.idLocal);
      let resposta;
      try {
        const { url, opcoes } = await pedidoDe(pendente, cidadao);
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
      if (resposta.status === 401) return terminar('sincronizado', { parada: 'nao-autenticado' });
      if (resposta.status >= 500 || resposta.status === 408 || resposta.status === 429) {
        return terminar('erro', { mensagem: `Servidor indisponível (${resposta.status}).` });
      }
      // 400, 404, 409, 410 (e outros 4xx): o pedido nunca vai ser aceite tal como está.
      await BD.marcarErro(pendente.idLocal, await lerErro(resposta));
      resumo.recusadas += 1;
    }

    // Fila vazia: pull com o cursor.
    if ((await terminar('x')).porEnviar === 0) {
      const cursor = await BD.lerCursor(cidadao);
      let resposta;
      try {
        resposta = await fetch(`/v1/ocorrencias/alteracoes?desde=${cursor}`, {
          headers: { 'X-Cidadao': cidadao },
          cache: 'no-store'
        });
      } catch (erro) {
        return terminar('erro', { mensagem: 'Sem ligação ao servidor.' });
      }
      if (resposta.status === 401) return terminar('sincronizado', { parada: 'nao-autenticado' });
      if (!resposta.ok) return terminar('erro', { mensagem: `Servidor indisponível (${resposta.status}).` });
      try {
        const { alteracoes, cursor: novoCursor } = await resposta.json();
        await BD.aplicarAlteracoes(cidadao, alteracoes, novoCursor);
        resumo.recebidas = alteracoes.length;
      } catch (erro) {
        return terminar('erro', { mensagem: 'Resposta do servidor ilegível.' });
      }
    }

    return terminar('sincronizado');
  }

  global.executarSincronizacao = executarSincronizacao;
})(self);
