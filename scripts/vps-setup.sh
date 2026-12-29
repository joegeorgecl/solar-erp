#!/usr/bin/env bash
# One-time setup of Solar ERP on a fresh Ubuntu 22.04/24.04 VPS. Run as root, from the cloned repo:
#   bash /home/solar/solar-erp/scripts/vps-setup.sh
# Installs Node.js 22, PostgreSQL, Nginx, PM2 and certbot; creates the database with strong random
# passwords; builds and starts the app; adds HTTPS (when a domain is given) and nightly backups.
# Safe to run again: existing passwords and data are kept.
set -euo pipefail

APP_USER=solar
APP_DIR=/home/$APP_USER/solar-erp
DB_NAME=solar_erp
DB_OWNER=solar_owner
BACKUP_DIR=/var/backups/solar-erp
ENV_FILE=$APP_DIR/apps/api/.env

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
as_app() { sudo -u "$APP_USER" -H bash -lc "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Run this as root (sudo bash $0)."; exit 1; }
id "$APP_USER" >/dev/null 2>&1 || { echo "User '$APP_USER' is missing. Follow docs/DEPLOY.md: create it and clone the repo first."; exit 1; }
[ -f "$APP_DIR/package.json" ] || { echo "No app found in $APP_DIR. Clone the repo there first (docs/DEPLOY.md)."; exit 1; }

read -rp "Domain for the ERP (e.g. solar.calcus.in), or leave empty to use the server IP for now: " DOMAIN
EMAIL=""
if [ -n "$DOMAIN" ]; then
  read -rp "Email for the free HTTPS certificate notices: " EMAIL
fi

say "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git nginx postgresql postgresql-contrib ufw certbot python3-certbot-nginx openssl

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  say "Installing Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
command -v pm2 >/dev/null || npm install -g pm2

say "Preparing the database"
systemctl enable --now postgresql
if [ -f "$ENV_FILE" ]; then
  echo "Keeping the existing settings in $ENV_FILE."
else
  OWNER_PW=$(openssl rand -hex 24)
  APP_PW=$(openssl rand -hex 24)
  JWT=$(openssl rand -hex 48)
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$DB_OWNER') THEN
    CREATE ROLE $DB_OWNER LOGIN PASSWORD '$OWNER_PW';
  ELSE
    ALTER ROLE $DB_OWNER LOGIN PASSWORD '$OWNER_PW';
  END IF;
  -- Created here with a strong password, so the migration does not create it with the development one.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_app') THEN
    CREATE ROLE crm_app LOGIN PASSWORD '$APP_PW';
  ELSE
    ALTER ROLE crm_app LOGIN PASSWORD '$APP_PW';
  END IF;
END \$\$;
SQL
  if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q 1; then
    sudo -u postgres createdb -O "$DB_OWNER" "$DB_NAME"
  fi
  ORIGIN="http://$(hostname -I | awk '{print $1}')"
  [ -n "$DOMAIN" ] && ORIGIN="https://$DOMAIN"
  install -m 600 -o "$APP_USER" -g "$APP_USER" /dev/null "$ENV_FILE"
  cat >"$ENV_FILE" <<ENV
# Written by scripts/vps-setup.sh. Keep private.
DATABASE_URL="postgresql://$DB_OWNER:$OWNER_PW@127.0.0.1:5432/$DB_NAME"
APP_DATABASE_URL="postgresql://crm_app:$APP_PW@127.0.0.1:5432/$DB_NAME"
JWT_SECRET="$JWT"
PORT=3000
HOST=127.0.0.1
NODE_ENV=production
WEB_ORIGIN="$ORIGIN"
ENV
  echo "Database and settings created (passwords are random and stored only in $ENV_FILE)."
fi

say "Building the app (a few minutes)"
as_app "cd $APP_DIR && npm install --include=dev --no-audit --no-fund && npm run build"

say "Creating or updating the database tables"
as_app "cd $APP_DIR/apps/api && set -a && . ./.env && set +a && npx prisma migrate deploy"

say "Starting the app with PM2"
if as_app "pm2 describe solar-erp" >/dev/null 2>&1; then
  as_app "pm2 restart solar-erp --update-env"
else
  as_app "cd $APP_DIR && pm2 start npm --name solar-erp -- start"
fi
as_app "pm2 save"
pm2 startup systemd -u "$APP_USER" --hp "/home/$APP_USER" >/dev/null

say "Configuring Nginx"
cat >/etc/nginx/sites-available/solar-erp <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN:-_};
    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/solar-erp /etc/nginx/sites-enabled/solar-erp
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

say "Firewall: allowing only SSH, HTTP and HTTPS"
ufw allow OpenSSH >/dev/null
ufw allow 'Nginx Full' >/dev/null
ufw --force enable >/dev/null

if [ -n "$DOMAIN" ]; then
  say "Getting the HTTPS certificate for $DOMAIN"
  if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect; then
    echo "HTTPS is on."
  else
    echo "Could not get the certificate yet. Check that $DOMAIN points to this server's IP, then run:"
    echo "  certbot --nginx -d $DOMAIN --redirect"
  fi
fi

say "Nightly database backup (kept 14 days in $BACKUP_DIR)"
install -d -m 700 -o postgres -g postgres "$BACKUP_DIR"
cat >/etc/cron.d/solar-erp-backup <<CRON
# Solar ERP: database backup every night at 02:30 server time; files older than 14 days are removed.
30 2 * * * postgres pg_dump -Fc $DB_NAME > $BACKUP_DIR/${DB_NAME}-\$(date +\%F).dump && find $BACKUP_DIR -name '*.dump' -mtime +14 -delete
CRON
chmod 644 /etc/cron.d/solar-erp-backup

say "Checking"
sleep 3
if [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/auth/me)" = "401" ]; then
  echo "The app is running."
else
  echo "The app did not answer yet. See its log with:  sudo -u $APP_USER pm2 logs solar-erp --lines 50"
fi

cat <<DONE

Done. Next:
  1. Create your admin login:
       sudo -u $APP_USER -H bash -c 'cd $APP_DIR && npm run create-admin -- you@yourcompany.com "Your Name"'
  2. Open ${DOMAIN:+https://$DOMAIN}${DOMAIN:-http://<this server's IP>} and log in.
Updates later:  bash $APP_DIR/scripts/vps-update.sh
DONE
