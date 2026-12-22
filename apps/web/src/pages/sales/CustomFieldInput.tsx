import { Field, Input, Select } from '../../components/ui';
import type { CustomFieldDef } from '../../lib/sales';

/** One input for a company-defined field. Values are kept as strings (or booleans) until saved. */
export default function CustomFieldInput({ field, value, onChange }: { field: CustomFieldDef; value: string | boolean | undefined; onChange: (v: string | boolean) => void }) {
  const label = field.label + (field.required ? ' *' : '');
  if (field.type === 'CHECKBOX') {
    return (
      <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
        <input type="checkbox" className="accent-brand-600" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        {field.label}
      </label>
    );
  }
  const v = typeof value === 'string' ? value : '';
  return (
    <Field label={label}>
      {field.type === 'SELECT' ? (
        <Select value={v} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {field.options.map((o) => <option key={o}>{o}</option>)}
        </Select>
      ) : (
        <Input type={field.type === 'NUMBER' ? 'number' : field.type === 'DATE' ? 'date' : 'text'} value={v} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

/** Saved value → form value. */
export const toFormValue = (v: unknown): string | boolean => (typeof v === 'boolean' ? v : v === null || v === undefined ? '' : String(v));
