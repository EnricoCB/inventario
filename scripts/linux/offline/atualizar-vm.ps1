# Atualiza o app na VM Linux sem precisar entrar nela: gera o pacote (se o último não for do commit
# atual), envia por scp e roda o instalar.sh por ssh. Uso, na raiz do projeto:
#
#   powershell -ExecutionPolicy Bypass -File scripts\linux\offline\atualizar-vm.ps1
#
# VM padrão: ifms@10.9.0.56. Para outra: -Vm 10.9.0.60 (só o IP usa o usuário ifms) ou -Vm outro@ip;
# a escolhida fica guardada em scripts\linux\offline\vm.local.txt (fora do git) para as próximas vezes.
#
# Senhas: o ssh pede a senha da VM e o sudo pede a senha do usuário na VM. Para o ssh não pedir mais,
# rode uma vez com -ConfigurarChave (instala a sua chave SSH na VM); o sudo continua pedindo.
#
# Opções:  -Vm ip (ou usuario@ip)   -ConfigurarChave   -GerarPacote (gera mesmo se já houver um do commit atual)
param(
  [string]$Vm,
  [switch]$ConfigurarChave,
  [switch]$GerarPacote
)
$ErrorActionPreference = 'Stop'

$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$saida = Join-Path $PSScriptRoot 'saida'
$arqVm = Join-Path $PSScriptRoot 'vm.local.txt'

function Write-Passo([string]$t) { Write-Host "`n==> $t" -ForegroundColor Cyan }

# ---------- qual VM ----------
$usuarioPadrao = 'ifms'
if (-not $Vm -and (Test-Path $arqVm)) { $Vm = (Get-Content $arqVm -TotalCount 1).Trim() }
if (-not $Vm) { $Vm = "$usuarioPadrao@10.9.0.56" }
$Vm = $Vm.Trim()
if ($Vm -notmatch '@') { $Vm = "$usuarioPadrao@$Vm" }   # só o IP: usuário ifms
if ($Vm -notmatch '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$') { throw "Endereço inválido: '$Vm'. Use o IP (ex.: 10.9.0.56) ou usuario@ip" }
Set-Content -Path $arqVm -Value $Vm -Encoding ascii
Write-Host "VM: $Vm"

foreach ($cmd in 'ssh', 'scp') {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    throw "Comando '$cmd' não encontrado. Instale o Cliente OpenSSH: Configurações > Sistema > Recursos opcionais."
  }
}

# ---------- chave SSH (opcional, uma vez) ----------
if ($ConfigurarChave) {
  Write-Passo 'Instalando a sua chave SSH na VM (vai pedir a senha da VM uma última vez)'
  $chave = Join-Path $env:USERPROFILE '.ssh\id_ed25519'
  if (-not (Test-Path "$chave.pub")) {
    New-Item -ItemType Directory -Force (Split-Path $chave) | Out-Null
    # chave sem frase-senha, só desta conta do Windows
    ssh-keygen -t ed25519 -f $chave -N '""' -q
    if ($LASTEXITCODE -ne 0) { throw 'ssh-keygen falhou.' }
  }
  # sem aspas duplas no comando remoto: o PowerShell 5.1 as perde ao chamar o ssh.exe
  Get-Content "$chave.pub" | ssh $Vm 'umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys; sort -u -o ~/.ssh/authorized_keys ~/.ssh/authorized_keys'
  if ($LASTEXITCODE -ne 0) { throw 'Não consegui instalar a chave na VM (senha ou endereço errado?).' }
  Write-Host 'Chave instalada: o ssh/scp não pede mais a senha da VM.'
}

# ---------- pacote do commit atual ----------
Push-Location $raiz
try { $commit = (git rev-parse --short HEAD).Trim() } finally { Pop-Location }
$pacote = Get-ChildItem $saida -Filter "estoque-offline-$commit-*.tar.gz" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime | Select-Object -Last 1
if ($GerarPacote -or -not $pacote) {
  Write-Passo "Gerando o pacote do commit $commit"
  & (Join-Path $PSScriptRoot 'empacotar.ps1')
  $pacote = Get-ChildItem $saida -Filter "estoque-offline-$commit-*.tar.gz" | Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $pacote) { throw 'O pacote não foi gerado.' }
} else {
  Write-Host "Pacote do commit atual já existe: $($pacote.Name)"
}

# ---------- enviar e instalar ----------
Write-Passo "Enviando $($pacote.Name) ($([math]::Round($pacote.Length / 1MB, 1)) MB)"
scp $pacote.FullName "${Vm}:~/"
if ($LASTEXITCODE -ne 0) { throw 'Falhou ao enviar o pacote (senha, IP ou espaço em disco na VM).' }

Write-Passo 'Instalando na VM (o sudo pede a senha do usuário na VM)'
$remoto = "set -e; cd ~; rm -rf estoque; tar -xzf '$($pacote.Name)'; rm -f '$($pacote.Name)'; cd estoque; sudo ./instalar.sh"
ssh -t $Vm $remoto
if ($LASTEXITCODE -ne 0) { throw 'A instalação falhou (veja as mensagens acima).' }

Write-Host "`nVM atualizada para o commit $commit." -ForegroundColor Green
