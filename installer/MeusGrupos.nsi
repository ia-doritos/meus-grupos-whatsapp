; Instalador do "Meus Grupos" (Windows, NSIS 3).
; Instala por usuário (sem administrador) em %LOCALAPPDATA%\MeusGrupos, fora do OneDrive.
; Leva junto um Node.js portátil: a pessoa não precisa instalar nada antes.
;
; Compilar (Linux ou Windows, com NSIS 3):
;   makensis -DSTAGE=<pasta preparada> -DVERSION=1.0.0 MeusGrupos.nsi
; A pasta preparada precisa ter: app\ (src, public, node_modules, package.json, README.md),
; node\node.exe, node\LICENSE e "Meus Grupos.cmd".

Unicode true
!include "MUI2.nsh"

!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!ifndef STAGE
  !error "Informe -DSTAGE=<pasta preparada>"
!endif

!define APPNAME "Meus Grupos"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MeusGrupos"

Name "${APPNAME}"
OutFile "MeusGrupos-Instalador-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\MeusGrupos"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${APPNAME} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1046 "ProductName" "${APPNAME}"
VIAddVersionKey /LANG=1046 "FileDescription" "Instalador do ${APPNAME}"
VIAddVersionKey /LANG=1046 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1046 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1046 "LegalCopyright" "Uso pessoal"

!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Bem-vindo ao ${APPNAME}"
!define MUI_WELCOMEPAGE_TEXT "Este programa lê os participantes dos seus grupos do WhatsApp e gera uma planilha organizada.$\r$\n$\r$\nEle não altera seus grupos existentes. Ele só cria grupos ou comunidades e envia mensagens quando você pede e confirma.$\r$\n$\r$\nAvisos:$\r$\n• Não é um produto do WhatsApp. Em casos raros, o WhatsApp pode limitar números que usam ferramentas assim.$\r$\n• As planilhas têm números de outras pessoas: use com cuidado (LGPD).$\r$\n$\r$\nClique em Avançar para instalar."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Meus Grupos.cmd"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o ${APPNAME} agora"
!define MUI_FINISHPAGE_TEXT "Pronto! Para abrir depois, use o atalho ${APPNAME} na Área de Trabalho.$\r$\n$\r$\nAo abrir, aparece uma janela preta: deixe-a aberta enquanto usa. A tela do programa abre no navegador."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Section "Instalar"
  SetOutPath "$INSTDIR"
  ; Atualização: substitui o programa, mas mantém auth\ (conexão) e output\ (planilhas).
  RMDir /r "$INSTDIR\app\src"
  RMDir /r "$INSTDIR\app\public"
  RMDir /r "$INSTDIR\app\node_modules"

  File "${STAGE}\Meus Grupos.cmd"
  SetOutPath "$INSTDIR\node"
  File "${STAGE}\node\node.exe"
  File "${STAGE}\node\LICENSE"
  SetOutPath "$INSTDIR\app"
  File /r "${STAGE}\app\src"
  File /r "${STAGE}\app\public"
  File /r "${STAGE}\app\node_modules"
  File "${STAGE}\app\package.json"
  File "${STAGE}\app\README.md"
  CreateDirectory "$INSTDIR\app\auth"
  CreateDirectory "$INSTDIR\app\output"
  CreateDirectory "$INSTDIR\app\data"

  SetOutPath "$INSTDIR\app"
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\Meus Grupos.cmd" "" "$INSTDIR\node\node.exe" 0
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\Meus Grupos.cmd" "" "$INSTDIR\node\node.exe" 0
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Pasta das planilhas.lnk" "$INSTDIR\app\output"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Desinstalar.lnk" "$INSTDIR\Desinstalar.exe"

  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "Uso pessoal"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\node\node.exe"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\app\src"
  RMDir /r "$INSTDIR\app\public"
  RMDir /r "$INSTDIR\app\node_modules"
  Delete "$INSTDIR\app\package.json"
  Delete "$INSTDIR\app\README.md"
  Delete "$INSTDIR\Meus Grupos.cmd"

  MessageBox MB_YESNO|MB_ICONQUESTION "Apagar também a conexão do WhatsApp, as planilhas e os modelos de mensagem?$\r$\n$\r$\nSim: apaga tudo.$\r$\nNão: mantém em $INSTDIR\app (para usar se instalar de novo)." IDNO keep
    RMDir /r "$INSTDIR\app\auth"
    RMDir /r "$INSTDIR\app\output"
    RMDir /r "$INSTDIR\app\data"
  keep:
  RMDir "$INSTDIR\app"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
SectionEnd
