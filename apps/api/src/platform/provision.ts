import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { DEFAULT_ROLES } from '../common/permissions';
import { ensureSalesDefaults } from '../sales/defaults';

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
  return db.$transaction(async (tx) => {
    const c = await tx.company.create({ data: { ...company, code: company.code.toUpperCase() } });
    const roles = await Promise.all(
      DEFAULT_ROLES.map((r) =>
        tx.role.create({
          data: { companyId: c.id, name: r.name, description: r.description, permissions: r.permissions, isSystem: !!r.isSystem, maxDiscount: r.maxDiscount ?? 0 },
        }),
      ),
    );
    const adminRole = roles.find((r) => r.isSystem)!;
    const user = await tx.user.create({
      data: {
        companyId: c.id,
        email: admin.email.trim().toLowerCase(),
        name: admin.name,
        passwordHash: await bcrypt.hash(admin.password, 10),
        roles: { create: { companyId: c.id, roleId: adminRole.id } },
      },
    });
    await ensureSalesDefaults(tx, c.id);
    await tx.auditLog.create({
      data: { companyId: c.id, action: 'company.create', entity: 'company', entityId: c.id, data: { admin: user.email } },
    });
    return c;
  });
}
