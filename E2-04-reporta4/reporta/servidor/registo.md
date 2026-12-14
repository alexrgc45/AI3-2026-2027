# Registo — Reporta

## 0. Diagnóstico inicial (Sprint E2-01)

## Seccao 2 · Diagnostico inicial

- **(a) A Ana e o Bruno comunicam, sem rede e com dez minutos de diferenca, o mesmo buraco. A Ana sincroniza primeiro. O que deve acontecer quando o Bruno sincronizar? E se for a Ana a comunica-lo duas vezes?**
  Quando o Bruno sincronizar, o servidor deteta uma ocorrencia ativa (criada pela Ana) da mesma categoria (`buraco`) dentro do raio definido e funde automaticamente a comunicacao do Bruno nessa ocorrencia (`200 OK`, `resultado: "reforcada"`), incrementando `comunicacoes` para `2` e adicionando o Bruno aos participantes. Se for a propria Ana a comunica-lo duas vezes, o servidor verifica que o seu identificador ja consta nos participantes da ocorrencia, nao cria uma nova nem sobe o contador (mantem `comunicacoes = 1`) e responde `200 OK` com `resultado: "ja-comunicada"`.

- **(b) O GPS do telemovel indica uma precisao de 60 m e o raio da categoria buraco e 15 m. O que pode correr mal na detecao de duplicados, nos dois sentidos? Como deve a interface reagir?**
  Como o erro estimado do GPS (60 m) e superior ao raio da categoria (15 m), podem ocorrer falhas nos dois sentidos:
  - *Falso negativo:* dois cidadaos reportam o mesmo buraco, mas o desvio de 60 m afasta as coordenadas mais de 15 m entre si, criando duas ocorrencias distintas.
  - *Falso positivo:* dois buracos distintos na mesma rua ficam a menos de 15 m um do outro devido ao erro do GPS, fundindo problemas diferentes numa unica ocorrencia.
  - *Reacao da interface:* alertar o cidadao de que a precisao do GPS e pior que o raio da categoria e pedir-lhe para ajustar o pino manualmente no mapa (ou aproximar-se mais do local se estiver sem mapa).

- **(c) O Rui comunica um semaforo sem rede. Quando a comunicacao chega ao servidor, e fundida na ocorrencia 87. O que tem o dispositivo do Rui de fazer ao registo local, que nunca teve um id do servidor?**
  Numa unica transacao atomica no IndexedDB (`confirmarPendente`): (1) remover o registo da loja `pendentes`; (2) inserir na loja `minhas` a ligacao entre o `idLocal` e `ocorrenciaId: 87` (`resultado: "reforcada"`); e (3) guardar/atualizar o objeto da ocorrencia `87` na loja `ocorrencias` para a interface mostrar o numero oficial e contador atualizados sem recarregar.

- **(d) Porque nao basta o cliente perguntar `GET /v1/ocorrencias/semelhantes` antes de criar? De dois exemplos em que essa verificacao nao evita o duplicado.**
  Porque o cliente nao conhece o estado global do servidor no instante exato do envio. Exemplos: (1) comunicacao feita sem rede (ou com *timeout* de 3 s), em que o cliente nao consulta `/semelhantes` e outro cidadao cria a ocorrencia antes da sincronizacao; (2) dois cidadaos submetem o mesmo problema no mesmo instante, ambos recebem lista vazia antes de qualquer um gravar e sem verificacao autoritativa no servidor nasceriam dois registos.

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

### Antes de avancar (4.1)

- **Que identifica o cidadao em cada pedido protegido, com e sem OAuth?**
  Sem OAuth, o cidadao e identificado pelo cabecalho `X-Cidadao` (UUID gerado pelo dispositivo na primeira utilizacao e guardado no IndexedDB). Com OAuth, apos o login, e identificado pelo cookie de sessao `HttpOnly` emitido pelo servidor.

- **Pode uma resposta de `GET /v1/ocorrencias/semelhantes` ser servida da Cache API? Porque?**
  Nao. Servir uma resposta em cache mostraria dados desatualizados, impedindo a detecao de ocorrencias acabadas de criar por outros cidadaos ou sugerindo ocorrencias ja resolvidas.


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

**Testes T1–T7 executados na versão final com MongoDB em memória em 14-12-2026.** As respostas
abaixo foram obtidas por `curl` contra `http://localhost:3000`. Os identificadores gerados para
esta execução são mantidos para poder conferir os resultados e a ordem das versões.

### Resultados detalhados de T1–T7

| Teste | Pedido executado | Resultado observado |
|---|---|---|
| T1 | Ana comunicou um buraco em `(40.2810, -7.5040)` com a chave `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`. | `201 Created`, `Location: /v1/ocorrencias/e1d56b83-7bf5-4f71-8c6b-11afc383a573`; `resultado: criada`; `comunicacoes: 1`; `versao: 1`. |
| T2 | Bruno comunicou o mesmo buraco a cerca de 8 m da ocorrência de T1, com `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`. | `200 OK`, mesmo `Location` de T1; `resultado: reforcada`; `comunicacoes: 2`; `versao: 2`. |
| T3 | Bruno repetiu a comunicação com outra chave (`cccccccc-cccc-4ccc-8ccc-cccccccccccc`). | `200 OK`, mesmo `Location`; `resultado: ja-comunicada`; `comunicacoes: 2`; a versão manteve-se em `2`. |
| T4 | Carla comunicou um `semaforo` a cerca de 8 m da ocorrência de T1. | `201 Created`, `Location: /v1/ocorrencias/b7fbd6bf-439a-47af-9616-2d4299838a62`; `resultado: criada`; nova ocorrência e `comunicacoes: 1`. |
| T5 | Bruno repetiu T2 com a mesma `Idempotency-Key`; depois reutilizou essa chave com outra descrição. | A repetição deu `200 OK`, `Idempotent-Replayed: true`, `resultado: reforcada`, `comunicacoes: 2` e devolveu o mesmo `Location`. A segunda descrição deu `409 Conflict` e a mensagem «Idempotency-Key reutilizada com um corpo de pedido diferente.» |
| T6 | A ocorrência de T1 passou a `resolvida`; Carla tentou reforçá-la. | O `PATCH` deu `200 OK`, com `estado: resolvida` e `versao: 5`. O `POST .../reforcos` deu `410 Gone` com «A ocorrencia ja se encontra resolvida.» |
| T7 | Bruno pediu alterações desde `0` e depois com o cursor devolvido. | A primeira resposta deu `200 OK`, incluiu a ocorrência de T1 com `estado: resolvida`, `comunicacoes: 2` e `versao: 5`, e `cursor: 6`. A segunda deu `200 OK`, `alteracoes: []` e `cursor: 6`. |

| Teste/cenário | Resultado nesta versão | Captura / observação |
|---|---|---|
| T1 | Executado com sucesso | Resposta `201`, ocorrência `e1d56b83-7bf5-4f71-8c6b-11afc383a573`, `comunicacoes: 1`. |
| T2 | Executado com sucesso | Resposta `200`, `reforcada`, mesmo `Location`, `comunicacoes: 2`. |
| T3 | Executado com sucesso | Resposta `200`, `ja-comunicada`, `comunicacoes: 2`. |
| T4 | Executado com sucesso | Resposta `201`, nova ocorrência `semaforo`, `b7fbd6bf-439a-47af-9616-2d4299838a62`. |
| T5 | Executado com sucesso | Repetição: `Idempotent-Replayed: true`; corpo alterado: `409`. |
| T6 | Executado com sucesso | `PATCH` para `resolvida`; reforço de Carla: `410`. |
| T7 | Executado com sucesso | Primeira consulta incluiu a ocorrência de T1 e devolveu cursor `6`; segunda consulta devolveu lista vazia. |
- **(a) Instalacao PWA e criacao offline (Chrome):** A aplicacao instalou-se como janela autonoma (`display: standalone`). Em modo aviao, o formulario permitiu submeter um buraco com fotografia comprimida (<= 300 KB) e coordenadas GPS, ficando registado na lista como `Por enviar (0 tentativas)` (ver captura `cenario-a.png`).
- **(b) Sincronizacao com a aplicacao fechada:** Com a janela da PWA completamente fechada e sem separadores abertos, ao restabelecer a ligacao a rede o evento `sync` (`sincronizar-reporta`) executou no Service Worker e criou a ocorrencia no servidor, confirmada via `GET /v1/ocorrencias`.
- **(c) Candidata semelhante e «E esta» (Firefox):** Com outro identificador de dispositivo e com rede, ao comunicar um buraco nas mesmas coordenadas surgiu o painel de candidatas com a ocorrencia criada em (a). Ao selecionar «E esta», o contador subiu para `2 comunicacoes` (ver captura `cenario-c.png`).
- **(d) Fusao automatica offline e IndexedDB:** Sem rede, a comunicacao nao consultou `/semelhantes` e ficou na fila `pendentes`. Ao voltar a ligacao, o servidor detetou a ocorrencia existente dentro do raio de 15 m e fundiu-a (`200 OK`, `resultado: "reforcada"`), passando a lista a mostrar `Juntada a n.o ... (3 comunicacoes)` e o registo na loja `minhas` do IndexedDB a apontar para o `ocorrenciaId` existente (ver captura `cenario-d.png`).
- **(e) Recusar candidata com «E outra»:** Perante a candidata sugerida com rede, ao clicar em «E outra» o cliente enviou o ID rejeitado em `recusadas` e o servidor criou uma nova ocorrencia independente com `1 comunicacao`.
- **(f) Perda de resposta (`SIMULAR_PERDA_RESPOSTA=1`):** No separador Network observou-se o primeiro `POST .../reforcos` falhar sem resposta HTTP e a repeticao automatica seguinte receber `200 OK` com o cabecalho `Idempotent-Replayed: true`, incrementando o contador apenas uma vez.
- **(g) Falhas `503` e backoff no Firefox (`SIMULAR_503=3`):** O servidor rejeitou as primeiras 3 tentativas com `503 Service Unavailable`. No registo de diagnostico observaram-se esperas crescentes entre tentativas (~1 s, ~2 s e ~4 s com variacao aleatoria de +-30%, coerentes com `tempoDeEspera(falhas)`), concluindo com sucesso na 4.a tentativa.
- **(h) Atualizacao de estado por `PATCH` sem recarregar:** Apos alterar o estado para `resolvida` via `PATCH /v1/admin/ocorrencias/:id`, o pull incremental (`GET /v1/ocorrencias/alteracoes`) atualizou o estado visivel na lista para `Estado: resolvida` sem recarregar a pagina.
- **(i) Reforco offline de ocorrencia ja resolvida (`410`):** Ao sincronizar um reforco criado offline sobre uma ocorrencia entretanto resolvida, o servidor respondeu `410 Gone`. A pendente foi marcada com erro `[410]` sem bloquear o resto da fila, apresentando os botoes «Comunicar como nova ocorrencia» e «Descartar».
- **(j) Reforco com a mesma conta OAuth em dois browsers:** Autenticado com a mesma conta GitHub no Chrome e no Firefox, o primeiro reforco incrementou o contador em 1 unidade (`201 Created`) e o segundo recebeu `200 OK` (`resultado: "ja-comunicada"`), mantendo o contador inalterado.

### Persistencia de armazenamento (`navigator.storage.persist()`) e CA1

- **Resultado observado no arranque:**
  - **Google Chrome:** `false` quando aberta apenas num separador normal (sem dialogo ao utilizador, por criterio automatico do browser); passou a `true` apos instalar a PWA (`display: standalone`).
  - **Mozilla Firefox:** apresentou um pedido explicito de permissao ao utilizador; devolveu `false` antes da autorizacao e `true` apos clicar em «Permitir» (mantendo `true` nos arranques seguintes).
- **Relacao com o CA1:**
  - Quando a origem esta em modo *best-effort* (`false`), o browser pode apagar automaticamente o IndexedDB e a Cache API se o disco ficar sem espaco, perdendo-se as comunicacoes na fila `pendentes` e o UUID do dispositivo.
  - O `navigator.storage.persist()` solicita ao browser que proteja os dados da origem contra limpeza automatica por pressao de armazenamento. Contudo, nao resolve o problema por completo porque o pedido pode ser recusado pelo browser ou pelo utilizador e, mesmo quando concedido (`true`), nao impede a perda de dados se o utilizador limpar manualmente os dados do site, navegar em janela privada ou desinstalar o browser.

  ### Revisao de interface mobile e acessibilidade (Lighthouse)

- Validada a interface em vista movel (`390x844` / `440x956`) sem *scroll* horizontal, com `<label>` associados a todos os campos, estados distinguiveis por texto, simbolo e estilo de contorno (nao apenas cor), contorno de foco visivel (`:focus-visible`) e navegacao completa por teclado (`Tab`).
- Corrigidos os racios de contraste no `estilos.css`, atingindo **100/100 em Acessibilidade** e **100/100 em Boas Praticas** na auditoria Mobile do Lighthouse.

### Justificacao dos raios de detecao de duplicados

- **`semaforo` (40 m):** Cobre a area completa de um cruzamento rodoviario, fundindo reportes feitos por cidadaos em esquinas opostas da mesma intersecao.
- **`iluminacao` (20 m) e `sinalizacao` (20 m):** Compensam o desvio tipico do GPS urbano junto a fachadas e passeios, mantendo a correspondencia ao mesmo poste ou sinal.
- **`buraco` (15 m):** Problema pontual no pavimento; um raio mais apertado evita fundir buracos distintos na mesma rua a poucas dezenas de metros.
- **`outro` (10 m):** Raio conservador para evitar agrupar problemas heterogeneos numa mesma zona.

## 4. Reflexão e entrega

## Reflexao (Etapa 4.8)

### 1. Distinguir semaforos distintos no mesmo cruzamento (raio de 40 m) sem trabalho extra
- **Informacao adicional sem intervencao do cidadao:**
  - **Direcao/orientacao da camara e do dispositivo (`DeviceOrientation` / bussola / metadados EXIF):** permite saber para que lado do cruzamento o telemovel apontava quando a fotografia foi tirada ou o reporte submetido, distinguindo semaforos em aproximacoes opostas.
  - **Vetores de movimento recentes (`heading` do GPS):** indica o sentido de marcha em que o cidadao circulava antes de parar, identificando o braco do cruzamento afetado.
  - **Similaridade semantica automatica da descricao e imagem:** comparar palavras-chave na descricao (ex.: *"apagado"* vs. *"luz vermelha encravada"*) ou *embeddings* visuais da fotografia para sinalizar ao servidor que sao anomalias distintas, mesmo dentro do raio de 40 m.
  - **Base de cadastro municipal de ativos (postes/semaforos):** associar automaticamente a coordenada ao identificador do poste mais proximo na direcao da visao.

### 2. O contador `comunicacoes`, distorcoes, mitigacao e impacto do OAuth
- **Mede a urgencia?** Nao. O contador `comunicacoes` mede apenas a **visibilidade ou frequencia de reporte** de um problema (quantos cidadãos passaram pelo local e o reportaram), nao a sua gravidade nem o risco para a seguranca (um buraco pequeno numa avenida movimentada tera dezenas de comunicacoes, enquanto um cabo eletrico caido numa rua secundaria pode ter apenas uma).
- **Distorcoes e formas de mitigacao:**
  - *Zonas com mais transito / densidade populacional:* arterias principais acumulam muito mais reforcos do que zonas residenciais ou rurais. **Mitigacao:** ponderar a prioridade combinando o peso da categoria (gravidade intrinseca) com a densidade de passagem da via, em vez de ordenar apenas pelo numero bruto de comunicacoes.
  - *Identificadores anonimos falsos (Sybil / spam):* sem autenticacao, qualquer pessoa pode limpar o IndexedDB do browser, abrir janelas anonimas ou enviar pedidos `curl` com diferentes UUIDs no cabecalho `X-Cidadao` para inflacionar artificialmente o contador. **Mitigacao:** limitar a taxa de pedidos por IP (*rate limiting*), exigir prova de trabalho (*CAPTCHA*) em reforcos repetidos da mesma rede ou exigir autenticacao forte.
- **O que muda com OAuth:** Como observado no cenario (j), com OAuth a identidade passa a estar ligada a uma conta real verificada (`github:<id>` / `google:<id>`) em vez de um UUID descartavel gerado localmente. O mesmo cidadao deixa de conseguir reforcar a mesma ocorrencia varias vezes usando browsers ou dispositivos diferentes, eliminando a manipulacao trivial do contador por limpeza de armazenamento local.

### 3. Persistencia de chaves de idempotencia (`ChaveIdempotencia` e indice TTL no MongoDB)
- **O que acontecia em memoria se o servidor reiniciasse:** No ensaio (f) (`SIMULAR_PERDA_RESPOSTA=1`), a segunda tentativa do Service Worker so nao duplicou o registo porque o mapa de chaves estava em memoria no mesmo processo. Se o servidor reiniciasse entre a primeira tentativa (ja gravada) e a repeticao do cliente, a tabela em memoria desaparecia: o servidor tratava a repeticao como um pedido novo e, caso o cidadao tivesse escolhido «E outra» (ou em pedidos sem fusao automatica), criava uma ocorrencia duplicada.
- **O que mudou com a colecao `ChaveIdempotencia` e o indice TTL:** Ao persistir cada `Idempotency-Key` (juntamente com o `cidadao`, *hash* do pedido e resposta original) na colecao `ChaveIdempotencia` do MongoDB, o registo sobrevive a reinicios do servidor Node.js. O indice **TTL (*Time-To-Live*)** no campo de criacao/expiracao elimina automaticamente as chaves antigas apos a janela definida (por exemplo, 24 horas), evitando que a colecao cresca indefinidamente.
- **O que acontece se a segunda tentativa chegar depois de a chave expirar:** Como o documento ja foi removido pelo indice TTL, o servidor deixa de reconhecer o pedido como repeticao idempotente (`Idempotent-Replayed` nao ocorre) e processa-o como um novo pedido:
  - Se for um **reforco** ou uma **criacao sem «E outra»** para um problema ainda aberto, a verificacao de participantes e a fusao espacial no servidor continuam a impedir a duplicacao (devolvendo `ja-comunicada` ou `reforcada`).
  - Se o cidadao tiver recusado a candidata («E outra») ou se a ocorrencia original ja tiver sido resolvida entretanto, nasce uma nova ocorrencia.

### 4. Dados pessoais recolhidos e medidas exigidas pelo RGPD
- **Dados pessoais recolhidos pelo Reporta:**
  - **Fotografias:** podem captar rostos de transeuntes, matriculas de veiculos ou fachadas de habitacoes privadas.
  - **Localizacao GPS e historico de comunicacoes:** cruzados com o identificador do cidadao, permitem inferir rotinas, locais de residencia ou percursos diarios.
  - **Conta OAuth e identificadores tecnicos:** identificador unico do fornecedor (`github:<id>` / `google:<id>`), nome/email associados a conta, cookie de sessao, UUID `X-Cidadao` e enderecos IP nos registos HTTP.
- **Medidas exigidas pelo RGPD:**
  - **Base de licitude e transparencia (arts. 6.º e 13.º):** informar claramente o cidadao (politica de privacidade no arranque) sobre a finalidade de gestao da via publica, o responsavel pelo tratamento e o prazo de conservacao.
  - **Minimizacao de dados e privacidade desde a concecao (arts. 5.º e 25.º):** pedir apenas os campos estritamente necessarios do perfil OAuth (apenas o ID imutavel, descartando email ou nome completo se nao forem usados), remover metadados EXIF das fotografias (como ja acontece ao re-codificar em `<canvas>`) e desfocar automaticamente rostos e matriculas antes de publicar imagens.
  - **Limitacao da conservacao e direitos dos titulares (arts. 15.º a 17.º):** anonimizar ou apagar a ligacao entre o identificador do cidadao e as ocorrencias apos a sua resolucao, e disponibilizar mecanismos para o cidadao exportar ou apagar os seus dados e revogar a sessao.

## Entrega (Secção 6) · Como arrancar o servidor do zero

### 1. Obter a base de dados MongoDB e configurar `MONGODB_URI`
- **MongoDB local (Docker ou serviço instalado):**
  - Arrancar uma instância local na porta `27017` (por exemplo: `docker run -d --name reporta-mongo -p 27017:27017 mongo:7`).
  - Preencher no `.env`: `MONGODB_URI=mongodb://127.0.0.1:27017/reporta`
- **MongoDB alojado (MongoDB Atlas):**
  - Criar um cluster gratuito (*M0 Free*) no MongoDB Atlas, criar um utilizador de base de dados e autorizar o acesso de rede (*Network Access*).
  - Copiar a *connection string* e preencher no `.env`: `MONGODB_URI=mongodb+srv://<utilizador>:<password>@<cluster>.mongodb.net/reporta`

### 2. Passos para arrancar o servidor
1. Entrar na pasta `servidor/` do repositório clonado:
   ```bash
   cd servidor
   ```
2. Criar o ficheiro `.env` a partir do modelo e preencher as variáveis (`MONGODB_URI` e `ADMIN_TOKEN`):
   ```bash
   cp .env.exemplo .env
   ```
3. Instalar as dependências e arrancar o servidor:
   ```bash
   npm install
   node --env-file=.env servidor.js
   ```
4. Aceder à aplicação em `http://localhost:3000`.

### 3. Vídeo de demonstração (cenários b e d)

- **Localização do vídeo (até 3 minutos):** `E2-04-reporta4/reporta/servidor/capturas/demonstracao_reporta.mov`
- **Cenários demonstrados no vídeo:**
  - **(b)** Criação de ocorrência offline no Chrome, fecho total da aplicação (`Cmd + Q`) e sincronização automática em segundo plano (*Background Sync*) ao restabelecer a ligação.
  - **(d)** Submissão offline no segundo browser (Firefox) nas coordenadas `(2, 2)` e fusão automática na ocorrência existente ao sincronizar, com atualização do registo local na loja `minhas` do IndexedDB.
