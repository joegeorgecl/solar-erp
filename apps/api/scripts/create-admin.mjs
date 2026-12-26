// Creates (or resets the password of) a platform admin: the login that manages client companies and plans.
// Use it once on a new database instead of the demo seed.
//   npm run create-admin -w apps/api -- you@yourcompany.com "Your Name"
// It asks for the password without showing it. Uses DATABASE_URL from the environment or apps/api/.env.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const envFile = resolve(import.meta.dirname, '../.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const [emailArg, ...nameParts] = process.argv.slice(2);
const email = emailArg?.trim().toLowerCase();
const givenName = nameParts.join(' ').trim(); // empty on a password reset keeps the current name
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run create-admin -w apps/api -- you@yourcompany.com "Your Name"');
  process.exit(1);
}

// One reader for both questions. Lines are queued, so none is lost even when they arrive together.
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
rl._writeToOutput = () => {}; // never echo what is typed
const lines = [];
const waiting = [];
rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
rl.on('close', () => waiting.splice(0).forEach((w) => w('')));
function askHidden(question) {
  process.stdout.write(question);
  return new Promise((done) => {
    const answer = (l) => { process.stdout.write('\n'); done(l); };
    lines.length ? answer(lines.shift()) : waiting.push(answer);
  });
}

const password = await askHidden('Password for ' + email + ' (at least 8 characters): ');
if (password.length < 8) { console.error('Too short. Nothing was changed.'); process.exit(1); }
const again = await askHidden('Type it again: ');
rl.close();
if (again !== password) { console.error('The two passwords do not match. Nothing was changed.'); process.exit(1); }

const db = new PrismaClient();
try {
  const taken = await db.user.findUnique({ where: { email } });
  if (taken) { console.error('That email already belongs to a company user. Use a different one.'); process.exit(1); }
  const passwordHash = await bcrypt.hash(password, 10);
  const existing = await db.platformAdmin.findUnique({ where: { email } });
  await db.platformAdmin.upsert({
    where: { email },
    update: { passwordHash, ...(givenName && { name: givenName }) },
    create: { email, name: givenName || 'Platform Owner', passwordHash },
  });
  console.log(existing ? `Password reset for ${email}.` : `Platform admin ${email} created. Log in with it to add client companies.`);
} finally {
  await db.$disconnect();
}
