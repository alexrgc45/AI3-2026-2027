(function () {
  'use strict';

  const estado = document.getElementById('estado-conta');
  const entrar = document.getElementById('entrar-github');
  const sair = document.getElementById('sair-conta');
  let sessaoExpirada = false;
  let sessaoPronta = Promise.resolve();

  function mostrarAnonimo(mensagem) {
    estado.textContent = mensagem || 'Sessão anónima neste dispositivo.';
    entrar.textContent = sessaoExpirada ? 'Entrar de novo' : 'Entrar com GitHub';
    entrar.hidden = false;
    sair.hidden = true;
  }

  async function aplicarSessao(sessao) {
    await BD.guardarSessao(sessao);
    const identidade = await BD.obterIdentidade();
    window.Reporta.definirCidadao(identidade);
    await window.Reporta.atualizarVista();

    if (sessao.autenticado) {
      sessaoExpirada = false;
      estado.textContent = sessao.nome;
      entrar.hidden = true;
      sair.hidden = false;
      return true;
    }

    mostrarAnonimo();
    return false;
  }

  async function carregarSessao() {
    try {
      const resposta = await fetch('/v1/sessao', {
        cache: 'no-store',
        credentials: 'same-origin'
      });
      if (!resposta.ok) throw new Error(`O servidor respondeu ${resposta.status}.`);
      const sessao = await resposta.json();
      const autenticada = await aplicarSessao(sessao);
      if (autenticada) window.Reporta.pedirSync().catch(() => {});
    } catch (erro) {
      const sessaoConhecida = await BD.lerSessao();
      if (sessaoConhecida.autenticado) {
        estado.textContent = `${sessaoConhecida.nome} · sessão conhecida neste dispositivo`;
        entrar.hidden = true;
        sair.hidden = false;
        window.Reporta.definirCidadao(await BD.obterIdentidade());
        await window.Reporta.atualizarVista();
      } else {
        mostrarAnonimo(`Não foi possível verificar a sessão: ${erro.message}`);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const parametros = new URLSearchParams(window.location.search);
    if (parametros.get('login') === 'cancelled') {
      mostrarAnonimo('Autenticação cancelada.');
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    }

    sessaoPronta = carregarSessao();
    window.Reporta.obterIdentidade = async () => {
      await sessaoPronta;
      return BD.obterIdentidade();
    };

    window.addEventListener('reporta-sessao-expirada', () => {
      sessaoExpirada = true;
      estado.textContent = 'Sessão expirada. Entre de novo para enviar as comunicações da conta.';
      entrar.textContent = 'Entrar de novo';
      entrar.hidden = false;
      sair.hidden = true;
    });

    sair.addEventListener('click', async () => {
      sair.disabled = true;
      try {
        const resposta = await fetch('/v1/sessao', {
          method: 'DELETE',
          cache: 'no-store',
          credentials: 'same-origin'
        });
        if (!resposta.ok) throw new Error(`O servidor respondeu ${resposta.status}.`);
        sessaoExpirada = false;
        await aplicarSessao({ autenticado: false });
      } catch (erro) {
        estado.textContent = `Não foi possível terminar a sessão: ${erro.message}`;
      } finally {
        sair.disabled = false;
      }
    });
  });
})();
