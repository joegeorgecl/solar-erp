// Builds Solar ERP and packs it as one folder + zip for cPanel "Setup Node.js App".
//   npm run package:cpanel
// Output: deploy/solar-erp/ and deploy/solar-erp.zip
// On the server: upload and extract the zip into the app root, then "Run NPM Install".
// npm install runs `prisma generate`, which fetches the database engine that matches the server's Linux.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync, execSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'deploy', 'solar-erp');
const zip = resolve(root, 'deploy', 'solar-erp.zip');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });

console.log('Building the web app and the API...');
run('npm run build -w apps/web');
run('npm run build -w apps/api');

rmSync(out, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(out, { recursive: true });

// Same layout as the repo, so the API finds the web app at ../../web/dist.
cpSync(resolve(root, 'apps/api/dist'), resolve(out, 'api/dist'), { recursive: true });
cpSync(resolve(root, 'apps/web/dist'), resolve(out, 'web/dist'), { recursive: true });
mkdirSync(resolve(out, 'prisma'));
cpSync(resolve(root, 'apps/api/prisma/schema.prisma'), resolve(out, 'prisma/schema.prisma'));

const api = JSON.parse(readFileSync(resolve(root, 'apps/api/package.json'), 'utf8'));
const pkg = {
  name: 'solar-erp',
  version: api.version,
  private: true,
  main: 'server.js',
  engines: { node: '>=20.11' },
  scripts: { start: 'node server.js', postinstall: 'prisma generate' },
  // prisma (the CLI) is needed on the server only to generate the client for its Linux.
  dependencies: { ...api.dependencies, prisma: api.devDependencies.prisma },
  prisma: { schema: 'prisma/schema.prisma' },
  // Newer npm versions block install scripts unless listed; Prisma needs its own.
  allowScripts: Object.fromEntries(
    Object.entries(JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).allowScripts ?? {}).filter(([k]) => k.includes('prisma')),
  ),
};
writeFileSync(resolve(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

writeFileSync(
  resolve(out, 'server.js'),
  `// Startup file for cPanel "Setup Node.js App". Settings come from the app's environment variables.\nrequire('./api/dist/main.js');\n`,
);

writeFileSync(
  resolve(out, 'README.txt'),
  [
    'Solar ERP for cPanel. Full steps: docs/DEPLOY.md in the project.',
    '',
    'Setup Node.js App:  Node.js 20+  |  Application mode: Production',
    '                    Application startup file: server.js',
    'Environment variables: DATABASE_URL, APP_DATABASE_URL, JWT_SECRET, WEB_ORIGIN, NODE_ENV=production',
    'Then: Run NPM Install, then Restart.',
    '',
  ].join('\n'),
);

console.log('Zipping...');
// Windows 10+ ships bsdtar, which writes zip files (-a picks the format from the name).
// Name it directly: Git's GNU tar may come first on PATH and cannot write zip.
const tar = process.platform === 'win32' ? resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar';
execFileSync(tar, ['-a', '-c', '-f', zip, 'api', 'web', 'prisma', 'package.json', 'server.js', 'README.txt'], { cwd: out, stdio: 'inherit' });
if (!existsSync(zip)) throw new Error('Zip was not created');
console.log(`\nReady: ${zip}\nUpload it to the app root in cPanel and extract it there.`);
