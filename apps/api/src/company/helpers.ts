import { BadRequestException } from '@nestjs/common';
import { Tx } from '../prisma/prisma.service';
import { AuthContext } from '../common/auth';

/**
 * Check that ids sent by the browser belong to this company.
 * Row-level security hides other companies' rows, so a foreign id simply isn't found here.
 * (Foreign keys alone don't stop cross-company links, so this check matters.)
 */
export async function ensureIds(
  model: { count(args: { where: { id: { in: string[] } } }): Promise<number> },
  ids: string[] | undefined,
  label: string,
) {
  if (!ids?.length) return;
  const unique = [...new Set(ids)];
  if ((await model.count({ where: { id: { in: unique } } })) !== unique.length) {
    throw new BadRequestException(`Unknown ${label}`);
  }
}

export function audit(tx: Tx, auth: AuthContext, action: string, entity: string, entityId?: string, data?: object) {
  return tx.auditLog.create({
    data: { companyId: auth.companyId, userId: auth.id, action, entity, entityId, data: data as any },
  });
}
