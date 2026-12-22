import { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/** What a company has used, against its plan's limits. Storage is filled in as those modules are built. */
export async function companyUsage(db: Db, companyId: string) {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, include: { plan: true } });
  const users = await db.user.count({ where: { companyId, status: 'ACTIVE' } });
  const leads = await db.lead.count({ where: { companyId } });
  const projects = await db.project.count({ where: { companyId } });
  const p = company.plan;
  return {
    plan: { id: p.id, name: p.name, modules: p.modules },
    items: [
      { key: 'users', label: 'User seats', used: users, limit: p.maxUsers, hint: 'Active users. Deactivating a user frees a seat.' },
      { key: 'leads', label: 'Leads', used: leads, limit: p.maxLeads, hint: 'Every lead ever created.' },
      { key: 'projects', label: 'Projects', used: projects, limit: p.maxProjects, hint: 'Every project ever created.' },
      { key: 'storage', label: 'File storage (GB)', used: 0, limit: p.storageGb, hint: 'Files your team uploads.' },
    ],
  };
}
