# Registo do Projeto — Reporta

## Seccao 2 · Diagnostico inicial

- **(a) A Ana e o Bruno comunicam, sem rede e com dez minutos de diferenca, o mesmo buraco. A Ana sincroniza primeiro. O que deve acontecer quando o Bruno sincronizar? E se for a Ana a comunica-lo duas vezes?**
  Quando o Bruno sincronizar, o servidor verifica que ja existe uma ocorrencia ativa (criada pela Ana) da mesma categoria (`buraco`) dentro do raio definido e funde automaticamente a comunicacao do Bruno nessa ocorrencia (`200 OK`, `resultado: "reforcada"`), incrementando o contador de `comunicacoes` para `2` e registando o Bruno nos participantes. Se for a propria Ana a comunica-lo duas vezes, o servidor deteta que o seu identificador (`X-Cidadao`) ja faz parte dos participantes daquela ocorrencia, pelo que nao cria uma nova nem sobe o contador (mantem `comunicacoes = 1`), respondendo `200 OK` com `resultado: "ja-comunicada"`.

- **(b) O GPS do telemovel indica uma precisao de 60 m e o raio da categoria buraco e 15 m. O que pode correr mal na detecao de duplicados, nos dois sentidos? Como deve a interface reagir?**
  Como o erro estimado do GPS (60 m) e quatro vezes maior do que o raio da categoria (15 m), a detecao pode falhar nos dois sentidos:
  - *Falso negativo (duplicado nao detetado):* dois cidadaos reportam o mesmo buraco, mas o desvio de 60 m coloca as coordenadas a mais de 15 m entre si, levando o sistema a criar duas ocorrencias distintas para o mesmo problema.
  - *Falso positivo (fusao indevida):* dois buracos diferentes na mesma rua (separados por 50 m) ficam a menos de 15 m um do outro devido ao erro do GPS, fazendo o sistema fundir problemas distintos numa unica ocorrencia.
  - *Reacao da interface:* a pagina deve alertar o cidadao de que a precisao atual do GPS e pior do que o raio da categoria e pedir-lhe para ajustar o ponto exato clicando no mapa antes de submeter (ou, sem ligacao ao mapa, sugerir aproximar-se mais do local ou aguardar melhor sinal).

- **(c) O Rui comunica um semaforo sem rede. Quando a comunicacao chega ao servidor, e fundida na ocorrencia 87. O que tem o dispositivo do Rui de fazer ao registo local, que nunca teve um id do servidor?**
  Numa unica transacao atomica no IndexedDB, o dispositivo do Rui tem de: (1) remover a comunicacao da fila de saida `pendentes`; (2) gravar a confirmacao na loja `minhas` ligando o identificador local (`idLocal`) ao identificador oficial do servidor (`ocorrenciaId: 87`, com `resultado: "reforcada"`); e (3) guardar ou atualizar o objeto da ocorrencia `87` na loja `ocorrencias` para que a vista «As minhas comunicacoes» passe a exibir o numero oficial e o estado atual sem recarregar a pagina.

- **(d) Porque nao basta o cliente perguntar `GET /v1/ocorrencias/semelhantes` antes de criar? De dois exemplos em que essa verificacao nao evita o duplicado.**
  Porque o cliente nunca tem garantia de conhecer o estado global atualizado do servidor no instante em que o pedido de criacao e processado. Dois exemplos:
  1. *Comunicacao offline:* sem ligacao a rede, a consulta `/semelhantes` falha ou e saltada e a comunicacao fica guardada localmente; quando a rede volta e a fila sincroniza, outro cidadao ja pode ter comunicado o mesmo problema.
  2. *Pedidos simultaneos ou timeout:* dois cidadaos submetem o mesmo buraco quase ao mesmo tempo (ou o pedido `/semelhantes` excede o tempo limite de 3 segundos); ambos recebem uma lista vazia antes de qualquer um gravar, e sem a verificacao autoritativa no servidor seriam criadas duas ocorrencias duplicadas.

---

### 4.1.2 · Estrategia de cache e sincronizacao

| Pedido | Cache-Control | Quem o faz (pagina / SW) | Funciona sem rede? | Pode ser repetido sem efeitos adicionais? |
| :--- | :--- | :--- | :--- | :--- |
| `GET /v1/categorias` | `public, max-age=3600` | Pagina | Sim (usa a copia guardada em IndexedDB `meta`) | Sim |
| `GET /v1/ocorrencias/semelhantes` | `no-store` | Pagina | Nao (se falhar ou exceder 3 s, grava sem verificar candidatas) | Sim |
| `GET /v1/ocorrencias?bbox=` | `no-store` | Pagina | Parcialmente (mostra o que ja esta em IndexedDB, sem carregar novas areas) | Sim |
| `POST /v1/ocorrencias` sem `Idempotency-Key` | `no-store` | (nao usado pela PWA) | Nao | Nao (pode criar ocorrencias duplicadas se a resposta se perder) |
| `POST /v1/ocorrencias` com `Idempotency-Key` | `no-store` | Service Worker (`executarSincronizacao`) | Sim (fica na fila `pendentes` e e enviado quando ha rede) | Sim (a `Idempotency-Key` devolve a resposta original sem duplicar) |
| `POST /v1/ocorrencias/{id}/reforcos` com `Idempotency-Key` | `no-store` | Service Worker (`executarSincronizacao`) | Sim (fica na fila `pendentes` e e enviado quando ha rede) | Sim (a `Idempotency-Key` e o ID do cidadao impedem duplicacao) |
| `GET /v1/ocorrencias/alteracoes` | `no-store` | Service Worker (`executarSincronizacao`) | Nao (corre apos esvaziar a fila quando ha rede) | Sim |

### Antes de avancar (4.1)

- **Que identifica o cidadao em cada pedido protegido, com e sem OAuth?**
  Sem OAuth, o cidadao e identificado pelo cabecalho `X-Cidadao`, que transporta um UUID gerado pelo dispositivo na primeira utilizacao e guardado no IndexedDB. Com OAuth, apos o servidor trocar o codigo de autorizacao durante o login, passa a ser identificado pelo cookie de sessao `HttpOnly`.

- **Pode uma resposta de `GET /v1/ocorrencias/semelhantes` ser servida da Cache API? Porque?**
  Nao. Servir uma resposta em cache mostraria dados desatualizados, impedindo a detecao de ocorrencias recentes ou mostrando problemas ja resolvidos.

---

## Evidencia do sprint 4.2 - servidor Reporta

Os dados sao guardados em memoria num `Map` e no ficheiro `servidor/dados.json`, excluido pelo `.gitignore`. Nao foi criada qualquer base de dados nem adicionada uma dependencia de persistencia.

### Comandos e respostas de aceite

1. **Categorias**

```powershell
curl.exe -s http://localhost:3102/v1/categorias
```

Resposta: lista HTTP 200 com `buraco` (15 m), `iluminacao` (30 m), `lixo` (20 m), `semaforo` (25 m) e `sinalizacao` (20 m). Os raios nao foram alterados.

2. **Criacao e UUID**

```powershell
$body=@{categoria='buraco';descricao='Buraco profundo junto ao cruzamento';localizacao=@{lat=40.281;lng=-7.504;precisao=8};fotografia='data:image/jpeg;base64,/9j/4AAQSkZJRg=='}|ConvertTo-Json -Depth 5
Invoke-RestMethod -Uri 'http://localhost:3102/v1/ocorrencias' -Method Post -ContentType 'application/json' -Headers @{'X-Cidadao'= '11111111-1111-4111-8111-111111111111';'Idempotency-Key'= '22222222-2222-4222-8222-222222222222'} -Body $body
```

Resposta HTTP: `201`. Resultado `"criada"`, `comunicacoes: 1`, `estado: "aberta"`, `versao: 1` e um `id` gerado por `crypto.randomUUID()`, por exemplo `00756935-c66f-4b36-9998-d74942e1157f`.

3. **Replay idempotente**

Reexecutar o mesmo pedido, com o mesmo cidadao, chave e corpo:

Resposta HTTP: `200`. Resultado `"criada"`, cabecalho `Idempotent-Replayed: true`, o mesmo identificador e sem criar outra ocorrencia.

4. **Reforco automatico e repeticao do cidadao**

```powershell
$body=@{categoria='buraco';descricao='Mesmo buraco junto ao cruzamento';localizacao=@{lat=40.2811;lng=-7.5041;precisao=8}}|ConvertTo-Json -Depth 5
Invoke-RestMethod -Uri 'http://localhost:3102/v1/ocorrencias' -Method Post -ContentType 'application/json' -Headers @{'X-Cidadao'= '33333333-3333-4333-8333-333333333333';'Idempotency-Key'= '66666666-6666-4666-8666-666666666666'} -Body $body
```

Resposta HTTP: `200`, resultado `"reforcada"` e `comunicacoes: 2`. Repetir com o mesmo cidadao e chave diferente devolve `200`, resultado `"ja-comunicada"` e mantem `comunicacoes: 2`.

5. **Conflito de idempotencia**

Usar a chave `22222222-2222-4222-8222-222222222222` com um corpo diferente devolve HTTP `409` e:

```json
{"erro":"Idempotency-Key reutilizada com um corpo de pedido diferente."}
```

6. **Reforco direto e estado administrativo**

```powershell
Invoke-RestMethod -Uri 'http://localhost:3102/v1/ocorrencias/00756935-c66f-4b36-9998-d74942e1157f/reforcos' -Method Post -ContentType 'application/json' -Headers @{'X-Cidadao'= '77777777-7777-4777-8777-777777777777';'Idempotency-Key'= '88888888-8888-4888-8888-888888888888'} -Body (@{comentario='Estrada continua danificada'}|ConvertTo-Json)
Invoke-RestMethod -Uri 'http://localhost:3102/v1/admin/ocorrencias/00756935-c66f-4b36-9998-d74942e1157f' -Method Patch -ContentType 'application/json' -Headers @{'X-Admin-Token'= 'segredo-admin-reporta'} -Body (@{estado='resolvida'}|ConvertTo-Json)
```

O reforco direto devolveu `201`, resultado `"reforcada"` e `comunicacoes: 3`. A alteracao devolveu `estado: "resolvida"` e `versao: 4`. Um reforco posterior devolveu HTTP `410`:

```json
{"erro":"A ocorrencia ja se encontra resolvida."}
```

7. **Leituras, fotografia e cursor**

```powershell
curl.exe -s 'http://localhost:3102/v1/ocorrencias/semelhantes?categoria=buraco&lat=40.281&lng=-7.504'
curl.exe -s 'http://localhost:3102/v1/ocorrencias?bbox=-7.52,40.27,-7.49,40.29'
curl.exe -s 'http://localhost:3102/v1/ocorrencias/alteracoes?desde=0'
curl.exe -i 'http://localhost:3102/v1/ocorrencias/00756935-c66f-4b36-9998-d74942e1157f/fotografia'
```

Os resultados validaram candidatas ordenadas por distancia, exclusao das resolvidas do mapa e da procura, alteracoes somente do cidadao e fotografia `image/jpeg`. As respostas da API usam `Cache-Control: no-store`, exceto categorias, que usam `public, max-age=3600`.

8. **Falha 503**

Com `SIMULAR_503=1`, uma chamada protegida devolveu HTTP `503`, `Retry-After: 2` e:

```json
{"erro":"Servidor temporariamente indisponivel."}
```

9. **Perda da primeira resposta**

Com `SIMULAR_PERDA_RESPOSTA=1`, a primeira resposta bem-sucedida foi fechada depois de o pedido ser persistido em memoria e no JSON. Ao repetir a mesma chave e o mesmo corpo, o servidor devolveu a ocorrencia guardada, sem criar outra.

### Antes de avancar (4.2)

- A idempotencia e exclusiva por cidadao e `Idempotency-Key`; uma chave nao pode ser reutilizada por dois cidadaos nem com dois corpos diferentes.
- O servidor guarda somente pedidos bem-sucedidos, com TTL de 24 horas.
- Em caso de timeout, a repeticao executa o replay original e nao incrementa versao, comunicacoes ou estado outra vez.
- Se o cliente recebe 503, deve aplicar `Retry-After: 2` e repetir com a mesma chave.
- A chave e o corpo canonico sao persistidos no JSON; reiniciar o servidor nao elimina uma resposta idempotente ainda dentro do TTL.

## Interface Web

A pagina `servidor/public/index.html` disponibiliza os fluxos da API do Reporta:

- carrega categorias e os respetivos raios;
- recolhe coordenadas do browser ou aceita latitude e longitude introduzidas manualmente;
- consulta ocorrencias semelhantes antes do envio e permite excluir explicitamente sugestoes;
- cria ocorrencias com descricao e fotografia JPEG opcional ate 300 KB;
- lista ocorrencias ativas na area indicada, permite reforca-las com comentario opcional e consultar as fotografias;
- consulta as alteracoes do cidadao a partir de um cursor guardado no browser;
- permite alterar o estado de uma ocorrencia com o token de administrador.

O identificador do cidadao e guardado em `localStorage`. O envio usa uma chave de idempotencia que e reutilizada se o pedido falhar e o utilizador repetir o mesmo conteudo. O token de administrador nao e guardado. A interface precisa de ligacao ao servidor para executar estes pedidos; a fila de submissao offline ainda nao esta implementada.