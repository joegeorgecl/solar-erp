import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { DEFAULT_ROLES } from '../common/permissions';
import { ensureSalesDefaults } from '../sales/defaults';
import { KSEB_SECTIONS } from '../sales/kseb-sections';
import { seedForms } from '../forms/forms';
import { standardDocsData } from '../sales/doc-checklist';
import { standardSkuLists } from '../inventory/sku-lists';

export interface NewCompany {
  code: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  gstin?: string;
  planId: string;
  admin: { name: string; email: string; password: string };
}

/** Create a client company with its default roles and first admin user, all in one transaction. */
export async function provisionCompany(db: PrismaClient, input: NewCompany) {
  const { admin, ...company } = input;
  // Hash before the transaction: it is slow CPU work and needs no database.
  const passwordHash = await bcrypt.hash(admin.password, 10);
  // Few round trips (one insert for all roles), since the database may be far from the server.
  return db.$transaction(async (tx) => {
    const c = await tx.company.create({ data: { ...company, code: company.code.toUpperCase(), ...standardDocsData(), ...standardSkuLists() } });
    await tx.role.createMany({
      data: DEFAULT_ROLES.map((r) => ({
        companyId: c.id, name: r.name, description: r.description, permissions: r.permissions, isSystem: !!r.isSystem, maxDiscount: r.maxDiscount ?? 0,
      })),
    });
    const adminRole = await tx.role.findFirstOrThrow({ where: { companyId: c.id, isSystem: true } });
    const user = await tx.user.create({
      data: {
        companyId: c.id,
        email: admin.email.trim().toLowerCase(),
        name: admin.name,
        passwordHash,
        roles: { create: { companyId: c.id, roleId: adminRole.id } },
      },
    });
    await ensureSalesDefaults(tx, c.id);
    await tx.ksebSection.createMany({ data: KSEB_SECTIONS.map(([code, name]) => ({ companyId: c.id, code, name })) });
    await seedForms(tx, c.id);
    await tx.auditLog.create({
      data: { companyId: c.id, action: 'company.create', entity: 'company', entityId: c.id, data: { admin: user.email } },
    });
    return c;
  }, { timeout: 30_000 });
}
