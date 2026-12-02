#!/bin/sh
# Runs on the server, from the repo folder. $1 = the server's public IP.
set -e
SECRETS=~/doctoli/secrets/backend.env
if [ ! -f "$SECRETS" ]; then
  mkdir -p ~/doctoli/secrets && chmod 700 ~/doctoli/secrets
  {
    echo "MYSQL_ROOT_PASSWORD=$(openssl rand -hex 24)"
    echo "JWT_ACCESS_SECRET=$(openssl rand -hex 32)"
    echo "OTP_PEPPER=$(openssl rand -hex 32)"
    echo "QR_SIGNING_SECRET=$(openssl rand -hex 32)"
    echo "PAYMENT_WEBHOOK_SECRET=$(openssl rand -hex 32)"
    echo "FILE_ENCRYPTION_KEY=$(openssl rand -hex 32)"
  } > "$SECRETS"
  chmod 600 "$SECRETS"
  echo "Created $SECRETS"
fi
{ cat "$SECRETS"; echo "SERVER_IP=$1"; } > .env
LOCK=; command -v flock >/dev/null && LOCK="flock $HOME/doctoli/.build.lock"
$LOCK docker compose -p doctoli-backend up -d --build --remove-orphans
docker image prune -f >/dev/null
