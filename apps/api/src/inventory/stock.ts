import { BadRequestException } from '@nestjs/common';
import { MoveType, Prisma } from '@prisma/client';
import { Tx } from '../prisma/prisma.service';

/** Quantities are kept to 3 decimals (metres of cable, kilos of wire). */
export const q3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : typeof d === 'number' ? d : d.toNumber());

/** Every company gets one warehouse to start with, so stock always has somewhere to live. */
export async function ensureInventoryDefaults(tx: Tx, companyId: string) {
  if (await tx.warehouse.count()) return;
  await tx.warehouse.create({ data: { companyId, code: 'WH-1', name: 'Main warehouse', isDefault: true } });
}

export interface Move {
  companyId: string;
  warehouseId: string;
  itemId: string;
  type: MoveType;
  qty: number; // signed
  unitCost?: number | null;
  projectId?: string | null;
  poId?: string | null;
  dispatchId?: string | null;
  receiptId?: string | null; // goods received without a PO
  reference?: string | null;
  note?: string | null;
  userId?: string | null;
  /** DISPATCH only: the units were reserved, so reserved goes down with on-hand. */
  fromReserved?: boolean;
}

/**
 * The one way stock changes: writes the ledger row and updates the running totals together.
 * Refuses anything that would leave on-hand below what is reserved, or any total below zero.
 */
export async function applyMove(tx: Tx, m: Move) {
  if (!m.qty) return;
  const lvl = await tx.stockLevel.upsert({
    where: { warehouseId_itemId: { warehouseId: m.warehouseId, itemId: m.itemId } },
    create: { companyId: m.companyId, warehouseId: m.warehouseId, itemId: m.itemId },
    update: {},
    include: { item: { select: { name: true, unit: true } }, warehouse: { select: { name: true } } },
  });
  let onHand = num(lvl.onHand), reserved = num(lvl.reserved), damaged = num(lvl.damaged);
  switch (m.type) {
    case 'RESERVE':
    case 'UNRESERVE':
      reserved = q3(reserved + m.qty);
      break;
    case 'DAMAGED':
    case 'SCRAP':
      damaged = q3(damaged + m.qty);
      break;
    case 'DISPATCH':
      onHand = q3(onHand + m.qty);
      if (m.fromReserved) reserved = q3(reserved + m.qty);
      break;
    default:
      onHand = q3(onHand + m.qty);
  }
  const what = `${lvl.item.name} at ${lvl.warehouse.name}`;
  if (onHand < 0) throw new BadRequestException(`Not enough ${what}: only ${num(lvl.onHand)} ${lvl.item.unit} in stock`);
  if (reserved < 0) throw new BadRequestException(`Not enough reserved ${what}`);
  if (reserved > onHand) throw new BadRequestException(`Not enough free ${what}: ${q3(num(lvl.onHand) - num(lvl.reserved))} ${lvl.item.unit} free, the rest is held for projects`);
  if (damaged < 0) throw new BadRequestException(`Not that much damaged ${what}`);
  await tx.stockLevel.update({ where: { id: lvl.id }, data: { onHand, reserved, damaged } });
  await tx.stockMove.create({
    data: {
      companyId: m.companyId, warehouseId: m.warehouseId, itemId: m.itemId, type: m.type, qty: q3(m.qty), unitCost: m.unitCost ?? null,
      projectId: m.projectId ?? null, poId: m.poId ?? null, dispatchId: m.dispatchId ?? null, receiptId: m.receiptId ?? null, reference: m.reference ?? null, note: m.note ?? null, userId: m.userId ?? null,
    },
  });
}

/** Free units (on hand, not held for anyone) of one item in one warehouse. */
export async function freeQty(tx: Tx, warehouseId: string, itemId: string) {
  const l = await tx.stockLevel.findUnique({ where: { warehouseId_itemId: { warehouseId, itemId } } });
  return l ? q3(num(l.onHand) - num(l.reserved)) : 0;
}

/** Goods in at a purchase price: moves the item's weighted average cost (over all warehouses). */
export async function averageIn(tx: Tx, itemId: string, qty: number, rate: number) {
  if (qty <= 0) return;
  const item = await tx.item.findUniqueOrThrow({ where: { id: itemId }, select: { avgCost: true } });
  const held = await tx.stockLevel.aggregate({ where: { itemId }, _sum: { onHand: true, damaged: true } });
  const before = num(held._sum.onHand) + num(held._sum.damaged);
  const avg = before + qty > 0 ? (before * num(item.avgCost) + qty * rate) / (before + qty) : rate;
  await tx.item.update({ where: { id: itemId }, data: { avgCost: Math.round(avg * 100) / 100 } });
}

/**
 * Holds free stock for a confirmed project's material list, up to what each line still needs.
 * Returns what was held now and what is still short.
 */
export async function reserveForProject(tx: Tx, companyId: string, projectId: string, userId: string | null) {
  const p = await tx.project.findUniqueOrThrow({ where: { id: projectId }, include: { materials: { include: { item: { select: { avgCost: true } } } } } });
  if (!p.warehouseId) throw new BadRequestException('Pick the warehouse this project draws from');
  let held = 0, short = 0;
  for (const m of p.materials) {
    const need = q3(num(m.qty) - num(m.dispatched) - num(m.reserved));
    if (need <= 0) continue;
    const take = Math.min(need, Math.max(0, await freeQty(tx, p.warehouseId, m.itemId)));
    if (take > 0) {
      await applyMove(tx, { companyId, warehouseId: p.warehouseId, itemId: m.itemId, type: 'RESERVE', qty: take, projectId, reference: p.code, userId });
      await tx.projectMaterial.update({ where: { id: m.id }, data: { reserved: q3(num(m.reserved) + take) } });
      held += take;
    }
    short += need - take;
  }
  return { held: q3(held), short: q3(short) };
}

/** Lets go of everything a project holds (cancelled, or its list reopened). */
export async function releaseProject(tx: Tx, companyId: string, projectId: string, userId: string | null, note: string) {
  const p = await tx.project.findUniqueOrThrow({ where: { id: projectId }, include: { materials: true } });
  if (!p.warehouseId) return;
  for (const m of p.materials) {
    if (num(m.reserved) <= 0) continue;
    await applyMove(tx, { companyId, warehouseId: p.warehouseId, itemId: m.itemId, type: 'UNRESERVE', qty: -num(m.reserved), projectId, reference: p.code, note, userId });
    await tx.projectMaterial.update({ where: { id: m.id }, data: { reserved: 0 } });
  }
}

/** New stock in a warehouse goes to the projects waiting for it, oldest confirmed list first. */
export async function allocateArrivals(tx: Tx, companyId: string, warehouseId: string, itemIds: string[], userId: string | null) {
  const waiting = await tx.project.findMany({
    where: { warehouseId, boqStatus: 'confirmed', status: { in: ['ACTIVE', 'ON_HOLD'] }, materials: { some: { itemId: { in: itemIds } } } },
    orderBy: { boqConfirmedAt: 'asc' },
    select: { id: true },
  });
  for (const p of waiting) await reserveForProject(tx, companyId, p.id, userId);
}

/** Units offered in the item form (any other text is allowed too). */
export const UNITS = ['Nos', 'each', 'set', 'm', 'kg', 'box', 'roll', 'pair', 'litre'];
