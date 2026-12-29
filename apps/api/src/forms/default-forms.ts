// The forms every company starts with. They can be changed in Sales settings / AMC settings.
// Kept free of imports so the migration that seeds existing companies can be generated from it.

export type FormFieldType = 'HEADING' | 'TEXT' | 'LONG_TEXT' | 'NUMBER' | 'YES_NO' | 'CHOICE' | 'MULTI' | 'DATE' | 'PHOTO' | 'SIGNATURE';

export interface FormField {
  key: string;
  label: string;
  type: FormFieldType;
  options?: string[];
  required?: boolean;
  unit?: string;
  hint?: string;
}

const f = (label: string, type: FormFieldType, extra: Partial<FormField> = {}): FormField => ({
  key: label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40),
  label,
  type,
  ...extra,
});

export const DEFAULT_FORMS: { name: string; appliesTo: 'SURVEY' | 'SERVICE'; fields: FormField[] }[] = [
  {
    name: 'Site survey',
    appliesTo: 'SURVEY',
    fields: [
      f('Roof', 'HEADING'),
      f('Roof type', 'CHOICE', { options: ['RCC flat', 'RCC sloped', 'Metal sheet', 'Tiled', 'Others'], required: true }),
      f('Shade-free roof area', 'NUMBER', { unit: 'sq ft', required: true }),
      f('Building height', 'NUMBER', { unit: 'floors' }),
      f('Any shade on the roof?', 'YES_NO'),
      f('Shade details', 'LONG_TEXT', { hint: 'Trees, water tank, nearby buildings, and when the shade falls' }),
      f('Panel direction', 'CHOICE', { options: ['South', 'East-West', 'Other'] }),
      f('Electrical', 'HEADING'),
      f('Connection phase', 'CHOICE', { options: ['Single phase', 'Three phase'], required: true }),
      f('Sanctioned load', 'NUMBER', { unit: 'kW' }),
      f('Meter location', 'TEXT'),
      f('Cable run, roof to inverter', 'NUMBER', { unit: 'm' }),
      f('Earthing available?', 'YES_NO'),
      f('Photos', 'HEADING'),
      f('Roof photos', 'PHOTO', { required: true }),
      f('Meter and DB photos', 'PHOTO'),
      f('Customer signature', 'SIGNATURE'),
    ],
  },
  {
    name: 'Maintenance checklist',
    appliesTo: 'SERVICE',
    fields: [
      f('Panels', 'HEADING'),
      f('Panels cleaned?', 'YES_NO', { required: true }),
      f('Panel condition', 'CHOICE', { options: ['Good', 'Dusty', 'Cracked or damaged'] }),
      f('Inverter', 'HEADING'),
      f('Inverter status', 'CHOICE', { options: ['Working', 'Showing an error', 'Off'], required: true }),
      f('Error code', 'TEXT'),
      f('Generation today', 'NUMBER', { unit: 'kWh' }),
      f('Total generation', 'NUMBER', { unit: 'kWh' }),
      f('Wiring', 'HEADING'),
      f('Earthing checked?', 'YES_NO'),
      f('Cables and connectors', 'CHOICE', { options: ['Good', 'Loose', 'Burnt or damaged'] }),
      f('Before and after photos', 'PHOTO'),
      f('Customer signature', 'SIGNATURE'),
    ],
  },
];
