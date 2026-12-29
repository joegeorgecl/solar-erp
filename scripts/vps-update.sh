#!/usr/bin/env bash
# Installs the latest pushed version of Solar ERP on the VPS. Run as root:
#   bash /home/solar/solar-erp/scripts/vps-update.sh
# Takes a database backup first, then pulls, builds, migrates and restarts.
set -euo pipefail

APP_USER=solar
APP_DIR=/home/$APP_USER/solar-erp
BACKUP_DIR=/var/backups/solar-erp
as_app() { sudo -u "$APP_USER" -H bash -lc "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Run this as root (sudo bash $0)."; exit 1; }

echo "==> Backing up the database first"
install -d -m 700 -o postgres -g postgres "$BACKUP_DIR"
sudo -u postgres bash -c "pg_dump -Fc solar_erp > $BACKUP_DIR/solar_erp-before-update-$(date +%F-%H%M).dump"

echo "==> Getting the latest code"
as_app "cd $APP_DIR && git pull --ff-only"

echo "==> Building"
as_app "cd $APP_DIR && npm install --include=dev --no-audit --no-fund && npm run build"

echo "==> Updating the database tables"
as_app "cd $APP_DIR/apps/api && set -a && . ./.env && set +a && npx prisma migrate deploy"

echo "==> Restarting"
as_app "pm2 restart solar-erp --update-env"
sleep 3
if [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/auth/me)" = "401" ]; then
  echo "Updated and running."
else
  echo "The app did not answer. Log:  sudo -u $APP_USER pm2 logs solar-erp --lines 50"
  exit 1
fi
