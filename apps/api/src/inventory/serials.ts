import { BadRequestException } from '@nestjs/common';
import { Prisma, SerialStatus } from '@prisma/client';
import { Tx } from '../prisma/prisma.service';

/** Serial numbers as typed: trimmed, upper case, blanks dropped. Refuses the same one twice. */
export function cleanSerials(list: string[] | undefined | null, itemName: string): string[] {
  const out = (list ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const dup = out.find((s, i) => out.indexOf(s) !== i);
  if (dup) throw new BadRequestException(`${itemName}: serial ${dup} is entered twice`);
  const long = out.find((s) => s.length > 60);
  if (long) throw new BadRequestException(`${itemName}: serial ${long.slice(0, 20)}… is too long`);
  return out;
}

interface ItemRef { id: string; name: string; serialTracked: boolean }

const LABEL: Record<SerialStatus, string> = { IN_STOCK: 'in stock', DISPATCHED: 'sent to a site', RETURNED: 'back from a site, not checked', DAMAGED: 'damaged', WRITTEN_OFF: 'written off' };

/** A serial-tracked item moves in whole units, and every unit needs its serial number. */
function exactCount(item: ItemRef, qty: number, serials: string[]) {
  if (!Number.isInteger(qty)) throw new BadRequestException(`${item.name} is tracked by serial number, so it moves in whole units`);
  if (serials.length !== qty) throw new BadRequestException(`${item.name}: enter ${qty} serial number${qty === 1 ? '' : 's'} (${serials.length} given)`);
}

/** Goods in: new serials, refused if the item already has them. */
export async function serialsIn(
  tx: Tx, companyId: string, item: ItemRef, qty: number, list: string[] | undefined,
  at: { warehouseId: string; poId?: string | null; required: boolean; note?: string | null },
) {
  if (!item.serialTracked) return;
  const serials = cleanSerials(list, item.name);
  if (at.required || serials.length) exactCount(item, qty, serials);
  if (!serials.length) return;
  const taken = await tx.itemSerial.findMany({ where: { itemId: item.id, serial: { in: serials } }, select: { serial: true, status: true } });
  if (taken.length) throw new BadRequestException(`${item.name}: serial ${taken[0].serial} is already recorded (${LABEL[taken[0].status]})`);
  await tx.itemSerial.createMany({
    data: serials.map((serial) => ({ companyId, itemId: item.id, serial, status: 'IN_STOCK' as const, warehouseId: at.warehouseId, poId: at.poId ?? null, receivedAt: new Date(), note: at.note ?? null })),
  });
}

/**
 * Moves serials that must already be in a given state (and place) to a new one.
 * With `exact`, there must be one serial per unit; otherwise serials are optional, but never more than the units.
 * With `createMissing`, a serial not yet recorded (stock from before tracking began) is recorded as it goes.
 */
export async function moveSerials(
  tx: Tx, companyId: string, item: ItemRef, qty: number, list: string[] | undefined,
  o: {
    exact: boolean;
    from: SerialStatus[];
    where?: Prisma.ItemSerialWhereInput;
    to: Prisma.ItemSerialUncheckedUpdateManyInput & { status: SerialStatus };
    createMissing?: boolean;
    place: string; // for messages: "at Main warehouse", "on this project"
  },
) {
  if (!item.serialTracked) return;
  const serials = cleanSerials(list, item.name);
  if (o.exact) exactCount(item, qty, serials);
  else if (serials.length > qty) throw new BadRequestException(`${item.name}: ${serials.length} serials given for ${qty} unit${qty === 1 ? '' : 's'}`);
  if (!serials.length) return;
  const found = await tx.itemSerial.findMany({ where: { itemId: item.id, serial: { in: serials } } });
  for (const s of found) {
    const ok = o.from.includes(s.status) && Object.entries(o.where ?? {}).every(([k, v]) => (s as Record<string, unknown>)[k] === v);
    if (!ok) throw new BadRequestException(`${item.name}: serial ${s.serial} is ${LABEL[s.status]}${o.from.includes(s.status) ? ', but not ' + o.place : ''}`);
  }
  const missing = serials.filter((x) => !found.some((s) => s.serial === x));
  if (missing.length && !o.createMissing) throw new BadRequestException(`${item.name}: serial ${missing[0]} is not recorded ${o.place}`);
  if (found.length) await tx.itemSerial.updateMany({ where: { id: { in: found.map((s) => s.id) } }, data: o.to });
  if (missing.length) {
    const t = o.to as Record<string, unknown>;
    await tx.itemSerial.createMany({
      data: missing.map((serial) => ({
        companyId, itemId: item.id, serial, status: o.to.status,
        warehouseId: (t.warehouseId as string | null | undefined) ?? null, projectId: (t.projectId as string | null | undefined) ?? null,
        dispatchId: (t.dispatchId as string | null | undefined) ?? null, dispatchedAt: (t.dispatchedAt as Date | undefined) ?? null, note: (t.note as string | null | undefined) ?? null,
      })),
    });
  }
}
