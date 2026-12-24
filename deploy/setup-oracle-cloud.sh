#!/usr/bin/env bash
set -euo pipefail

# Shashi Tech Cloud Streaming — Oracle Cloud Linux (Ubuntu 22.04/24.04) Setup Script
# Run as a sudo-capable user on your provisioned OCI Compute VM.
# Supports both ARM64 (VM.Standard.A1.Flex Always Free) and AMD64 shapes.

APP_DIR="/opt/shashitech"
DATA_DIR="/var/lib/shashitech"
APP_USER="shashitech"

echo "=== [1/7] Installing system packages, FFmpeg, FFprobe, and Caddy ==="
sudo apt-get update -y
sudo apt-get install -y curl git ffmpeg sqlite3 ufw ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

# Install Node.js 22 LTS (required for built-in node:sqlite)
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# Install Caddy for automatic HTTPS
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y caddy
fi

echo "=== [2/7] Creating least-privilege service user and persistent storage ==="
if ! id "$APP_USER" >/dev/null 2>&1; then
  sudo useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
fi

sudo mkdir -p "$APP_DIR" "$DATA_DIR"/{videos,thumbnails,uploads,run,backups,logs}
sudo chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
sudo chmod 750 "$DATA_DIR"

echo "=== [3/7] Installing application dependencies ==="
# Expects repository files already cloned/copied into $APP_DIR
sudo chown -R "$APP_USER:$APP_USER" "$APP_DIR"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && npm ci"

echo "=== [4/7] Preparing environment file ==="
if [ ! -f "$APP_DIR/.env" ]; then
  SESSION_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  STREAM_KEY_ENCRYPTION_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  sudo -u "$APP_USER" tee "$APP_DIR/.env" >/dev/null <<EOF
PORT=3000
NODE_ENV=production
SERVE_STATIC=true
ADMIN_EMAIL=admin@shashitech.com
ADMIN_PASSWORD=
SESSION_SECRET=${SESSION_SECRET}
STREAM_KEY_ENCRYPTION_KEY=${STREAM_KEY_ENCRYPTION_KEY}
APP_URL=https://YOUR-SITE.netlify.app
ALLOWED_ORIGINS=https://YOUR-SITE.netlify.app
DATA_DIR=${DATA_DIR}
VIDEOS_DIR=${DATA_DIR}/videos
THUMBNAILS_DIR=${DATA_DIR}/thumbnails
UPLOADS_DIR=${DATA_DIR}/uploads
RUN_DIR=${DATA_DIR}/run
BACKUPS_DIR=${DATA_DIR}/backups
LOGS_DIR=${DATA_DIR}/logs
MAX_CONCURRENT_STREAMS=2
EOF
  sudo chmod 600 "$APP_DIR/.env"
  echo "Generated $APP_DIR/.env with fresh random encryption keys."
  echo "EDIT $APP_DIR/.env to set your real Netlify URL in APP_URL and ALLOWED_ORIGINS."
fi

echo "=== [5/7] Configuring firewall (UFW) ==="
# Note: Also open TCP ports 80 and 443 in your OCI VCN Security List!
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

echo "=== [6/7] Installing systemd service & daily backup cron ==="
sudo cp "$APP_DIR/deploy/shashitech-streaming.service" /etc/systemd/system/shashitech-streaming.service
sudo chmod +x "$APP_DIR/deploy/backup.sh"
sudo systemctl daemon-reload
sudo systemctl enable shashitech-streaming
sudo systemctl restart shashitech-streaming

(sudo crontab -u "$APP_USER" -l 2>/dev/null | grep -v 'backup.sh'; echo "0 3 * * * $APP_DIR/deploy/backup.sh >> $DATA_DIR/logs/backup.log 2>&1") | sudo crontab -u "$APP_USER" -

echo "=== [7/7] Done ==="
echo "FFmpeg:  $(ffmpeg -version | head -n 1)"
echo "Node.js: $(node -v)"
echo "Service: sudo systemctl status shashitech-streaming"
echo "Next: Configure /etc/caddy/Caddyfile from $APP_DIR/deploy/Caddyfile.example and run: sudo systemctl reload caddy"
