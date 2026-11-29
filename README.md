# Meus Grupos do WhatsApp

Lê os participantes dos seus grupos do WhatsApp e gera uma planilha organizada, sem duplicados.
Roda **no seu computador**, com uma tela simples no navegador. Ler os grupos é **somente leitura**. Criar grupos ou comunidades e enviar mensagens só acontece quando você escolhe, confere e confirma. O programa nunca altera grupos existentes.

## ⬇️ Baixar

**[Baixar o instalador para Windows (versão mais recente, 1.2.3, 29 MB)](https://github.com/ia-doritos/meus-grupos-whatsapp/raw/main/download/MeusGrupos-Instalador.exe)**

SHA-256 (1.2.3): `c830109410a1b2960034fe215682a425052a0105edf833c4b84e72769cc3ad7b`

Correção da 1.2.3: pessoas adicionadas à comunidade apareciam como falha (o WhatsApp responde com identificador interno); agora são reconhecidas e a mensagem é postada.
Correção da 1.2.2: na comunidade, o programa testa os caminhos de adição aceitos pelo WhatsApp e grava `output/diagnostico.log` (sem números).
Correção da 1.2.1: adicionar pessoas em comunidade (erro "bad-request"): agora elas entram pelo grupo de avisos.
Novidade da 1.2.0: **usar uma comunidade ou grupo que já existe** (crie e configure pelo celular; o programa só adiciona as pessoas e posta a mensagem). Recomendado para comunidades: a criação automática de comunidade pode ser recusada pelo WhatsApp.
Correção da 1.1.1: criação de comunidade quando o WhatsApp demora a confirmar.
Novidades da 1.1.0: criar **comunidade** (números dos membros escondidos), **mensagem individual**, enviar mensagem depois de criar, e **modelos de mensagem**.
Na 1.0.2: tela nova, em passo a passo (conectar → ler → escolher grupos → planilha → criar grupo).
Na 1.0.1: escolher grupos para a planilha e criar um grupo novo.
Para atualizar, basta instalar por cima: a conexão do WhatsApp e as planilhas são mantidas.

### Sem instalador (para PC da empresa que bloqueia o .exe)

**[Baixar a versão portátil (MeusGrupos-Portatil.zip, 45 MB)](https://github.com/ia-doritos/meus-grupos-whatsapp/raw/main/download/MeusGrupos-Portatil.zip)**

1. Descompacte em `C:\MeusGrupos` (fora do OneDrive).
2. Dê dois cliques em **Abrir Meus Grupos.cmd**. Não instala nada; usa o Node.js oficial (assinado) que vem dentro da pasta.

## Jeito mais fácil: instalador (Windows)

1. Baixe o instalador pelo link acima e dê dois cliques em **MeusGrupos-Instalador.exe**.
2. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**. O aviso aparece porque o instalador não tem assinatura digital paga; o programa é o mesmo deste projeto.
3. Avance até o fim. Não precisa de senha de administrador nem de Node.js: o instalador já traz tudo.
4. Abra pelo atalho **Meus Grupos** na Área de Trabalho. Uma janela preta aparece (deixe-a aberta) e a tela abre no navegador.

O programa fica em `%LOCALAPPDATA%\MeusGrupos`, fora do OneDrive. As planilhas ficam em `app\output` (há um atalho "Pasta das planilhas" no menu Iniciar). Para remover: menu Iniciar → Meus Grupos → Desinstalar.

Para gerar o instalador de novo (para quem mantém o projeto): veja `installer/MeusGrupos.nsi`.

Os passos abaixo são para quem prefere rodar pelo código, sem o instalador.

## 1. Antes de começar (verificação)

Abra o terminal (no Windows: menu Iniciar → "PowerShell") e digite:

```bash
node -v
```

- Se aparecer `v20` ou um número maior: tudo certo, vá para o passo 2.
- Se aparecer "não é reconhecido": instale o Node.js **LTS** em https://nodejs.org (no Windows, baixe o .msi e avance com as opções padrão). Depois **feche e abra o terminal de novo** e repita o `node -v`.
  Em computador de empresa, se a instalação for bloqueada, peça ao TI.

**Onde guardar a pasta:** fora do OneDrive, Google Drive ou Dropbox (por exemplo, `C:\whatsapp-groups`). A pasta `auth/` guarda a conexão do seu WhatsApp e não deve ir para a nuvem.

## 2. Instalar (só na primeira vez)

Entre na pasta e instale:

```bash
cd C:\whatsapp-groups
```

```bash
npm install
```

> **Windows:** se aparecer "a execução de scripts foi desabilitada neste sistema", use `npm.cmd` no lugar de `npm` em todos os comandos (por exemplo, `npm.cmd install`).

## 3. Usar

```bash
npm start
```

O navegador abre sozinho em **http://localhost:3000** (se não abrir, digite esse endereço). Na tela:

1. **Conecte seu WhatsApp**: com o QR code, ou com um código de 8 letras digitando o seu número. A tela mostra o passo a passo do celular.
2. Na primeira vez, aguarde até 2 minutos enquanto ele lê os seus contatos (é assim que os nomes da agenda aparecem na planilha).
3. Clique em **Ler meus grupos agora**.
4. Clique em **Baixar planilha (Excel)**, ou em **Abrir a pasta dos arquivos**.

Deixe a janela do terminal aberta enquanto usa a tela. Para sair, feche a janela ou aperte `Ctrl+C`.
Nas próximas vezes, basta rodar `npm start`: a conexão fica salva e não pede QR.

## Enviar: comunidade, mensagem individual ou grupo (opcional)

Na etapa **5. Enviar**, escolha como falar com as pessoas:

| Forma | O que a pessoa vê | Quando usar |
|---|---|---|
| **Comunidade** (recomendado para sigilo) | Só os administradores. O WhatsApp esconde os números dos membros no grupo de avisos e só vocês postam. Ela ainda vê quantos membros existem. | Pesquisas e avisos em que ninguém deve ver quem mais participa. |
| **Mensagem individual** | Recebe no privado, sem saber quem mais recebeu. | Poucas pessoas. Limite de 50 por vez, uma mensagem a cada 25–60 s. **É a forma com mais risco de bloqueio.** |
| **Grupo comum** | Todos os participantes. | Quando todos podem se ver e conversar. |

Você pode escolher uma **mensagem** (por exemplo, o link do Google Forms). No grupo e na comunidade, ela é postada depois que todos forem adicionados; na individual, cada pessoa recebe a sua, com `{nome}` trocado pelo primeiro nome.

**Modelos de mensagem:** no topo da tela, em "Modelos de mensagem", você cria, edita, duplica e apaga mensagens prontas. Variáveis: `{nome}` (só no individual), `{nome_do_grupo}`, `{data}`. Os modelos ficam em `data/modelos.json` e são mantidos nas atualizações.

## Criar um grupo novo (detalhes)

Na tela, depois de ler os grupos, vá até **4. Criar um grupo novo**:

1. As pessoas dos grupos marcados aparecem com caixas de marcar: desmarque quem não deve entrar.
2. Digite o nome do grupo e clique em **Conferir antes de criar**. Isso só mostra o que vai acontecer (quantas pessoas, quantos lotes, quanto tempo); nada é criado.
3. Clique em **Sim, criar o grupo** e confirme.
4. O programa cria o grupo e adiciona **10 pessoas por vez, com 20 a 60 segundos entre os lotes**. Ele **para sozinho** se o WhatsApp recusar a ação ou se 3 lotes seguidos falharem.
5. No fim aparecem: quem entrou, quem não pôde entrar (com o motivo, por exemplo privacidade) e o **link de convite**. Para quem ficou de fora, o botão **Mandar convite pelo meu WhatsApp** abre o seu WhatsApp com a mensagem pronta; você confere e aperta enviar.

Tudo fica registrado em `output/log_criacao.csv`.

> **Atenção:** criar grupos é a ação de maior risco para o número. Faça primeiro um teste com 2 ou 3 pessoas conhecidas, evite grupos muito grandes (a tela avisa acima de 100 pessoas) e, se o programa parar por segurança, espere até o dia seguinte.

Pelo terminal (simula por padrão; só cria com `--confirmar`):

```bash
npm run create-group -- --nome "Nome do grupo"
```

```bash
npm run create-group -- --nome "Nome do grupo" --arquivo output/aprovados.csv --confirmar
```

O arquivo precisa ter uma coluna `numero` (o padrão é `output/contatos_unicos.csv`).

## O que é gerado (pasta `output/`)

| Arquivo | Conteúdo |
|---|---|
| `planilha_unificada.xlsx` | Abas **Únicos**, **Por grupo**, **Resumo** e **Sem número** |
| `contatos_unicos.csv` | numero, nome, quantidade_de_grupos, lista_de_grupos (separados por " ; ") |
| `resumo_grupos.csv` | grupo, id, total_participantes, tipo |
| `sem_numero.csv` | pessoas cujo número o WhatsApp escondeu (identificador interno e grupo) |
| `grupos/<nome>.csv` | uma planilha por grupo: grupo, numero, nome, admin |
| `planilha_<grupos>_<data>.xlsx` | planilha só com os grupos que você marcou na tela |
| `log_criacao.csv` | registro da criação de grupos: quem entrou, quem não entrou e por quê |

- Números só com dígitos e DDI (ex.: `5511999999999`). Seu próprio número não entra em "Únicos".
- Nome: o da sua agenda; se não houver, o que a pessoa colocou no perfil; se não houver, fica vazio.
- CSVs em UTF-8 com BOM e vírgula, prontos para o Google Planilhas (sheets.new → Arquivo → Importar → Fazer upload).

## Pelo terminal (opcional)

Os mesmos recursos, sem a tela:

```bash
npm run login
```

```bash
npm run export
```

## Desconectar

Na tela, há dois botões:
- **Desconectar**: fecha a conexão e mantém o WhatsApp salvo neste computador.
- **Sair e esquecer este WhatsApp**: remove este computador dos aparelhos conectados e apaga a pasta `auth/`.

Também dá para remover pelo celular: WhatsApp → Configurações → Aparelhos conectados.

## Avisos importantes

- **Uso não oficial.** O programa se conecta como o WhatsApp Web, pela biblioteca Baileys. Não é um produto do WhatsApp, e o WhatsApp pode restringir números que usam ferramentas assim. Use com moderação.
- **LGPD.** As planilhas têm números e nomes de terceiros. Use só para a finalidade combinada, não compartilhe sem necessidade e apague quando não precisar mais. Só conecte um WhatsApp que seja seu ou cujo dono tenha autorizado.
- **A pasta `auth/` equivale à senha do seu WhatsApp.** Não envie para ninguém e não a coloque em pastas sincronizadas com a nuvem.
- A tela só aceita acesso pelo próprio computador (endereço `localhost`).
