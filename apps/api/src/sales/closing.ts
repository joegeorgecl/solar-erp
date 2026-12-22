import { BadRequestException } from '@nestjs/common';
import { StageKind } from '@prisma/client';
import { Tx } from '../prisma/prisma.service';

/**
 * When the company asks for approval before an order counts as won, a lead can only reach a "won" stage
 * through Close order (which asks for the documents and an approver's yes), never by a plain stage change.
 */
export async function assertCanMoveTo(tx: Tx, companyId: string, to: { kind: StageKind }) {
  if (to.kind !== 'WON') return;
  const c = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { closureApproval: true } });
  if (c.closureApproval) throw new BadRequestException('Closing an order needs approval. Use "Close order" on the lead to send the documents for approval.');
}
