import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp } from 'lucide-react';
import { Button, ErrorText, Modal, useToast } from '../../components/ui';
import { post } from '../../lib/api';
import { downloadCsv } from '../../lib/ops';
import { SKU_COLUMNS } from './ItemsPage';

/** Reads CSV text: quoted cells, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const t = text.replace(/^\ufeff/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** Other headings people use for the same column (other software, older exports). */
const ALIASES: Record<string, string[]> = {
  sku: ['sku', 'code', 'item code', 'sku code'], name: ['name', 'item name', 'item'], unit: ['unit', 'uom', 'unit of measure'], model: ['model', 'model / spec', 'spec'],
  hsn: ['hsn', 'hsn code'], gstRate: ['gst %', 'gst', 'gst rate', 'gst rate (%)', 'tax %'], avgCost: ['avg cost', 'avg. cost', 'avg. cost price (₹)', 'cost', 'average cost'],
  minStock: ['min stock', 'min', 'min. stock level', 'minimum stock'], reorderQty: ['reorder qty', 'reorder', 'reorder level'], minOrderQty: ['min order qty', 'min. order qty', 'moq'],
  barcode: ['barcode', 'barcode / vendor material code', 'vendor code'], serialTracked: ['serial numbers', 'serial tracked', 'track serial', 'track each unit by serial number'],
};
const norm = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');
const NUMBER = ['gstRate', 'avgCost', 'minStock', 'reorderQty', 'minOrderQty'];
const NULLABLE = ['brand', 'model', 'category', 'hsn', 'gstRate', 'minOrderQty', 'barcode', 'notes'];

type Parsed = { rows: Record<string, unknown>[]; errors: string[]; columns: string[] };

function readFile(text: string): Parsed {
  const all = parseCsv(text);
  if (all.length < 2) return { rows: [], errors: ['The file needs a heading row and at least one SKU'], columns: [] };
  const head = all[0].map(norm);
  const index: Record<string, number> = {};
  for (const [label, key] of SKU_COLUMNS) {
    const names = [norm(label), ...(ALIASES[key] ?? [])];
    const at = head.findIndex((h) => names.includes(h));
    if (at >= 0) index[key] = at;
  }
  const errors: string[] = [];
  for (const k of ['sku', 'name', 'unit']) if (index[k] === undefined) errors.push(`The file has no "${SKU_COLUMNS.find((c) => c[1] === k)![0]}" column`);
  if (errors.length) return { rows: [], errors, columns: [] };
  const rows = all.slice(1).map((cells, i) => {
    const r: Record<string, unknown> = {};
    const line = `Row ${i + 2}`;
    for (const [key, at] of Object.entries(index)) {
      const raw = (cells[at] ?? '').trim();
      if (NUMBER.includes(key)) {
        if (!raw) { if (NULLABLE.includes(key)) r[key] = null; continue; }
        const n = Number(raw.replace(/[₹,%\s]/g, ''));
        if (!Number.isFinite(n) || n < 0) errors.push(`${line}: "${raw}" is not a number`);
        else r[key] = n;
      } else if (key === 'serialTracked') {
        if (raw) r[key] = /^(y|yes|true|1)$/i.test(raw);
      } else if (key === 'status') {
        if (!raw) continue;
        const v = raw.toLowerCase();
        r[key] = v.startsWith('disc') ? 'DISCONTINUED' : v.startsWith('inact') ? 'INACTIVE' : v === 'active' || v === 'available' ? 'ACTIVE' : (errors.push(`${line}: unknown status "${raw}"`), undefined);
      } else if (raw) r[key] = raw;
      else if (NULLABLE.includes(key)) r[key] = null;
    }
    if (!r.sku) errors.push(`${line}: the SKU code is empty`);
    if (!r.name) errors.push(`${line}: the name is empty`);
    if (!r.unit) errors.push(`${line}: the unit is empty`);
    return r;
  });
  return { rows, errors, columns: Object.keys(index).map((k) => SKU_COLUMNS.find((c) => c[1] === k)![0]) };
}

/** Adds or updates SKUs from a spreadsheet saved as CSV, matched on the SKU code. */
export function ImportSkusModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; parsed: Parsed } | null>(null);
  const save = useMutation({
    mutationFn: () => post<{ created: number; updated: number; costKept: number }>('/inv/items/import', { rows: file!.parsed.rows }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['inv-items'] });
      qc.invalidateQueries({ queryKey: ['inv-meta'] });
      toast('ok', `${r.created} added, ${r.updated} updated${r.costKept ? ` (${r.costKept} average cost${r.costKept === 1 ? '' : 's'} kept: set by purchases)` : ''}`);
      onClose();
    },
  });
  const pick = async (f: File | undefined) => {
    if (!f) return;
    save.reset();
    setFile({ name: f.name, parsed: readFile(await f.text()) });
  };
  const p = file?.parsed;
  return (
    <Modal open title="Import SKUs" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!p || !p.rows.length || p.errors.length > 0} onClick={() => save.mutate()}>Import {p?.rows.length ? `${p.rows.length} SKU${p.rows.length === 1 ? '' : 's'}` : ''}</Button></>}>
      <div className="space-y-4 text-sm">
        <p className="text-slate-600">
          Save your spreadsheet as CSV. Rows are matched on the SKU code: new codes are added, existing ones updated. Columns you leave out keep their current values.
          The file needs at least <b>SKU code</b>, <b>Name</b> and <b>Unit</b>.
        </p>
        <button type="button" onClick={() => downloadCsv('sku-master-template.csv', SKU_COLUMNS.map((c) => c[0]), [['PNL-545-WAA', 'Solar panel 545W', 'Waaree', '545W Mono PERC', 'Solar Panel', 'Nos', '85414300', 12, 14500, 10, 20, 1, '', 'Yes', 'Available', '']])}
          className="inline-flex items-center gap-1.5 font-medium text-brand-700 hover:underline"><Download className="size-4" /> Download a template</button>
        <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-slate-300 p-4 hover:bg-slate-50">
          <FileUp className="size-5 text-slate-400" />
          <span className="flex-1">{file ? file.name : 'Choose a CSV file'}</span>
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {p && !p.errors.length && p.rows.length > 0 && (
          <div className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{p.rows.length} SKU{p.rows.length === 1 ? '' : 's'} ready. Columns found: {p.columns.join(', ')}.</div>
        )}
        {p && p.errors.length > 0 && (
          <div className="rounded-lg bg-red-50 p-3 text-red-700">
            <div className="font-medium">Fix these in the file and choose it again:</div>
            <ul className="mt-1 list-disc pl-5">{p.errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}</ul>
            {p.errors.length > 12 && <div className="mt-1">…and {p.errors.length - 12} more</div>}
          </div>
        )}
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}
