import { Tx } from '../prisma/prisma.service';

export interface NotePayload {
  kind: string;
  title: string;
  body?: string | null;
  link?: string | null;
}

/** Tell people about something. The person who did it is never told about their own action. */
export async function notify(tx: Tx, companyId: string, actorId: string | null, userIds: (string | null | undefined)[], n: NotePayload) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x && x !== actorId))];
  if (!ids.length) return;
  await tx.notification.createMany({
    data: ids.map((userId) => ({ companyId, userId, kind: n.kind, title: n.title.slice(0, 200), body: n.body?.slice(0, 500) ?? null, link: n.link ?? null })),
  });
}

/** Active users who hold a permission (the built-in Admin role holds all of them). */
export async function usersWithPermission(tx: Tx, key: string) {
  const users = await tx.user.findMany({
    where: { status: 'ACTIVE', roles: { some: { role: { OR: [{ isSystem: true }, { permissions: { has: key } }] } } } },
    select: { id: true },
  });
  return users.map((u) => u.id);
}
