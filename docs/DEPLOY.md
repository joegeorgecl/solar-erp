# Deploying Solar ERP

One Node.js app runs everything: the API answers `/api/...` and also serves the built web app.
The database is PostgreSQL on Supabase.

```
Browser ──► erp.yourdomain.com (Node.js app: API + web pages) ──► Supabase PostgreSQL
```

## VPS (recommended): app and database on one Ubuntu server

Everything runs on the VPS: Node.js app (PM2), PostgreSQL, Nginx with free HTTPS, firewall and nightly backups.
Supabase and Render are not needed for this.

**1. Log in to the VPS** from PowerShell (the IP and root password are in hPanel → VPS):
```powershell
ssh root@YOUR-VPS-IP
```

**2. Create the app user and a deploy key** (paste on the VPS):
```bash
adduser --disabled-password --gecos "" solar
sudo -u solar ssh-keygen -t ed25519 -N "" -f /home/solar/.ssh/id_ed25519
cat /home/solar/.ssh/id_ed25519.pub
```
Copy the line it prints. On GitHub: the `solar-erp` repository → **Settings → Deploy keys → Add deploy key**,
paste it, title `vps`, leave "Allow write access" **off**, and save.

**3. Download the code** (on the VPS):
```bash
sudo -u solar -H env GIT_SSH_COMMAND="ssh -o StrictHostKeyChecking=accept-new" git clone git@github.com:joegeorgecl/solar-erp.git /home/solar/solar-erp
```

**4. Point the domain (if you use one):** in the DNS of `calcus.in`, set an **A record** for `solar` to the VPS IP.
Wait until it points there before step 5 if you want HTTPS straight away.

**5. Run the setup** (10–15 minutes; it asks for the domain and an email):
```bash
bash /home/solar/solar-erp/scripts/vps-setup.sh
```

**6. Create your admin login** (on the VPS):
```bash
sudo -u solar -H bash -c 'cd /home/solar/solar-erp && npm run create-admin -- you@yourcompany.com "Your Name"'
```
Then open `https://solar.calcus.in` (or `http://VPS-IP`), log in, add a plan and your first client company.

**Updating later:** push the new version to GitHub from your PC, then on the VPS:
```bash
bash /home/solar/solar-erp/scripts/vps-update.sh
```
It backs up the database, pulls, builds, migrates and restarts.

**Useful commands on the VPS**

| | |
|---|---|
| App log | `sudo -u solar pm2 logs solar-erp --lines 50` |
| Restart app | `sudo -u solar pm2 restart solar-erp` |
| Backups | `ls -lh /var/backups/solar-erp` (nightly at 02:30, kept 14 days; copy some off the server now and then) |
| Settings / secrets | `/home/solar/solar-erp/apps/api/.env` (private; never commit) |

---

The rest of this guide covers hosting with Supabase as the database (cPanel, Render).

## 1. Database (Supabase): already done once

- Project created in region Mumbai; Data API, auto-grant and auto-RLS all **off**.
- Tables created with `npx prisma migrate deploy` using the **Session pooler** connection string.
- Restricted role secured in the SQL Editor: `ALTER ROLE crm_app WITH PASSWORD '...';`

When a new version adds database changes, run the same migrate command again before (or right after) deploying:

```powershell
cd "D:\Babu ERP\apps\api"
$env:DATABASE_URL="<session pooler string, postgres.<ref> user>"
npx prisma migrate deploy
```

## 2. Your admin login (once)

This creates the platform admin who adds client companies and assigns plans. It does **not** add demo data.
Never run `npm run seed` against Supabase: that loads the demo companies.

```powershell
cd "D:\Babu ERP"
$env:DATABASE_URL="<session pooler string, postgres.<ref> user>"
npm run create-admin -- you@yourcompany.com "Your Name"
```

It asks for the password twice without showing it. Running it again with the same email resets the password.

## 3. Settings (environment variables) on the host

| Name | Value |
|---|---|
| `DATABASE_URL` | Session pooler string with the `postgres.<project-ref>` user and its password |
| `APP_DATABASE_URL` | The same string with the `crm_app.<project-ref>` user and the crm_app password |
| `JWT_SECRET` | A long random secret (48+ characters). Changing it logs everyone out. |
| `WEB_ORIGIN` | `https://erp.yourdomain.com` |
| `NODE_ENV` | `production` |

`PORT` is usually set by the host; otherwise the app uses 3000.
Make a secret in PowerShell with:
`[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))`

Passwords in connection strings must not contain `@ : / # ?`. Use letters and numbers.

## 4. Hosting the app

### cPanel ("Setup Node.js App"): main option
1. **On your PC**, build the package:
   ```powershell
   cd "D:\Babu ERP"; npm run package:cpanel
   ```
   This makes `deploy\solar-erp.zip` (website + API, about 0.6 MB; no secrets inside).
2. **cPanel → Domains**: create the subdomain, for example `erp.yourdomain.com`.
3. **cPanel → Setup Node.js App → Create Application**:
   - Node.js version: the newest offered, 20 or higher
   - Application mode: **Production**
   - Application root: `solar-erp` (a folder in your home directory, not inside `public_html`)
   - Application URL: `erp.yourdomain.com`
   - Application startup file: `server.js`
   - Click **Create**.
4. **cPanel → File Manager**: open the `solar-erp` folder, upload `solar-erp.zip`, right-click → **Extract**, then delete the zip.
   The folder should now hold `server.js`, `package.json`, `api`, `web` and `prisma`.
5. Back in **Setup Node.js App → Edit** the app → **Environment variables**: add each one from step 3 above.
6. Click **Run NPM Install** and wait until it finishes (a few minutes; it also prepares the database engine for the server).
7. Click **Restart**, then open `https://erp.yourdomain.com`.
8. **cPanel → SSL/TLS Status** (or AutoSSL): make sure the subdomain has a certificate.

**Updating to a new version:** run `npm run package:cpanel` again, upload and extract the new zip over the old files
(replace when asked), run the database migration if the release has one (step 1), click **Run NPM Install**, then **Restart**.

If the app does not start: Setup Node.js App shows a log file path (often `stderr.log` in the app root).
"Authentication failed" there means a wrong `DATABASE_URL` / `APP_DATABASE_URL`.

### Other hosts (Render, a VPS, Hostinger Node.js apps)
Commands (the same on every host):

| | |
|---|---|
| Node version | 20 or newer (22 recommended) |
| Install | `npm install` |
| Build | `npm run build` |
| Start | `npm start` |

#### Hostinger (Business or Cloud plan: hPanel → Websites → Node.js)
1. Add a Node.js app. Connect the GitHub repository, or upload a zip of the project **without** `node_modules`, `dist`, `.data` and `.env`.
2. Framework/preset: Express or "Other". Fill in the install, build and start commands above. Root folder: the project root.
3. Add the environment variables from step 3.
4. Deploy, then attach the domain (for example `erp.yourdomain.com`) and turn on SSL.

#### Render (when the hosting has no Node.js)
1. render.com → New → Web Service → connect the GitHub repository.
2. Runtime Node, build command `npm install && npm run build`, start command `npm start`, region Singapore.
3. Add the environment variables; deploy.
4. Settings → Custom domain: add `erp.yourdomain.com`, then in Hostinger DNS add the CNAME record Render shows. SSL is automatic.

## 5. After the first deploy
1. Open `https://erp.yourdomain.com` and log in with the admin from step 2.
2. Platform → Companies → add the first client company, choose its plan, and set its admin login.
3. Give that admin their email and password; they add their own staff.

## Checking it works
- `https://erp.yourdomain.com/api/auth/me` should answer `401` (the API is up and asks for a login).
- If login says "Something went wrong", check the host's logs: a wrong `DATABASE_URL` / `APP_DATABASE_URL` shows up as "Authentication failed".
