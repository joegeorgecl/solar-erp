import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthContext } from '../common/auth';
import { Tx } from '../prisma/prisma.service';

/**
 * Which leads this person may see:
 *  - leads.view_all  → every lead in the company
 *  - leads.view_team → their own, plus leads of people in teams they belong to or lead, plus people reporting to them
 *  - leads.view_own  → leads where they are the sales executive, telecaller or manager, or that they created
 * (Row-level security already limits everything to the company; this narrows it inside the company.)
 */
export async function leadScope(tx: Tx, auth: AuthContext): Promise<Prisma.LeadWhereInput> {
  const can = (k: string) => auth.permissions.has(k);
  if (can('leads.view_all')) return {};
  // A lead is someone's own when they are its sales executive, telecaller or manager, or made it.
  const own: Prisma.LeadWhereInput[] = [{ assignedToId: auth.id }, { telecallerId: auth.id }, { managerId: auth.id }, { createdById: auth.id }];
  if (can('leads.view_team')) {
    const ids = await teamUserIds(tx, auth.id);
    return { OR: [...own, { assignedToId: { in: ids } }, { telecallerId: { in: ids } }] };
  }
  if (can('leads.view_own')) return { OR: own };
  throw new ForbiddenException('You do not have permission to see leads');
}

export async function teamUserIds(tx: Tx, userId: string) {
  const teams = await tx.team.findMany({
    where: { OR: [{ leaderId: userId }, { members: { some: { userId } } }] },
    select: { members: { select: { userId: true } } },
  });
  const reports = await tx.user.findMany({ where: { managerId: userId }, select: { id: true } });
  return [...new Set([userId, ...teams.flatMap((t) => t.members.map((m) => m.userId)), ...reports.map((r) => r.id)])];
}
