#!/bin/bash
# Instala ou atualiza o Estoque TI nesta VM, sem internet.
# Uso (dentro da pasta extraída do pacote):  sudo ./instalar.sh
#
#   /opt/estoque/app    código + dist + node_modules (substituído a cada atualização)
#   /opt/estoque/node   Node.js 22 (vem no pacote)
#   /var/lib/estoque    DADOS: banco, fotos, planilhas, backups diários e logs (nunca é apagado)
#   /var/backups/estoque/antes-de-atualizar-*   cópia do banco feita antes de cada atualização
#   /etc/default/estoque  variáveis desta máquina (BACKUP_DIR, AD_*…), nunca é sobrescrito
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Rode com sudo:  sudo ./instalar.sh"; exit 1; }
AQUI=$(cd "$(dirname "$0")" && pwd)
DESTINO=/opt/estoque
DADOS=/var/lib/estoque
PORTA=3001
NOVA=$(cat "$AQUI/app/VERSAO" 2>/dev/null || echo "?")
ATUAL=$(cat "$DESTINO/app/VERSAO" 2>/dev/null || echo "nenhuma")
echo "==> Versão instalada: $ATUAL  ->  nova: $NOVA"

echo "==> Usuário e pastas"
id estoque >/dev/null 2>&1 || useradd --system --home-dir "$DESTINO" --no-create-home --shell /usr/sbin/nologin estoque
mkdir -p "$DESTINO" "$DADOS"
chown estoque:estoque "$DADOS"
chmod 750 "$DADOS"
[ -f /etc/default/estoque ] || printf '# Variáveis do Estoque TI (uma por linha), ex.:\n# BACKUP_DIR=/mnt/backup/estoque\n' > /etc/default/estoque

if systemctl is-active --quiet estoque; then
  echo "==> Parando o app (ele consolida o banco antes de sair)"
  systemctl stop estoque
fi

if [ -f "$DADOS/estoque.db" ]; then
  BK="/var/backups/estoque/antes-de-atualizar-$(date +%Y%m%d-%H%M%S)"
  echo "==> Backup do banco em $BK"
  mkdir -p "$BK"
  cp -a "$DADOS"/estoque.db* "$BK/"
  # guarda só os 10 mais recentes
  ls -1dt /var/backups/estoque/antes-de-atualizar-* 2>/dev/null | tail -n +11 | xargs -r rm -rf
fi

echo "==> Copiando a nova versão"
rm -rf "$DESTINO/app.novo" "$DESTINO/node.novo" "$DESTINO/app.antigo" "$DESTINO/node.antigo"
cp -a "$AQUI/app" "$DESTINO/app.novo"
cp -a "$AQUI/node" "$DESTINO/node.novo"
chown -R root:root "$DESTINO/app.novo" "$DESTINO/node.novo"
if [ -d "$DESTINO/app" ]; then mv "$DESTINO/app" "$DESTINO/app.antigo"; fi
if [ -d "$DESTINO/node" ]; then mv "$DESTINO/node" "$DESTINO/node.antigo"; fi
mv "$DESTINO/app.novo" "$DESTINO/app"
mv "$DESTINO/node.novo" "$DESTINO/node"

echo "==> Serviço"
install -m 644 "$AQUI/estoque.service" /etc/systemd/system/estoque.service
systemctl daemon-reload
systemctl enable estoque >/dev/null 2>&1
systemctl start estoque

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow "$PORTA/tcp" >/dev/null
  echo "==> Firewall: porta $PORTA liberada"
fi

echo -n "==> Esperando o app responder"
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORTA/"; then
    echo " ok"
    IP=$(hostname -I | awk '{print $1}')
    echo
    echo "Pronto! Versão $NOVA no ar:  http://$IP:$PORTA"
    echo "Logs:  journalctl -u estoque -f   (e $DADOS/logs/)"
    rm -rf "$DESTINO/app.antigo" "$DESTINO/node.antigo"
    exit 0
  fi
  echo -n "."; sleep 1
done

echo
echo "O app não respondeu. Veja o erro com:  journalctl -u estoque -n 50"
if [ -d "$DESTINO/app.antigo" ]; then
  echo "Para voltar à versão anterior:"
  echo "  sudo systemctl stop estoque"
  echo "  sudo rm -rf $DESTINO/app $DESTINO/node"
  echo "  sudo mv $DESTINO/app.antigo $DESTINO/app && sudo mv $DESTINO/node.antigo $DESTINO/node"
  echo "  sudo systemctl start estoque"
fi
exit 1
