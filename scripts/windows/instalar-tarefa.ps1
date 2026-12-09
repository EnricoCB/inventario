#Requires -RunAsAdministrator
<#
  Estoque TI - registra a Tarefa Agendada "Estoque TI".

  O que ela faz:
    - inicia o app junto com o Windows, ANTES de alguém entrar (conta SYSTEM, sem usuário logado);
    - reinicia sozinha se cair (o iniciar-estoque.cmd já reinicia o Node em 5 s; a tarefa ainda
      tenta de novo a cada 1 min, até 999 vezes, se o próprio .cmd parar);
    - nunca é interrompida por tempo de execução;
    - libera a porta no Firewall do Windows (perfis Domínio e Particular).

  Como usar: abra o PowerShell COMO ADMINISTRADOR (botão direito → Executar como administrador),
  vá até a pasta do app e rode:
      powershell -ExecutionPolicy Bypass -File scripts\windows\instalar-tarefa.ps1
  Outra porta:     ... -File scripts\windows\instalar-tarefa.ps1 -Porta 8080
  Sem mexer no firewall: ... -SemFirewall

  Depois:  Stop-ScheduledTask -TaskName "Estoque TI"     (parar, ex.: para atualizar)
           Start-ScheduledTask -TaskName "Estoque TI"    (iniciar de novo)
  Remover: scripts\windows\desinstalar-tarefa.ps1
#>
param(
  [int]$Porta = 3001,
  [switch]$SemFirewall
)
$ErrorActionPreference = 'Stop'
$nome = 'Estoque TI'
$cmd = Join-Path $PSScriptRoot 'iniciar-estoque.cmd'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

if (-not (Test-Path $cmd)) { throw "Não encontrei $cmd" }

# Node instalado para todos (a conta SYSTEM não vê o PATH do seu usuário)
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -and -not (Test-Path "$env:ProgramFiles\nodejs\node.exe")) {
  throw 'Node.js não encontrado. Instale o Node.js 22 LTS (ou mais novo) para todos os usuários e rode de novo.'
}
if (-not (Test-Path (Join-Path $raiz 'dist\index.html'))) {
  throw "O front-end ainda não foi gerado. Na pasta $raiz rode: npm install e npm run build"
}
if (-not (Test-Path (Join-Path $raiz 'node_modules'))) {
  throw "Faltam as dependências. Na pasta $raiz rode: npm install"
}

$acao = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$cmd`"" -WorkingDirectory $raiz
$gatilho = New-ScheduledTaskTrigger -AtStartup
$conta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
# ExecutionTimeLimit zero = sem limite (o padrão do Windows pararia a tarefa depois de 3 dias)
$config = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $nome -Action $acao -Trigger $gatilho -Principal $conta -Settings $config `
  -Description "Controle de Estoque TI ($raiz). Inicia com o Windows e reinicia se cair. Logs em data\logs." -Force | Out-Null
Write-Host "Tarefa '$nome' registrada: inicia com o Windows, como SYSTEM, e reinicia se cair."

if (-not $SemFirewall) {
  $regra = Get-NetFirewallRule -DisplayName $nome -ErrorAction SilentlyContinue
  if ($regra) { Remove-NetFirewallRule -DisplayName $nome }
  New-NetFirewallRule -DisplayName $nome -Direction Inbound -Protocol TCP -LocalPort $Porta -Action Allow `
    -Profile Domain,Private | Out-Null
  Write-Host "Firewall: porta $Porta liberada (redes de domínio e particulares)."
}

Start-ScheduledTask -TaskName $nome
Start-Sleep -Seconds 4
$info = Get-ScheduledTaskInfo -TaskName $nome
Write-Host "Tarefa iniciada (último resultado: $($info.LastTaskResult); 267009 = em execução)."
Write-Host "Abra http://localhost:$Porta nesta máquina. Registros em $raiz\data\logs\"
