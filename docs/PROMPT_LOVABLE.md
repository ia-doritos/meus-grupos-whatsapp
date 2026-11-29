# App "Meus Grupos": prompts para a Lovable

Este arquivo tem 3 partes:
- **Parte A** é para você ler antes de começar.
- **Parte B** são os prompts para colar na Lovable, um de cada vez.
- **Parte C** é a especificação do "conector de WhatsApp", que roda fora da Lovable.

---

## PARTE A: leia antes (não cole na Lovable)

### Por que são duas peças
A Lovable cria o site (telas) e o backend dele (Supabase). Mas a conexão com o WhatsApp, feita pela biblioteca Baileys, precisa ficar **aberta o tempo todo**. As funções do Supabase vivem poucos segundos e não seguram essa conexão. Por isso o sistema tem duas peças:

```
[Pessoa no celular/computador]
        │  (só fala com o site)
        ▼
[App Lovable: telas + Supabase (login, banco, Edge Functions)]
        │  (chamadas protegidas por token secreto)
        ▼
[Conector WhatsApp: Node.js + Baileys, rodando 24h em Railway/Render/Fly]
        │
        ▼
     WhatsApp
```

- O **Conector** reaproveita o código que já testamos (login, extração, LID, nomes, retry). Ele fica hospedado num serviço que roda Node o tempo todo e tem disco persistente para guardar as conexões. A especificação está na Parte C.
- O **navegador nunca fala direto com o Conector**. Ele fala com as Edge Functions do Supabase, e só elas guardam o token secreto.
- Alternativa ao Conector próprio: a **Evolution API** (open source, também baseada em Baileys), que você hospeda do mesmo jeito. Ela poupa o desenvolvimento do Conector, mas você perde o tratamento de LID, nomes e lotes que já testamos. Se escolher esse caminho, adapte as Edge Functions à documentação atual dela; não use endpoints de memória.

### O que aprendemos na versão de terminal (e como o app resolve)

| O que deu errado ou exigiu cuidado | Como o app trata |
|---|---|
| A máquina não tinha Node; o PowerShell bloqueou o `npm` | A pessoa não instala nada: tudo roda no navegador e no servidor |
| O QR do terminal era difícil de ler; no celular não dá para escanear a própria tela | **Código de pareamento** (8 letras) como opção principal no celular; QR grande no computador |
| O projeto estava no OneDrive (a sessão ia parar na nuvem da empresa) | A sessão fica só no Conector, criptografada, e é apagada ao desconectar |
| Os nomes da agenda só chegam uma vez, logo após conectar | O Conector espera a sincronização (até 2 min) antes de liberar a extração e guarda os nomes |
| Participantes vêm como LID (sem número) | Resolve pelo grupo, pelos contatos e pela tabela local; o que não resolver vai para "Sem número visível", nunca é descartado |
| Nome de grupo com " \| " quebrava a lista de grupos | Separador " ; " e, no banco, os grupos ficam numa lista estruturada (array), não em texto |
| Dois grupos com o mesmo nome se misturavam | Usar sempre o **id** do grupo; no nome exibido, acrescentar o final do id quando houver repetição |
| Número próprio aparecia na lista | Excluído da lista única |
| Excel mostrava número como 5,52E+12 | Na planilha, números gravados como texto |
| A conta conectada não era a da pessoa | Tela de consentimento: "Este WhatsApp é meu ou tenho autorização" |
| Arquivos com números de terceiros foram enviados para o chat | Os dados ficam só na conta da pessoa (RLS), com botão "Apagar meus dados" e apagamento automático |

### Riscos que o app precisa deixar claros
- **Uso não oficial.** O WhatsApp pode restringir ou banir o número. A conexão sai de um servidor (IP de datacenter), o que aumenta esse risco; criar grupos e adicionar muita gente aumenta mais.
- **LGPD.** O app trata números de terceiros. É preciso ter política de privacidade, finalidade clara, apagamento e acesso só do dono.
- **A sessão do WhatsApp equivale à senha da conta.** Guarde criptografada, nunca em logs, e apague ao desconectar.

### Ordem recomendada
1. Suba o Conector (Parte C) e anote a URL e o token.
2. Cole o **Prompt 1** na Lovable e teste a conexão e a extração.
3. Só depois cole o **Prompt 2** (criar grupo).
4. Por último, cole o **Prompt 3** (revisão de acessibilidade e segurança).

---

## PARTE B: prompts para colar na Lovable

### PROMPT 1: app de conexão e extração

```text
Crie um aplicativo web em português do Brasil chamado "Meus Grupos". Ele permite que qualquer pessoa, inclusive alguém de 80 anos que nunca usou tecnologia além do WhatsApp, conecte o próprio WhatsApp, extraia os participantes dos seus grupos e baixe uma planilha organizada. Use React + Tailwind + Supabase (Auth, Postgres com RLS e Edge Functions).

## 1. Arquitetura (importante)
- A conexão com o WhatsApp NÃO roda no Supabase. Ela roda num serviço externo chamado "Conector", que já existe e expõe uma API HTTP (contrato abaixo).
- O navegador NUNCA chama o Conector diretamente. Crie Edge Functions que chamam o Conector usando os secrets WORKER_URL e WORKER_TOKEN (cabeçalho "Authorization: Bearer <WORKER_TOKEN>"). Cada Edge Function valida o usuário logado e só acessa a conexão daquele usuário.
- Antes de cada etapa, faça uma verificação: chame GET /health do Conector. Se ele não responder, mostre uma tela amigável ("O serviço está fora do ar agora. Tente de novo em alguns minutos.") com o botão "Tentar de novo". Nunca mostre erro técnico.

## 2. Contrato do Conector (use exatamente estes endpoints)
- GET  /health → { ok: true, version }
- POST /sessions  body { userId } → { sessionId }
- POST /sessions/:id/pairing-code  body { phone: "5511999999999" } → { code: "ABCD1234" }
- GET  /sessions/:id/status → { state, qr?, pairingCode?, me?: { number, name }, contactsSynced?: number, error?: { code, message } }
  state ∈ "starting" | "waiting_scan" | "syncing_contacts" | "ready" | "logged_out" | "restricted" | "error"
  "qr" é a string do QR (gere a imagem no front com a biblioteca "qrcode"). O QR muda sozinho a cada ~20s; continue consultando.
- POST /sessions/:id/export → { jobId }
- GET  /jobs/:jobId → { status: "running"|"done"|"failed", progress: { step, current, total }, result?, error? }
  result = {
    me: { number },
    groups: [{ id, name, displayName, type: "grupo"|"comunidade"|"avisos da comunidade", total }],
    memberships: [{ groupId, number|null, lid|null, name, admin: boolean }],
    contacts: [{ number, name, groupIds: [] }],   // únicos, já sem o meu número
    unresolved: [{ lid, groupId, name, admin }]
  }
- DELETE /sessions/:id → faz logout no WhatsApp e apaga a sessão do servidor.

## 3. Banco (Supabase, todas as tabelas com RLS: o usuário só vê o que é dele)
- wa_connections: id, user_id, session_id, state, phone, name, connected_at, updated_at
- extractions: id, user_id, created_at, expires_at (padrão: created_at + 30 dias), totals jsonb
- extraction_groups: extraction_id, group_id, name, display_name, type, total
- extraction_members: extraction_id, group_id, number (text, pode ser nulo), lid, name, admin
- extraction_contacts: extraction_id, number (text), name, group_ids text[]
- extraction_unresolved: extraction_id, lid, group_id, name, admin
Crie uma função agendada que apaga extrações vencidas (expires_at) todo dia.
Guarde números SEMPRE como texto, só dígitos, com DDI (ex.: 5511999999999).

## 4. Fluxo de telas (uma ação principal por tela, sempre com botão "Voltar")
1. Início: título "Organize os contatos dos seus grupos do WhatsApp". Três passos com ícone e texto curto: "1. Conecte seu WhatsApp", "2. Nós lemos seus grupos", "3. Baixe sua planilha". Botão grande "Começar".
2. Entrar: só e-mail; enviamos um código de 6 dígitos (Supabase OTP). Sem senha. Campo de código com 6 caixas grandes.
3. Combinado (aparece só na primeira vez): duas caixas de marcar com texto simples:
   - "Este WhatsApp é meu, ou o dono me autorizou."
   - "Vou usar os números das pessoas só para organizar meus contatos e grupos, com respeito à privacidade delas."
   Um aviso curto e honesto: "Este app não é do WhatsApp. Em casos raros, o WhatsApp pode limitar números que usam ferramentas assim." Link "Saiba mais" para a página de privacidade.
4. Conectar: primeiro pergunte "Onde você está usando este site agora?" com dois botões enormes: "No celular" e "No computador".
   - No celular: peça o número do WhatsApp (campo com +55 já preenchido e máscara (11) 99999-9999). Chame pairing-code e mostre o código ENORME, separado em dois blocos (ABCD-1234), com botão "Copiar código". Abaixo, o passo a passo numerado, com uma ilustração simples por passo:
     1) Abra o WhatsApp. 2) Toque em "Configurações" (no iPhone, embaixo à direita; no Android, nos três pontinhos ⋮). 3) Toque em "Aparelhos conectados". 4) Toque em "Conectar um aparelho". 5) Toque em "Conectar com número de telefone". 6) Digite o código que está nesta tela.
   - No computador: mostre o QR grande (mínimo 320px), com o mesmo passo a passo (trocando o passo 5 por "Aponte a câmera do celular para este quadrado"). Abaixo, um link "Prefiro usar um código" que leva ao fluxo do celular.
   - Botão "Ouvir as instruções": lê os passos em voz alta com a Web Speech API (pt-BR).
   - Consulte /status a cada 2 segundos. Se o QR ou o código expirar, gere outro sozinho e avise: "Geramos um código novo, use este."
5. Lendo seus contatos (state = syncing_contacts): "Pronto, seu WhatsApp está conectado! Agora estamos lendo seus contatos. Isso leva até 2 minutos. Pode deixar esta página aberta." Animação calma e o texto "Contatos encontrados até agora: N". Não permita extrair antes de "ready".
6. Lendo seus grupos: dispare /export e mostre o progresso com palavras ("Lendo o grupo 3 de 12..."). Ao terminar, salve tudo no banco.
7. Resultado: três cartões grandes: "12 grupos", "28 pessoas diferentes", "2 pessoas sem nome salvo". Se houver itens em unresolved: um cartão "3 pessoas sem número visível", com explicação simples ("O WhatsApp escondeu o número dessas pessoas. Elas estão na aba 'Sem número' da planilha.").
   Botões, nesta ordem:
   - "Baixar planilha (Excel)" (principal, verde)
   - "Ver a lista aqui na tela"
   - "Como abrir no Google Planilhas" (passo a passo curto: sheets.new → Arquivo → Importar → Fazer upload)
   - "Desconectar meu WhatsApp"
8. Lista na tela: tabela simples com busca grande ("Procurar nome ou número"), filtro "Grupo", colunas Nome, Número (formatado +55 (11) 99999-9999), Grupos. Mostre o número formatado na tela, mas exporte só dígitos.
9. Minha conta: "Desconectar meu WhatsApp" (chama DELETE /sessions/:id) e "Apagar todos os meus dados" (apaga as extrações). As duas pedem confirmação num diálogo claro.
Opção, marcada por padrão: "Desconectar meu WhatsApp automaticamente quando terminar". Se marcada, chame DELETE ao fim da extração.

## 5. Planilha (gere no navegador com a biblioteca "exceljs")
Arquivo "meus-grupos-AAAA-MM-DD.xlsx" com as abas:
- "Únicos": numero, nome, quantidade_de_grupos, lista_de_grupos (nomes separados por " ; ")
- "Por grupo": grupo, numero, nome, admin (sim/não) — inclui o meu número aqui
- "Resumo": grupo, id, total_participantes, tipo, e uma linha de total
- "Sem número": lid, grupo, nome, admin
Regras: fonte Arial, cabeçalho em negrito com fundo escuro e texto branco, primeira linha congelada, filtro ligado, colunas com largura ajustada. Coluna numero com formato texto ("@"). Se um nome começar com = + - ou @, prefixe com ' (evita fórmula). Nome vazio fica vazio: nunca invente nome.
Ofereça também "Baixar CSV (para Google Planilhas)": UTF-8 com BOM, vírgula, um CSV por aba dentro de um .zip.

## 6. Acessibilidade e linguagem (pensando em uma pessoa de 80 anos)
- Fonte base de 20px; títulos de 32px ou mais. Botões com no mínimo 56px de altura, largura total no celular, texto + ícone. Contraste AAA quando possível.
- Uma ação principal por tela. Nada escondido em menu, nada que só aparece ao passar o mouse, nenhum aviso que some sozinho (nada de toast). Mensagens ficam na tela até a pessoa agir.
- Sem jargão: nunca diga LID, CSV, sessão, API, token, JSON. Diga "planilha", "conexão", "sem número visível".
- Mensagens de erro dizem o que aconteceu e o que fazer, com um botão para a solução. Exemplos:
  - logged_out: "Seu WhatsApp foi desconectado. Vamos conectar de novo?" [Conectar de novo]
  - restricted: "O WhatsApp pode ter limitado o uso deste número. Pare por hoje e tente amanhã."
  - Conector fora: "O serviço está fora do ar agora. Tente de novo em alguns minutos." [Tentar de novo]
- Funciona com zoom de 200%, leitor de tela (labels e aria em tudo) e teclado.
- Sem limite de tempo para a pessoa agir; se algo expirar, gere de novo sozinho.

## 7. Segurança
- WORKER_TOKEN só nas Edge Functions. Nunca no front, nunca em logs.
- Não registre números nem nomes em logs.
- Página "Privacidade" em linguagem simples: o que coletamos, para quê, por quanto tempo (30 dias), como apagar.

Não crie ainda nenhuma função de criar grupo ou enviar mensagem. O app, nesta versão, é somente leitura no WhatsApp.
```

### PROMPT 2: criar grupo (cole só depois que o Prompt 1 estiver funcionando)

```text
Adicione ao "Meus Grupos" a função "Criar um grupo novo com estas pessoas", mantendo todo o padrão de acessibilidade e linguagem simples que já existe.

## Contrato do Conector (novos endpoints)
- POST /sessions/:id/groups/preview  body { name, numbers: [] }
  → { previewId, name, valid: [{number}], invalid: [{number, reason}], batches: [[...]], batchSize: 10, estimatedMinutes }
  Não cria nada. É o "modo simulação".
- POST /sessions/:id/groups/create  body { previewId, confirm: true } → { jobId }
  O Conector só aceita um previewId recente (até 15 min), com exatamente a mesma lista.
- GET /jobs/:jobId → progress { current, total, batch, batches }, result: { groupId, inviteLink, added: [{number}], failed: [{number, reason, code}], stoppedEarly: boolean, stopReason? }

## Regras do Conector que o app precisa explicar na tela
- Cria o grupo com o primeiro lote e adiciona os outros em lotes de 10, com espera aleatória de 20 a 60 segundos entre lotes.
- Para sozinho se perceber bloqueio (desconexão, restrição) ou 3 lotes seguidos com erro.
- Quem não puder ser adicionado (por exemplo, pela privacidade da pessoa) vai para a lista "Precisam do link de convite".

## Banco
- group_creations: id, user_id, extraction_id, name, status, group_id, invite_link, created_at, stop_reason
- group_creation_log: creation_id, number, name, result ("adicionado"|"falhou"), reason, created_at
(RLS: só o dono vê.)

## Telas
1. Na "Lista", adicione caixas de marcar grandes em cada pessoa, os botões "Marcar todos" e "Marcar todos deste grupo", e um contador fixo embaixo: "8 pessoas escolhidas" com o botão "Criar grupo com estas pessoas".
   Mostre um alerta se passar de 100 pessoas: "Grupos muito grandes aumentam o risco de o WhatsApp limitar seu número. Recomendamos até 100."
2. Nome do grupo: um campo grande ("Como o grupo vai se chamar?"), até 100 caracteres.
3. Conferir (preview): chame /groups/preview e mostre, em frases simples:
   "Vamos criar o grupo 'Família Silva' com 28 pessoas. Vamos adicionar 10 de cada vez, em 3 etapas. Leva cerca de 2 minutos. 1 número não é válido e ficará de fora."
   Botões: "Sim, criar o grupo" (verde, grande) e "Não, voltar" (igualmente grande).
   Ao tocar em "Sim", abra um diálogo final: "Tem certeza? Depois de criado, o grupo aparece no WhatsApp de todas essas pessoas." [Criar agora] [Cancelar]
4. Criando: progresso com palavras ("Etapa 2 de 3: adicionando pessoas..."). Diga que a pessoa pode fechar a página e voltar depois; o progresso fica salvo.
5. Pronto: "Grupo criado! 25 pessoas entraram." Seções:
   - "Entraram" (lista)
   - "Precisam do link de convite" (lista com o motivo em linguagem simples, por exemplo "A pessoa só aceita entrar em grupos por convite")
   - O link de convite grande, com o botão "Copiar link"
   - Em cada pessoa sem entrar, o botão "Mandar convite pelo meu WhatsApp": abre https://wa.me/<numero>?text=<mensagem com o link> numa nova aba. A própria pessoa confere e aperta enviar no WhatsApp dela. O app nunca envia mensagens sozinho.
   - "Baixar relatório" (xlsx com abas "Entraram" e "Não entraram", com número, nome e motivo)
6. Se parou no meio (stoppedEarly): "Paramos por segurança: [motivo simples]. O grupo foi criado com X pessoas. Recomendamos esperar até amanhã antes de tentar de novo." Não ofereça "tentar de novo" na hora.

## Limites de segurança no app
- No máximo 1 criação de grupo em andamento por usuário, e no máximo 3 grupos criados por dia.
- O botão de criar só funciona depois do preview (o confirm sempre exige o previewId).
```

### PROMPT 3: revisão final (cole por último)

```text
Revise o app "Meus Grupos" inteiro e corrija o que estiver fora deste checklist:
1. Acessibilidade: fonte base ≥ 20px, botões ≥ 56px, contraste AAA quando possível, labels/aria em todos os controles, funciona com zoom de 200% e só com o teclado, nenhum toast que some sozinho, nenhum termo técnico na interface (LID, CSV, sessão, API, token).
2. Segurança: WORKER_TOKEN só em Edge Functions; RLS ativa e testada em todas as tabelas (um usuário não consegue ler dados de outro); nenhum número ou nome em console.log ou nos logs das Edge Functions.
3. Dados: números só com dígitos e DDI, guardados como texto; meu número fora de "Únicos"; pessoas sem número aparecem em "Sem número" e nunca são descartadas; grupos com o mesmo nome aparecem separados; a planilha abre sem erro no Excel e no Google Planilhas, com acentos e emojis corretos.
4. Fluxo: dá para ir do início até baixar a planilha só tocando no botão principal de cada tela; existe "Voltar" em todas as telas; "Desconectar" e "Apagar meus dados" funcionam e pedem confirmação.
5. Rode o fluxo inteiro num celular de tela pequena (360px) e corrija o que cortar ou sobrepuser.
Me mostre a lista do que você mudou.
```

---

## PARTE C: especificação do Conector (para quem for construí-lo)

Base: o projeto de terminal que já testamos (`src/connection.js`, `src/contacts-store.js`, `src/export.js`, `src/csv.js`). Transformá-lo num servidor HTTP pequeno.

**Stack:** Node.js ≥ 20 (testado com 22 e 26), `@whiskeysockets/baileys` 7.x com versão fixa (testado com 7.0.0-rc14), um servidor HTTP mínimo (por exemplo, `node:http` ou Fastify) e disco persistente para guardar as sessões.

**Antes de instalar:** conferir a versão do Node, o README e as versões atuais do Baileys no npm; não usar APIs de memória.

**Regras:**
1. Toda rota, exceto `/health`, exige `Authorization: Bearer <WORKER_TOKEN>`.
2. Uma pasta de sessão por usuário (`sessions/<sessionId>/`), com os arquivos criptografados em repouso (chave em variável de ambiente). `DELETE` faz `sock.logout()` e apaga a pasta.
3. Conexão: QR por `connection.update` (a opção `printQRInTerminal` está obsoleta) e código de pareamento por `sock.requestPairingCode(phone)` quando `!creds.registered`. Reabrir o socket no código 515 (restartRequired). Parar e marcar `logged_out` no 401 e `restricted` no 403. Usar `markOnlineOnConnect: false`.
4. Nomes: ouvir `contacts.upsert`, `contacts.update`, `messaging-history.set` e `lid-mapping.update`, e guardar em cache por sessão. Ficar em `syncing_contacts` até 15 s sem novidades (mínimo 20 s, máximo 120 s) e então passar a `ready`.
5. Extração (somente leitura): `groupFetchAllParticipating()`, com retry; `groupMetadata(id)` em sequência, com pausa de 1,5 a 3 s, só para grupos que vierem sem participantes. Resolver LID pelo campo `phoneNumber` do participante, depois pelo cruzamento entre grupos (`lid` ↔ id PN), depois pelo cache de contatos, depois por `signalRepository.lidMapping.getPNForLID` (consulta local). Normalizar com `jidDecode(jid).user`, só dígitos, 8 a 15 caracteres. Excluir o próprio número (`sock.user.id` e `sock.user.lid`) dos únicos. Nome: agenda (`name`) > perfil (`notify`) > `verifiedName` > vazio.
6. Criação de grupo: `groupCreate(nome, primeiroLote)`; depois `groupParticipantsUpdate(gid, lote, 'add')`, que devolve `status` por participante (`'200'` = adicionado; outros códigos = falha; registrar o código bruto e traduzir os conhecidos, como 403 = privacidade/convite). Espera aleatória de 20 a 60 s entre lotes. Parar com 3 lotes seguidos com erro ou com queda de conexão 401/403. Ao final, `groupInviteCode(gid)` → `https://chat.whatsapp.com/<code>`.
7. Nunca enviar mensagens. Nunca alterar grupos existentes.
8. Não logar números, nomes nem conteúdo de sessão.

**Hospedagem:** Railway, Render ou Fly.io, com volume persistente montado em `sessions/`, uma única instância (as sessões não podem ser compartilhadas entre réplicas) e variáveis `WORKER_TOKEN` e `SESSION_ENCRYPTION_KEY`.
