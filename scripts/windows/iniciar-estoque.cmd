@echo off
rem ===========================================================================
rem  Estoque TI - inicia o servidor e o reinicia sozinho se ele cair.
rem  Usado pela Tarefa Agendada "Estoque TI" (instalar-tarefa.ps1); tambem da
rem  para rodar a mao (duplo clique). Para parar a mao: Ctrl+C.
rem
rem  Configuracoes desta maquina (PORT, BACKUP_DIR, DATA_DIR, AD_*): copie
rem  config.exemplo.cmd para config.cmd nesta mesma pasta e edite. O config.cmd
rem  fica fora do git e nao se perde ao atualizar o app.
rem
rem  Os registros do servidor ficam em data\logs\servidor-AAAA-MM.log.
rem ===========================================================================
setlocal
cd /d "%~dp0..\.."
set "NODE_ENV=production"
if exist "%~dp0config.cmd" call "%~dp0config.cmd"

rem Node no PATH ou no lugar padrao do instalador (a conta SYSTEM pode nao ter o PATH do usuario)
set "NODE_EXE=node"
where node >nul 2>nul
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"

if not exist "dist\index.html" (
  echo O front-end ainda nao foi gerado. Rode "npm install" e "npm run build" nesta pasta.
  exit /b 1
)

set /a FALHAS=0
:inicio
echo [%date% %time%] Iniciando o Estoque TI...
"%NODE_EXE%" server\index.js
set "CODIGO=%errorlevel%"
if "%CODIGO%"=="0" goto fim

rem Caiu ou nao conseguiu abrir a porta: espera e tenta de novo.
rem 5 s nas primeiras vezes; depois de 5 falhas, 60 s (ex.: porta ocupada por outra copia aberta).
set /a FALHAS+=1
set /a ESPERA=5
if %FALHAS% GEQ 5 set /a ESPERA=60
echo [%date% %time%] O Estoque TI parou (codigo %CODIGO%). Reiniciando em %ESPERA% s. Detalhes em data\logs\
rem "ping" espera sem precisar de teclado ("timeout" falha quando roda como tarefa, sem janela)
set /a PINGS=ESPERA+1
ping -n %PINGS% 127.0.0.1 >nul
goto inicio

:fim
echo [%date% %time%] Estoque TI encerrado.
endlocal
