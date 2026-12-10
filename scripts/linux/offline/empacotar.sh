#!/bin/bash
# Roda DENTRO do container node:22-bookworm (chamado por empacotar.ps1).
# /out/fonte.tar = o código do commit (git archive); /out = onde o pacote é gravado.
set -euo pipefail

NODE_VER=$(node -v)
STAMP=$(date +%Y%m%d-%H%M)
PKG=/tmp/pacote/estoque
mkdir -p "$PKG/app"

echo "==> Extraindo o código do commit ${COMMIT:-?}"
tar -xf /out/fonte.tar -C "$PKG/app"
rm -rf "$PKG/app/project" "$PKG/app/chats"
echo "${COMMIT:-?}" > "$PKG/app/VERSAO"

echo "==> Instalando dependências e gerando o build (Node $NODE_VER)"
cd "$PKG/app"
npm ci --no-audit --no-fund --loglevel=error
npm run build
npm prune --omit=dev --no-audit --no-fund --loglevel=error
rm -f tsconfig.tsbuildinfo

echo "==> Testando o módulo nativo (better-sqlite3)"
node -e "require('better-sqlite3')(':memory:').prepare('select 1').get(); console.log('ok')"

echo "==> Baixando o Node $NODE_VER para Linux x64"
cd /tmp/pacote
ARQ="node-$NODE_VER-linux-x64.tar.xz"
curl -fsSLO "https://nodejs.org/dist/$NODE_VER/$ARQ"
curl -fsSL "https://nodejs.org/dist/$NODE_VER/SHASUMS256.txt" | grep " $ARQ\$" | sha256sum -c -
mkdir -p "$PKG/node"
tar -xJf "$ARQ" -C "$PKG/node" --strip-components=1
rm -rf "$PKG/node/include" "$PKG/node/share"

cp /scripts/instalar.sh /scripts/estoque.service "$PKG/"
chmod +x "$PKG/instalar.sh"

echo "==> Compactando"
tar -czf "/out/estoque-offline-${COMMIT:-x}-$STAMP.tar.gz" -C /tmp/pacote estoque
