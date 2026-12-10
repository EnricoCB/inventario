# Gera um pacote para instalar/atualizar o app numa VM Linux (x64) SEM internet.
# Precisa do Docker Desktop rodando e de internet nesta máquina. Uso, na raiz do projeto:
#   powershell -ExecutionPolicy Bypass -File scripts\linux\offline\empacotar.ps1
# Resultado: scripts\linux\offline\saida\estoque-offline-<commit>-AAAAMMDD-HHmm.tar.gz
#
# O pacote sai do ÚLTIMO COMMIT (git archive HEAD), não da pasta: alterações sem commit ficam de fora.
$ErrorActionPreference = 'Stop'

$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$saida = Join-Path $PSScriptRoot 'saida'
New-Item -ItemType Directory -Force $saida | Out-Null

$ErrorActionPreference = 'Continue'
docker info *> $null
$dockerOk = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $dockerOk) { throw 'O Docker Desktop não está rodando. Abra-o e espere ficar "Engine running".' }

Push-Location $raiz
try {
  $commit = (git rev-parse --short HEAD).Trim()
  $pendentes = @(git status --porcelain)
  if ($pendentes.Count -gt 0) {
    Write-Warning "$($pendentes.Count) alteração(ões) sem commit NÃO entram no pacote (ele sai do commit $commit)."
  }
  $fonte = Join-Path $saida 'fonte.tar'
  git archive --format=tar -o $fonte HEAD
  if ($LASTEXITCODE -ne 0) { throw 'git archive falhou.' }
} finally { Pop-Location }

# node:22-bookworm: Node 22 igual ao que vai para a VM; glibc mais antiga que a do Ubuntu 24.04 (o binário serve lá).
docker run --rm -e COMMIT=$commit -v "${saida}:/out" -v "${PSScriptRoot}:/scripts:ro" node:22-bookworm bash /scripts/empacotar.sh
$falhou = $LASTEXITCODE -ne 0
Remove-Item $fonte -ErrorAction SilentlyContinue
if ($falhou) { throw 'Falhou ao gerar o pacote (veja as mensagens acima).' }

Get-ChildItem $saida -Filter 'estoque-offline-*.tar.gz' | Sort-Object LastWriteTime | Select-Object -Last 1 |
  ForEach-Object { Write-Host "`nPacote pronto (commit $commit): $($_.FullName) ($([math]::Round($_.Length / 1MB, 1)) MB)" }
