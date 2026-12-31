import 'reflect-metadata';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Load .env (Prisma reads it on its own; Nest doesn't).
const envFile = resolve(__dirname, '../.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ErrorsFilter } from './common/errors.filter';

async function bootstrap() {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not set');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true }); // raw body: WhatsApp webhook signatures
  app.useBodyParser('json', { limit: '6mb' }); // visit photos arrive as base64 JSON
  app.setGlobalPrefix('api');
  app.enableCors({ origin: process.env.WEB_ORIGIN?.split(',') ?? true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ErrorsFilter());
  serveWeb(app);
  const port = Number(process.env.PORT ?? 3000);
  // HOST=127.0.0.1 on a VPS behind Nginx keeps the app unreachable from outside except through Nginx.
  if (process.env.HOST) await app.listen(port, process.env.HOST);
  else await app.listen(port);
  console.log(`API ready on http://localhost:${port}/api`);
}
/**
 * In production one server runs everything: if the web app has been built (apps/web/dist),
 * serve its files and send every other non-API page to index.html so app links work.
 * In development Vite serves the web app instead, and this does nothing.
 */
function serveWeb(app: NestExpressApplication) {
  const webDir = process.env.WEB_DIST ?? resolve(__dirname, '../../web/dist');
  const indexFile = resolve(webDir, 'index.html');
  if (!existsSync(indexFile)) return;
  // Built file names carry a content hash, so they can be cached for a long time.
  app.useStaticAssets(webDir, { index: false, maxAge: '30d', immutable: true });
  app.use((req: any, res: any, next: () => void) => {
    if (req.method !== 'GET' || req.path === '/api' || req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });
  console.log(`Serving the web app from ${webDir}`);
}

bootstrap();
