/** One brand in the company's SKU brand list; no categories = it fits every category. */
export interface BrandEntry { name: string; categories: string[] }

export const ITEM_STATUS_LABEL = { ACTIVE: 'Available', INACTIVE: 'Inactive', DISCONTINUED: 'Discontinued' } as const;

/** Letters and digits only, as the server matches: "V Guard" is "V-Guard". */
export const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
const same = sameName;

/** Brands that fit a category (all brands when none is picked). */
export function brandsFor(brands: BrandEntry[], category: string) {
  if (!category) return brands.map((b) => b.name);
  return brands.filter((b) => !b.categories.length || b.categories.some((c) => same(c, category))).map((b) => b.name);
}

/** Brands for a kind of equipment on a lead, matched on the category name (e.g. "Solar Panel", "Inverter", "Battery"). */
export function brandsForKind(brands: BrandEntry[], kind: 'panel' | 'inverter' | 'battery') {
  const word = { panel: /panel|module/i, inverter: /inverter/i, battery: /batt/i }[kind];
  return brands.filter((b) => !b.categories.length || b.categories.some((c) => word.test(c))).map((b) => b.name);
}

/** The list to show in a picker: the company's list, plus the current value if it has since left the list. */
export function withCurrent(list: string[], current: string | null | undefined) {
  return current && !list.some((x) => same(x, current)) ? [...list, current] : list;
}

export const notInList = (list: string[], v: string | null | undefined) => !!v && !list.some((x) => same(x, v));
