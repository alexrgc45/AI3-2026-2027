const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const codigo = fs.readFileSync(path.join(__dirname, '..', 'public', 'sincronizacao.js'), 'utf8');

function criarContexto(pendentes, identidadeAtiva, responderFetch) {
  const estado = {
    pendentes: pendentes.map((pendente) => ({ ...pendente })),
    tentativas: [],
    confirmadas: [],
    erros: [],
    alteracoesAplicadas: null,
    cursorAplicado: null,
    sessao: null
  };
  const BD = {
    async lerTodasPendentes() {
      return estado.pendentes.filter((pendente) => pendente);
    },
    async registarTentativa(idLocal) {
      estado.tentativas.push(idLocal);
    },
    async confirmarPendente(idLocal) {
      estado.confirmadas.push(idLocal);
      estado.pendentes = estado.pendentes.filter((pendente) => pendente.idLocal !== idLocal);
    },
    async marcarErro(idLocal, erro) {
      estado.erros.push({ idLocal, erro });
    },
    async guardarSessao(sessao) {
      estado.sessao = sessao;
    },
    async obterIdentidade() {
      return identidadeAtiva;
    },
    async lerCursor() {
      return 4;
    },
    async aplicarAlteracoes(identidade, alteracoes, cursor) {
      estado.alteracoesAplicadas = { identidade, alteracoes };
      estado.cursorAplicado = cursor;
    }
  };
  const self = {};
  vm.runInNewContext(codigo, {
    self,
    BD,
    fetch: responderFetch,
    encodeURIComponent
  });
  return { executarSincronizacao: self.executarSincronizacao, estado };
}

function resposta(status, corpo) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return corpo; }
  };
}

test('pendente anónima omite cookies e preserva-se quando recebe 401', async () => {
  const pedidos = [];
  const { executarSincronizacao, estado } = criarContexto([
    {
      idLocal: 1,
      cidadao: '123e4567-e89b-42d3-a456-426614174000',
      chave: 'chave-anonima',
      tipo: 'ocorrencia',
      categoria: 'buraco',
      descricao: 'Buraco junto à passadeira',
      localizacao: { lat: 38, lng: -9, precisao: 5 }
    }
  ], '123e4567-e89b-42d3-a456-426614174000', async (url, opcoes) => {
    pedidos.push({ url, opcoes });
    return resposta(401, { erro: 'não autenticado' });
  });

  const resultado = await executarSincronizacao();
  assert.equal(resultado.tipo, 'sessao-expirada');
  assert.equal(resultado.porEnviar, 1);
  assert.equal(estado.tentativas.length, 1);
  assert.equal(estado.confirmadas.length, 0);
  assert.equal(estado.erros.length, 0);
  assert.equal(pedidos[0].opcoes.credentials, 'omit');
  assert.equal(pedidos[0].opcoes.headers['X-Cidadao'], '123e4567-e89b-42d3-a456-426614174000');
});

test('pendente de conta usa cookie apenas para a mesma conta e não apaga em 401', async () => {
  const pedidos = [];
  const conta = {
    idLocal: 2,
    cidadao: 'github:1234',
    chave: 'chave-conta',
    tipo: 'ocorrencia',
    categoria: 'buraco',
    descricao: 'Buraco junto à passadeira',
    localizacao: { lat: 38, lng: -9, precisao: 5 }
  };
  const { executarSincronizacao, estado } = criarContexto([conta], 'github:1234', async (url, opcoes) => {
    pedidos.push({ url, opcoes });
    if (url === '/v1/sessao') {
      return resposta(200, {
        autenticado: true,
        fornecedor: 'github',
        id: '1234',
        nome: 'Cidadão'
      });
    }
    return resposta(401, { erro: 'sessão expirada' });
  });

  const resultado = await executarSincronizacao();
  assert.equal(resultado.tipo, 'sessao-expirada');
  assert.equal(resultado.porEnviar, 1);
  assert.equal(estado.confirmadas.length, 0);
  assert.equal(estado.erros.length, 0);
  assert.equal(pedidos[1].opcoes.credentials, 'same-origin');
  assert.equal(pedidos[1].opcoes.headers['X-Cidadao'], undefined);
  assert.equal(estado.sessao.id, '1234');
});

test('pendente de outra conta não é enviada com a sessão atual', async () => {
  const pedidos = [];
  const conta = {
    idLocal: 3,
    cidadao: 'github:1234',
    chave: 'chave-outra-conta',
    tipo: 'ocorrencia',
    categoria: 'buraco',
    descricao: 'Buraco junto à passadeira',
    localizacao: { lat: 38, lng: -9, precisao: 5 }
  };
  const { executarSincronizacao, estado } = criarContexto([conta], 'github:9876', async (url, opcoes) => {
    pedidos.push({ url, opcoes });
    return resposta(200, {
      autenticado: true,
      fornecedor: 'github',
      id: '9876',
      nome: 'Outra conta'
    });
  });

  const resultado = await executarSincronizacao();
  assert.equal(resultado.tipo, 'sessao-expirada');
  assert.equal(resultado.porEnviar, 1);
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].url, '/v1/sessao');
  assert.deepEqual(estado.tentativas, []);
  assert.deepEqual(estado.confirmadas, []);
  assert.deepEqual(estado.erros, []);
});

test('pull de conta usa identidade e cursor próprios', async () => {
  const pedidos = [];
  const { executarSincronizacao, estado } = criarContexto([], 'github:1234', async (url, opcoes) => {
    pedidos.push({ url, opcoes });
    return resposta(200, { alteracoes: [], cursor: 9 });
  });

  const resultado = await executarSincronizacao();
  assert.equal(resultado.tipo, 'sincronizado');
  assert.match(pedidos[0].url, /\/v1\/ocorrencias\/alteracoes\?desde=4$/);
  assert.equal(pedidos[0].opcoes.credentials, 'same-origin');
  assert.equal(pedidos[0].opcoes.headers, undefined);
  assert.deepEqual(estado.alteracoesAplicadas, { identidade: 'github:1234', alteracoes: [] });
  assert.equal(estado.cursorAplicado, 9);
});
