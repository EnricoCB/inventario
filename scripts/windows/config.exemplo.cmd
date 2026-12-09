@echo off
rem ===========================================================================
rem  Configuracoes desta maquina para o Estoque TI.
rem  Copie este arquivo para config.cmd (nesta mesma pasta) e edite. O
rem  iniciar-estoque.cmd le o config.cmd antes de iniciar o servidor.
rem  Tire o "rem " da frente das linhas que quiser usar.
rem ===========================================================================

rem Porta (padrao 3001). Se mudar, libere a nova porta no firewall.
rem set "PORT=3001"

rem Pasta EXTRA de backup: outra maquina ou outro disco. Recebe o banco do dia
rem (14 diarios + 12 mensais) e as pastas fotos e levantamentos.
rem Pasta de rede: a Tarefa roda como SYSTEM, que acessa a rede como a conta do
rem computador (DOMINIO\NOMEDAMAQUINA$): de a ela permissao de Modificar na pasta.
rem set "BACKUP_DIR=\\servidor\backup\estoque"
rem set "BACKUP_DIR=D:\backup-estoque"

rem Pasta dos dados (padrao: a pasta data dentro do app).
rem set "DATA_DIR=D:\estoque-dados"

rem Fuso (padrao America/Campo_Grande, Mato Grosso do Sul).
rem set "TZ=America/Campo_Grande"
