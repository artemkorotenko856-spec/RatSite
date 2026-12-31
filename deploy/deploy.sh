#!/usr/bin/env bash
# первый запуск на чистом VDS: bash deploy/deploy.sh
set -euo pipefail

DOMAIN="${DOMAIN:-webratdev.duckdns.org}"
APP=/opt/webrat
DATA=/var/lib/webrat

apt update
apt -y install curl git tar nginx certbot python3-certbot-nginx ufw
if ! node -v 2>/dev/null | grep -qE 'v(2[0-9]|[3-9][0-9])'; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt -y install nodejs
fi

id -u webrat >/dev/null 2>&1 || useradd -r -m -d "$APP" -s /usr/sbin/nologin webrat
mkdir -p "$DATA" /var/www/certbot
chown -R webrat:webrat "$DATA" "$APP"

cd "$APP"
[ -d .git ] || git clone https://github.com/artemkorotenko856-spec/RatSite.git .
chown -R webrat:webrat "$APP"
bash setup-go.sh

[ -f .env ] || { cp .env.example .env; chown webrat:webrat .env; echo "!! заполни $APP/.env и перезапусти"; }

certbot certonly --webroot -w /var/www/certbot -d "$DOMAIN" --agree-tos -m "admin@$DOMAIN" --non-interactive || \
  echo "!! сертификат не получен — проверь DNS и порт 80"

install -m 644 deploy/nginx.conf /etc/nginx/sites-available/webrat
sed -i "s/webratdev.duckdns.org/$DOMAIN/g" /etc/nginx/sites-available/webrat
ln -sf /etc/nginx/sites-available/webrat /etc/nginx/sites-enabled/webrat
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

install -m 644 deploy/webrat.service /etc/systemd/system/webrat.service
systemctl daemon-reload
systemctl enable --now webrat

ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable

echo "== готово: https://$DOMAIN"
curl -fsS "https://$DOMAIN/healthz" && echo " <- панель отвечает"
