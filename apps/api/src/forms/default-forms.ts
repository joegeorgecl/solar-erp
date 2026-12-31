// The forms every company starts with. They can be changed in Sales settings / AMC settings.
// Kept free of imports so the migration that seeds existing companies can be generated from it.

export type FormFieldType = 'HEADING' | 'TEXT' | 'LONG_TEXT' | 'NUMBER' | 'YES_NO' | 'CHOICE' | 'MULTI' | 'DATE' | 'PHOTO' | 'VIDEO' | 'SIGNATURE';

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

export const DEFAULT_FORMS: { name: string; appliesTo: 'SURVEY' | 'SERVICE' | 'QC'; typeKeys?: string[]; fields: FormField[] }[] = [
  {
    name: 'Site survey',
    appliesTo: 'SURVEY',
    fields: [
      f('Customer and KSEB', 'HEADING'),
      f('KSEB consumer number', 'TEXT', { hint: 'From the electricity bill' }),
      f('Phone registered with KSEB', 'TEXT'),
      f('Customer email', 'TEXT'),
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
      f('UG cable needed?', 'YES_NO', { hint: 'Underground cable from the roof or array to the inverter or meter' }),
      f('Earthing available?', 'YES_NO'),
      f('Photos', 'HEADING'),
      f('Roof photos', 'PHOTO', { required: true }),
      f('Roof 360° video', 'VIDEO', { hint: 'Walk round the roof slowly, filming every side and anything that casts shade' }),
      f('Meter and DB photos', 'PHOTO'),
      f('Proposed panel location', 'PHOTO'),
      f('Proposed inverter location', 'PHOTO'),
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
  {
    // Shown on the "Quality check and commissioning" step of the starter workflow.
    name: 'Installation QC',
    appliesTo: 'QC',
    typeKeys: ['qc'],
    fields: [
      f('Structure and panels', 'HEADING'),
      f('Structure bolts tightened?', 'YES_NO', { required: true }),
      f('Panels clamped and aligned?', 'YES_NO', { required: true }),
      f('Panel serial numbers noted?', 'YES_NO'),
      f('Wiring and safety', 'HEADING'),
      f('DC cables in conduit, labelled?', 'YES_NO', { required: true }),
      f('ACDB / DCDB with SPD fitted?', 'YES_NO', { required: true }),
      f('Earthing resistance', 'NUMBER', { unit: 'ohm', hint: 'Should be under 5 ohm' }),
      f('Lightning arrester fitted?', 'YES_NO'),
      f('Commissioning', 'HEADING'),
      f('Inverter serial number', 'TEXT', { required: true }),
      f('Generation at handover', 'NUMBER', { unit: 'kW' }),
      f('Monitoring app set up for the customer?', 'YES_NO'),
      f('Photos of the finished work', 'PHOTO', { required: true }),
      f('Customer signature', 'SIGNATURE'),
    ],
  },
];
