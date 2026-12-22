// Local development PostgreSQL (no install needed). Production uses a real PostgreSQL server.
// Uses pg_ctl so it also works from a Windows account with admin rights.
//   npm run db          start (first run also creates the data folder)
//   npm run db -- stop  stop
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const os = process.platform === 'win32' ? 'windows' : process.platform;
const pkgDir = resolve(import.meta.dirname, '../node_modules/@embedded-postgres', `${os}-${process.arch}`);
const bin = (n) => resolve(pkgDir, 'native/bin', n + (process.platform === 'win32' ? '.exe' : ''));

const root = resolve(import.meta.dirname, '../../..', '.data');
const dataDir = resolve(root, 'pg');
const PORT = '5433';

// pg_ctl start keeps its output handles open; ignore them so this script returns.
const start = () => {
  const r = spawnSync(bin('pg_ctl'), ['start', '-w', '-D', dataDir, '-o', `-p ${PORT}`, '-l', resolve(root, 'pg.log')], { stdio: 'ignore' });
  if (r.status !== 0) { console.error('PostgreSQL failed to start; see .data/pg.log'); process.exit(1); }
};

if (process.argv[2] === 'stop') {
  execFileSync(bin('pg_ctl'), ['stop', '-D', dataDir, '-m', 'fast'], { stdio: 'inherit' });
  process.exit(0);
}

if (!existsSync(dataDir)) {
  mkdirSync(root, { recursive: true });
  const pw = resolve(root, 'pw.txt');
  writeFileSync(pw, 'postgres');
  execFileSync(bin('initdb'), ['-D', dataDir, '-U', 'postgres', '--pwfile', pw, '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C'], { stdio: 'inherit' });
  rmSync(pw);
}

if (spawnSync(bin('pg_ctl'), ['status', '-D', dataDir]).status !== 0) start();
console.log(`PostgreSQL running on localhost:${PORT}. Stop it with: npm run db -- stop`);
