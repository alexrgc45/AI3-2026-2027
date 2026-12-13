# Registo — Reporta

## 0. Diagnóstico inicial (Sprint E2-01)

> As respostas às questões (a) a (d) da secção 2 do enunciado têm de ser escritas por palavras
> do grupo. Não foram geradas aqui.

<<<fiz os seguintes passos e adicionei os repetivos screenshots na pasta capturas>>>

(a) Instalar e abrir sem rede
a_manifest.png: Application → Manifest. Não deve haver erros. Os avisos sobre maskable e screenshots são opcionais.
a_service_workers.png: Application → Service workers, com o estado «activated and is running».
a_instalar.png: clica no ícone de instalar na barra de endereço (ou menu ⋮ → «Instalar Reporta»). Captura o diálogo e depois a janela instalada.
a_offline_servidor_parado.png: fecha a janela, pára o servidor (Ctrl+C) e abre a app instalada. Deve abrir com a interface e o estado «Sem ligação · a funcionar offline…». Volta a arrancar o servidor depois. 

(b) Comunicar sem rede, com foto e localização
Application → Service workers → marca Offline.
Escolhe a categoria, escreve a descrição (10 a 500 caracteres), anexa uma fotografia e preenche a localização (usa «Usar localização atual» ou escreve as coordenadas).
Carrega em «Verificar e comunicar».
b_por_enviar.png: vista «As minhas comunicações» com «⏳ Por enviar (n tentativas)».
b_idb_pendentes.png: Application → IndexedDB → reporta-bd → pendentes. Carrega em refrescar (⟳) e clica na linha para a expandir. A fotografia deve aparecer como Blob.
Desmarca Offline. Espera pela sincronização.
b_criada.png: a vista com «Criada — n.º …».
b_idb_minhas.png e b_idb_pendentes_vazia.png: refresca e fotografa minhas (com a ocorrência) e pendentes vazia.

(c) Cache sem /v1/
c_cache_storage.png: Application → Cache Storage → interface-v2, com os ficheiros listados.
c_cache_filtro_v1_vazio.png: no filtro da tabela, escreve /v1. A lista deve ficar vazia. Faz isto só depois de teres usado a app (categorias, sincronização), para a prova valer.

(d) Sincronizar com a aplicação fechada (só Chrome)
Application → Background services → Background sync → Start recording.
Marca Offline em Service workers e comunica uma ocorrência.
d_sync_registado.png: o registo do Background Sync com o evento sincronizar-reporta registado.
Fecha o separador (ou a janela instalada). Espera uns segundos, sem abrir a app. O Chrome decide o momento exato.
d_compass.png: no Compass, base reporta, coleção ocorrencias, deve estar a nova ocorrência.
Reabre a app: d_criada.png com «Criada — n.º …».


(e) Candidata, «É esta» e «É outra»

Precisas de dois cidadãos: usa uma janela anónima ou outro perfil do Chrome.

Na janela normal, cria uma ocorrência (por exemplo, um buraco).
Na janela anónima, comunica o mesmo problema no mesmo sítio (coordenadas iguais).
e_candidata.png: o painel da candidata com categoria, distância, fotografia, número de comunicações e os botões «É esta» e «É outra».
Carrega em «É esta».
e_esta_juntada.png: vista com «Juntada à n.º … (2 comunicações)».
Numa terceira janela anónima, repete e carrega em «É outra».
e_outra_criada.png: vista com uma ocorrência nova.

(f) Sem rede, o problema já existe → «Juntada»
Janela anónima, http://localhost:3000. F12 → Application → Service workers → marca Offline.
Preenche o formulário com os mesmos dados do cenário (b) e carrega em «Verificar e comunicar».
f_por_enviar.png: a vista «As minhas comunicações» com «⏳ Por enviar».
Desmarca Offline e espera uns segundos.
f_juntada.png: a vista com «✔ Juntada à n.º …».
f_idb_minhas.png: F12 → Application → IndexedDB → reporta-bd → minhas. Carrega no ⟳ e expande a linha: deve ver-se resultado: "reforcada" e o ocorrenciaId.
f_idb_ocorrencias.png: o mesmo em ocorrencias, com a linha expandida: deve ver-se comunicacoes com o número atualizado.

(g) Perda de resposta
No .env, ativa SIMULAR_PERDA_RESPOSTA=1 e reinicia o servidor.
Application → Service workers → clica em Network requests (abre o DevTools do service worker) e vai ao separador Network.
Comunica uma ocorrência (ou um reforço).
g_network.png: lista de pedidos do service worker. Abre o POST e mostra o cabeçalho de resposta Idempotent-Replayed: true (separador Headers).
g_compass.png: no Compass, uma só ocorrência, comunicacoes: 1, e uma só chave na coleção das chaves.
Volta a comentar a variável no .env e reinicia.

(h) 410 num reforço de ocorrência resolvida
Cidadão novo (janela anónima): comunica o problema para aparecer a candidata.
Marca Offline e carrega em «É esta». Deve aparecer «Reforço da n.º …» por enviar.
Resolve a ocorrência no painel de administração da app (com o token), ou por curl.
Desmarca Offline. h_erro_410.png: vista com «⚠ Erro: 410» e o botão «Comunicar como nova».
Carrega no botão. h_comunicar_como_nova.png: vista com «Criada — n.º …».

(i) PATCH visível sem recarregar
Com a vista aberta de um cidadão que tem uma ocorrência «aberta», resolve-a no painel de administração.
Não recarregues. Espera até cerca de 15 s.
i_patch_resolvida.png: a vista com «Estado atual: ● resolvida».

Firefox e tabela de gatilhos
No Firefox, abre http://localhost:3000. F12 → separador Storage mostra IndexedDB e Cache Storage.
Para ficar offline: F12 → Network → «No Throttling» → Offline.
ff_por_enviar.png e ff_criada.png: repete o cenário (b) no Firefox.




## 1. Contrato da API (etapa 4.1) — tabela de pedidos

O contrato está em `servidor/reporta.openapi.yaml` (versão 1.0.0, 8 operações, esquemas
`Categoria`, `Localizacao`, `Ocorrencia` e `Erro`, mais `NovaOcorrencia`, `Resultado` e `Estado`).
Foi escrito a partir do comportamento do servidor; confira-o com a tabela 4.1 do enunciado.

| Pedido | Cache-Control | Quem faz o pedido | Funciona sem rede | Pode ser repetido |
|---|---|---|---|---|
| `GET /v1/categorias` | `public, max-age=3600` | página (e guarda-as em IndexedDB, em `meta`) | sim, com as categorias guardadas | sim |
| `GET /v1/ocorrencias/semelhantes` | `no-store` | página, antes de gravar (limite de 3 s) | não; sem rede grava-se logo a pendente | sim |
| `GET /v1/ocorrencias/alteracoes` | `no-store` | service worker (pull) | não | sim |
| `GET /v1/ocorrencias?bbox=` | `no-store` | página (consulta ao mapa; o cliente atual não a usa) | não | sim |
| `POST /v1/ocorrencias` | `no-store` | só o service worker (fila de saída) | não; fica em `pendentes` | sim, com a mesma `Idempotency-Key` |
| `POST /v1/ocorrencias/{id}/reforcos` | `no-store` | só o service worker | não; fica em `pendentes` | sim, com a mesma `Idempotency-Key` |
| `GET /v1/ocorrencias/{id}/fotografia` | `no-store` | página (`<img>`) | não | sim |
| `PATCH /v1/admin/ocorrencias/{id}` | `no-store` | administrador (fora da PWA) | não | sim (mesmo estado, mesmo resultado) |

### «Antes de avançar» da 4.1

…

---

# Sprint E2-03 (PWA offline-first, IndexedDB, fila de saída e sincronização)

## 1. Servidor com MongoDB

Os dados passam a ficar em MongoDB (Mongoose): modelos `Ocorrencia`, `Fotografia`
(Buffer JPEG, coleção própria), `ChaveIdempotencia` e `Contador`. O ficheiro JSON foi retirado.
Índices: `{categoria, estado}` em `Ocorrencia`; único `{cidadao, chave}` e TTL de 24 h em
`ChaveIdempotencia`. A `versao` vem de um `findOneAndUpdate` atómico (`$inc`, `upsert`) sobre
o `Contador`.

### 4.2 revisitada — resposta ao «Antes de avançar»

**Problema.** No sprint anterior, procurar → decidir → escrever era síncrono: o Node não
interrompia a secção, por isso dois pedidos nunca se intercalavam. Com MongoDB há `await` entre
a leitura das candidatas e a escrita, pelo que dois `POST /v1/ocorrencias` do mesmo buraco, de
cidadãos diferentes, podiam ambos não encontrar candidata e criar duas ocorrências.

**Solução.** Uma fila de promessas por categoria (`emFila('categoria:<id>', …)`): cada tarefa
só começa quando a anterior da mesma categoria termina. A secção procurar → decidir → escrever
corre de cada vez dentro da categoria; categorias diferentes continuam em paralelo. O segundo
pedido já encontra a ocorrência criada pelo primeiro e reforça-a (`comunicacoes = 2`).

**Complementos atómicos (não dependem da fila).**
- `versao`: `findOneAndUpdate({_id:'versao'}, {$inc:{valor:1}}, {upsert:true, returnDocument:'after'})`;
  nunca ler → somar → gravar. Uma fila `versao` serializa obter a versão e gravá-la, para o pull
  não devolver um cursor à frente de uma escrita ainda por concluir.
- Reforço: um único `updateOne` com as condições «cidadão ainda não consta» e «não resolvida»,
  `$inc` em `comunicacoes` e `$addToSet` do cidadão. O resultado decide entre `reforcada`,
  `ja-comunicada` e `410`.
- Idempotência: a chave só é gravada depois de a operação ter sucesso; se a escrita falhar com o
  código 11000, o pedido é tratado como repetição. Uma fila por `cidadao + chave` evita que duas
  repetições simultâneas executem a operação duas vezes.

**Limite.** As filas vivem na memória do processo: a garantia vale para **um único processo**
do servidor. Com várias instâncias seria preciso uma garantia na base de dados.

## 2. Pendente local fundida numa ocorrência que já existia

Cenário: sem rede, o cidadão comunica um problema que já existe no servidor. O cliente não
sabe, por isso grava uma pendente de `ocorrencia`. Quando há rede, o servidor reconhece a
candidata e responde `200` com `resultado: "reforcada"` e a ocorrência existente.

Sequência de escritas de `confirmarPendente(idLocal, resultado, ocorrencia)`, numa única
transação sobre `pendentes`, `minhas` e `ocorrencias`:

1. apagar a pendente de `pendentes`;
2. gravar em `minhas` o registo `{idLocal, resultado: 'reforcada', ocorrenciaId, …}`;
3. `put` da ocorrência devolvida em `ocorrencias` (só se a versão não for mais antiga que a local).

**Porque tem de ser uma única transação.** Se fossem escritas separadas e o separador fechasse,
o browser falhasse ou o service worker fosse terminado a meio, ficava-se num de dois estados maus:
- pendente apagada mas sem registo em `minhas`: o cidadão perdia o rasto da sua comunicação, que
  já não aparece em «As minhas comunicações»;
- registo em `minhas` mas pendente ainda por apagar: a pendente seria reenviada, e a vista
  mostraria a mesma comunicação duas vezes (uma «Por enviar» e outra «Juntada»).
Com uma só transação, ou acontecem as três escritas ou nenhuma: se falhar, a pendente continua
lá e é reenviada com a mesma `Idempotency-Key`, e o servidor responde com a resposta guardada
(`Idempotent-Replayed: true`) sem contar duas vezes. A transação nunca contém um `await` a um
`fetch`: a resposta do servidor já está em memória quando ela começa.

## 3. Cenários da 4.7 no browser

> Preencher com o que observou, incluindo as capturas pedidas (DevTools → Application →
> Service Workers / IndexedDB / Cache Storage, e a vista «As minhas comunicações»).
> As letras (a) a (i) seguem o enunciado da 4.7; confirme a correspondência.

| Cenário | O que verificar (a partir dos critérios de aceitação) | Observado | Captura |
|---|---|---|---|
| (a) | Instala-se no Chrome e abre em modo avião | | |
| (b) | Sem rede, comunicar com fotografia e localização: aparece de imediato «Por enviar» | | |
| (c) | Nenhuma resposta de `/v1/` na Cache API | | |
| (d) | Com a aplicação fechada, ao ligar a rede, a ocorrência chega ao servidor (evento sync, Chrome) | | |
| (e) | Com rede, outro cidadão vê a candidata; «É esta» sobe `comunicacoes`, «É outra» cria nova | | |
| (f) | Sem rede, problema que já existe: «Juntada à n.º …»; estado final em IndexedDB | | |
| (g) | `SIMULAR_PERDA_RESPOSTA=1`: segunda resposta com `Idempotent-Replayed: true`, contador sobe uma vez | | |
| (h) | Reforço sem rede de ocorrência entretanto resolvida: 410 com ação possível | | |
| (i) | PATCH de administração para resolvida aparece na vista sem recarregar | | |

## 4. Tabela de gatilhos

Quem sincroniza é sempre o service worker; a página só pede (`pedirSync`). Preencha as colunas
de Chrome e Firefox com o que observou.

| Gatilho | Chrome | Firefox | Quem sincroniza | Resultado no servidor |
|---|---|---|---|---|
| Arranque da página | | | | |
| Evento `online` | | | | |
| Separador volta a ficar visível | | | | |
| Depois de cada nova pendente | | | | |
| Evento `sync` com a aplicação fechada | | (sem Background Sync: não aplicável) | | |
| Repetição com backoff (`SIMULAR_503=3`) | | | | |

---

# Sprint E2-04 (OAuth com PKCE, consolidação e entrega)

## 1. Autenticação GitHub (opcional, etapa 4.6)

A autenticação é acrescentada à identidade anónima por dispositivo; não a substitui. Nas operações
protegidas, uma sessão válida no cookie `reporta_sessao` identifica a conta e tem precedência sobre
`X-Cidadao`. Sem cookie, usa-se o UUID do dispositivo; cookie inválido/expirado resulta em 401,
sem fallback para o UUID. A fila offline preserva a identidade de cada pendente e continua a ser
enviada exclusivamente pelo service worker. Iniciar ou terminar sessão não apaga pendentes nem o
histórico local.

O fluxo é BFF no Express: `GET /v1/auth/github/inicio` cria `state` e um `code_verifier` aleatórios
com `crypto`, envia apenas o desafio S256 ao GitHub e guarda a transação num cookie temporário
`HttpOnly; Secure; SameSite=Lax`, restrito a `/v1/auth` e válido por 10 minutos. `GET
/v1/auth/github/retorno` apaga esse cookie em qualquer resultado, rejeita `state` ausente ou
diferente com 400, troca o código por token usando o `fetch` nativo, consulta
`GET https://api.github.com/user` e assina uma sessão local de 8 horas com `jsonwebtoken`. O JWT
leva `sub` no formato `github:<id>` e a expiração, nunca o token do fornecedor. O token do GitHub
só existe no servidor e não é colocado na resposta, no HTML, no IndexedDB ou no service worker.
`GET /v1/sessao` devolve `{ autenticado, fornecedor?, id?, nome? }`; o `id` estável é necessário
para etiquetar pendentes e cursores por conta. `DELETE /v1/sessao` apaga o cookie e responde 204.
A recusa do utilizador, após validar o `state`, redireciona para a página com uma mensagem de
cancelamento, sem criar sessão.

`meta.sessao` guarda a última resposta de `GET /v1/sessao`; se a rede estiver indisponível, a
identidade autenticada conhecida continua a ser usada para novas pendentes. Cada pendente mantém
essa identidade: UUIDs são enviados com `X-Cidadao` e `credentials: 'omit'`, para não anexar um
cookie de outra conta; pendentes de conta são enviados com o cookie de sessão e sem `X-Cidadao`.
Antes de enviar uma pendente de conta, o service worker confirma que o cookie atual corresponde à
conta que a criou. O pull usa a identidade ativa e guarda um cursor distinto em `cursor:<identidade>`.
Se o servidor responder 401, a sincronização para sem marcar nem apagar pendentes e as páginas
abertas recebem `sessao-expirada`; após entrar novamente, a página volta a pedir sincronização.

Dependências de servidor: `express`, `mongoose` e `jsonwebtoken`. Os pedidos ao fornecedor usam
`fetch` nativo; aleatoriedade e PKCE usam `crypto`. Não há bibliotecas OAuth nem dependências
adicionais no cliente (Leaflet continua a ser a única biblioteca cliente).

### Configuração local

1. Criar uma OAuth App no GitHub com callback `http://localhost:3000/v1/auth/github/retorno`.
2. Copiar `.env.exemplo` para `.env` e preencher `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET`,
   `OAUTH_URL_RETORNO` e `SESSAO_SEGREDO` (segredo aleatório com pelo menos 32 caracteres).
   Não guardar nem partilhar os segredos no repositório.
3. Executar `npm install`, `npm test` e `npm start`. Sem credenciais OAuth, as funções anónimas
   continuam disponíveis; apenas o início de sessão responde que não está configurado.
4. Em produção, usar HTTPS e `NODE_ENV=production` para ativar o atributo `Secure` dos cookies.

## 2. Contrato e versão final

O OpenAPI foi atualizado para incluir `GET /v1/auth/github/inicio`,
`GET /v1/auth/github/retorno`, `GET /v1/sessao` e `DELETE /v1/sessao`; a base indicada para esta
entrega é `http://localhost:3000`. Os endpoints de autenticação e todas as respostas `/v1/` usam
`Cache-Control: no-store`, exceto `GET /v1/categorias`, que mantém o cache público de uma hora.
Os endpoints funcionais existentes mantêm os mesmos pedidos e respostas do sprint anterior.

A cache da interface passou a `interface-v2` para instalar também `autenticacao.js`. O service
worker nunca intercepta `/v1/`; os endpoints de sessão são network-only.

## 3. Consolidação — testes T1 a T7 e cenários 4.7 (a) a (i)

**Estado nesta cópia de trabalho: por executar na versão final.** As capturas copiadas de E2-03
documentam o sprint anterior e não são prova de repetição nesta versão. Não preencher observações
nem associar capturas antigas à entrega final. Repetir os casos T1–T7 do enunciado e registar o
resultado/captura de cada um abaixo; as definições dos testes T1–T7 devem ser transcritas do
enunciado da unidade curricular.

| Teste/cenário | Resultado nesta versão | Captura / observação |
|---|---|---|
| T1 | Por executar | |
| T2 | Por executar | |
| T3 | Por executar | |
| T4 | Por executar | |
| T5 | Por executar | |
| T6 | Por executar | |
| T7 | Por executar | |
| 4.7 (a) | Por repetir | |
| 4.7 (b) | Por repetir | |
| 4.7 (c) | Por repetir | |
| 4.7 (d) | Por repetir | |
| 4.7 (e) | Por repetir | |
| 4.7 (f) | Por repetir | |
| 4.7 (g) | Por repetir | |
| 4.7 (h) | Por repetir | |
| 4.7 (i) | Por repetir | |
| OAuth/PKCE: iniciar, callback, sessão e logout | Por testar com OAuth App configurada | |

## 4. Reflexão e entrega

**Reflexão do grupo:** completar com palavras do grupo, incluindo o que correu bem, limitações
observadas e o que seria melhorado. Não inventar resultados de testes.

**Lista antes da entrega:** configurar as credenciais localmente; executar `npm test`; repetir
T1–T7 e (a)–(i) na versão final e substituir/preencher as capturas; completar a reflexão; confirmar
o contrato contra o servidor final; e criar a tag `entrega-final` no repositório da entrega.
