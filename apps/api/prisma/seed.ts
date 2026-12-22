// Demo data: plans, one platform admin and two demo companies.
// Run: npm run seed   (safe to run again; it skips what already exists)
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { provisionCompany } from '../src/platform/provision';

const db = new PrismaClient();

// Development-only logins. Change or remove before going live.
const DEMO_PASSWORD = 'Demo@1234';

async function main() {
  const plans = [
    { code: 'basic', name: 'Basic', priceMonthly: 2000, maxUsers: 5, maxLeads: 2000, maxProjects: 100, storageGb: 2, modules: ['sales'], sortOrder: 1 },
    { code: 'standard', name: 'Standard', priceMonthly: 5000, maxUsers: 10, maxLeads: 10000, maxProjects: 500, storageGb: 10, modules: ['sales', 'operations', 'coordinator', 'documentation'], sortOrder: 2 },
    { code: 'premium', name: 'Premium', priceMonthly: 10000, maxUsers: 20, maxLeads: 20000, maxProjects: 1000, storageGb: 20, modules: ['sales', 'operations', 'coordinator', 'documentation', 'inventory', 'amc', 'whatsapp', 'hr'], sortOrder: 3 },
  ];
  for (const p of plans) await db.plan.upsert({ where: { code: p.code }, update: {}, create: p });

  await db.platformAdmin.upsert({
    where: { email: 'owner@babuerp.local' },
    update: {},
    create: { email: 'owner@babuerp.local', name: 'Platform Owner', passwordHash: await bcrypt.hash(DEMO_PASSWORD, 10) },
  });

  const demo = [
    { code: 'SUNRISE', name: 'Sunrise Solar Pvt Ltd', plan: 'premium', admin: { name: 'Sunrise Admin', email: 'admin@sunrise.local' } },
    { code: 'GREEN', name: 'Green Energy Co', plan: 'basic', admin: { name: 'Green Admin', email: 'admin@green.local' } },
  ];
  for (const c of demo) {
    if (await db.company.findUnique({ where: { code: c.code } })) continue;
    const plan = await db.plan.findUniqueOrThrow({ where: { code: c.plan } });
    await provisionCompany(db, { code: c.code, name: c.name, planId: plan.id, admin: { ...c.admin, password: DEMO_PASSWORD } });
  }
  console.log('Seed done. Logins (password Demo@1234): owner@babuerp.local, admin@sunrise.local, admin@green.local');
}

main().finally(() => db.$disconnect());
