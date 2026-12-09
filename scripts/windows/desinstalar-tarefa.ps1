#Requires -RunAsAdministrator
<#
  Estoque TI - remove a Tarefa Agendada "Estoque TI" e a regra do firewall.
  Os dados (pasta data) NÃO são apagados.

  PowerShell COMO ADMINISTRADOR, na pasta do app:
      powershell -ExecutionPolicy Bypass -File scripts\windows\desinstalar-tarefa.ps1
#>
$ErrorActionPreference = 'Stop'
$nome = 'Estoque TI'

$tarefa = Get-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
if ($tarefa) {
  Stop-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $nome -Confirm:$false
  Write-Host "Tarefa '$nome' parada e removida."
} else {
  Write-Host "Tarefa '$nome' não estava registrada."
}

# O Node iniciado pela tarefa (se ainda estiver rodando)
$restos = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -like '*server\index.js*' }
foreach ($p in $restos) {
  Stop-Process -Id $p.ProcessId -Force
  Write-Host "Servidor do Estoque TI (processo $($p.ProcessId)) encerrado."
}

$regra = Get-NetFirewallRule -DisplayName $nome -ErrorAction SilentlyContinue
if ($regra) {
  Remove-NetFirewallRule -DisplayName $nome
  Write-Host 'Regra do firewall removida.'
}
Write-Host 'Pronto. A pasta data (banco, fotos, backups) continua no lugar.'
