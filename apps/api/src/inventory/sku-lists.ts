import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import type { PrismaService } from '../prisma/prisma.service';

/** One brand in the company's brand list; `categories` empty means it fits every category. */
export interface BrandEntry { name: string; categories: string[] }

export const MAX_LIST = 100;

export class BrandDto {
  @IsString() @MaxLength(60) name: string;
  @IsArray() @ArrayMaxSize(MAX_LIST) @IsString({ each: true }) @MaxLength(60, { each: true }) categories: string[];
}

export class SkuListsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LIST) @IsString({ each: true }) @MaxLength(60, { each: true }) itemCategories?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LIST) @ValidateNested({ each: true }) @Type(() => BrandDto) itemBrands?: BrandDto[];
}

export const STANDARD_CATEGORIES = ['Battery', 'Cable', 'Earthing Kit', 'Electrical Kit', 'Inverter', 'Mounting Kit', 'Solar Panel'];

export const STANDARD_BRANDS: BrandEntry[] = [
  { name: 'Adani', categories: ['Solar Panel'] },
  { name: 'Waaree', categories: ['Solar Panel'] },
  { name: 'Adani / Waaree', categories: ['Solar Panel'] },
  { name: 'Deye', categories: ['Inverter', 'Battery'] },
  { name: 'Enphase IQ8P', categories: ['Inverter'] },
  { name: 'Hoymiles', categories: ['Inverter'] },
  { name: 'Microtek', categories: ['Solar Panel', 'Inverter', 'Battery'] },
  { name: 'Panasonic', categories: ['Solar Panel', 'Battery'] },
  { name: 'Solaire', categories: ['Inverter'] },
  { name: 'V-Guard', categories: ['Solar Panel', 'Inverter', 'Battery', 'Cable'] },
];

/** For a new company. */
export const standardSkuLists = () => ({ itemCategories: STANDARD_CATEGORIES, itemBrands: STANDARD_BRANDS as unknown as object[] });

/** Letters and digits only, so "Adani/Waaree", "Enphase-IQ8P" and "V Guard" match "Adani / Waaree", "Enphase IQ8P" and "V-Guard". */
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const same = (a: string, b: string) => key(a) === key(b);

export function brandsOf(raw: unknown): BrandEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((b): b is BrandEntry => !!b && typeof b === 'object' && typeof (b as BrandEntry).name === 'string')
    .map((b) => ({ name: b.name, categories: Array.isArray(b.categories) ? b.categories.filter((c) => typeof c === 'string') : [] }));
}

/** Tidies lists sent from the settings page: trims, drops blanks, refuses duplicates and unknown categories. */
export function cleanSkuLists(categories: string[], brands: BrandEntry[]) {
  const cats: string[] = [];
  for (const c of categories.map((c) => c.trim()).filter(Boolean)) {
    if (cats.some((x) => same(x, c))) throw new BadRequestException(`"${c}" is in the category list twice`);
    cats.push(c);
  }
  const out: BrandEntry[] = [];
  for (const b of brands) {
    const name = b.name.trim();
    if (!name) continue;
    if (out.some((x) => same(x.name, name))) throw new BadRequestException(`"${name}" is in the brand list twice`);
    const bc = [...new Set(b.categories.map((c) => cats.find((x) => same(x, c)) ?? c.trim()))];
    const unknown = bc.find((c) => !cats.includes(c));
    if (unknown) throw new BadRequestException(`Brand "${name}" uses "${unknown}", which is not in the category list`);
    out.push({ name, categories: bc });
  }
  return { itemCategories: cats, itemBrands: out as unknown as object[] };
}

/**
 * Snaps a category and brand to the spelling in the company's lists, or refuses one that is not there.
 * A value the item already has is kept even if it has since left the list. An empty list allows anything.
 */
export function pickFromLists(lists: { itemCategories: string[]; itemBrands: unknown }, value: { category?: string | null; brand?: string | null }, current?: { category: string | null; brand: string | null }) {
  const brands = brandsOf(lists.itemBrands);
  const snap = (v: string | null | undefined, list: string[], what: string, kept?: string | null) => {
    if (v === undefined || v === null || v.trim() === '') return v === undefined ? undefined : null;
    if (kept && same(kept, v)) return kept;
    if (!list.length) return v.trim();
    const hit = list.find((x) => same(x, v));
    if (!hit) throw new BadRequestException(`"${v.trim()}" is not in the ${what} list. Add it under Inventory settings first.`);
    return hit;
  };
  return {
    category: snap(value.category, lists.itemCategories, 'category', current?.category),
    brand: snap(value.brand, brands.map((b) => b.name), 'brand', current?.brand),
  };
}

/** Saves the lists for one company (Inventory settings). The companies table is written with the owner connection. */
export async function saveSkuLists(prisma: PrismaService, companyId: string, dto: SkuListsDto) {
  const now = await prisma.admin.company.findUniqueOrThrow({ where: { id: companyId }, select: { itemCategories: true, itemBrands: true } });
  return prisma.admin.company.update({
    where: { id: companyId },
    data: cleanSkuLists(dto.itemCategories ?? now.itemCategories, dto.itemBrands ?? brandsOf(now.itemBrands)),
    select: { itemCategories: true, itemBrands: true },
  });
}
