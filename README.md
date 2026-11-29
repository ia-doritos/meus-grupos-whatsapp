# Meus Grupos do WhatsApp

Lê os participantes dos seus grupos do WhatsApp e gera uma planilha organizada, sem duplicados.
Roda **no seu computador**, com uma tela simples no navegador. **Somente leitura**: não envia mensagens e não altera nenhum grupo.

## ⬇️ Baixar

**[Baixar o instalador para Windows (MeusGrupos-Instalador-1.0.0.exe, 29 MB)](https://github.com/ia-doritos/meus-grupos-whatsapp/raw/main/download/MeusGrupos-Instalador-1.0.0.exe)**

SHA-256: `656d66685132150e779044bbf3bd9b740581dbb0affcd4e348d6f343ebd65b16`

## Jeito mais fácil: instalador (Windows)

1. Baixe o instalador pelo link acima e dê dois cliques em **MeusGrupos-Instalador-1.0.0.exe**.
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

## O que é gerado (pasta `output/`)

| Arquivo | Conteúdo |
|---|---|
| `planilha_unificada.xlsx` | Abas **Únicos**, **Por grupo**, **Resumo** e **Sem número** |
| `contatos_unicos.csv` | numero, nome, quantidade_de_grupos, lista_de_grupos (separados por " ; ") |
| `resumo_grupos.csv` | grupo, id, total_participantes, tipo |
| `sem_numero.csv` | pessoas cujo número o WhatsApp escondeu (identificador interno e grupo) |
| `grupos/<nome>.csv` | uma planilha por grupo: grupo, numero, nome, admin |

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
