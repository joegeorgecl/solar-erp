import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Download, FileUp, XCircle, AlertTriangle } from 'lucide-react';
import { Badge, Button, Card, ErrorText, PageHeader, Select, cx, useToast } from '../../components/ui';
import { post } from '../../lib/api';
import { useSalesMeta } from '../../lib/sales';

// Columns we understand, and the header names people commonly use for them.
const FIELDS: { key: string; label: string; aliases: string[]; required?: boolean }[] = [
  { key: 'name', label: 'Customer name', aliases: ['name', 'customer name', 'customer', 'full name', 'lead name'], required: true },
  { key: 'phone', label: 'Phone', aliases: ['phone', 'mobile', 'phone number', 'mobile number', 'contact', 'contact number'], required: true },
  { key: 'altPhone', label: 'Alternate phone', aliases: ['alt phone', 'alternate phone', 'phone 2', 'other phone'] },
  { key: 'email', label: 'Email', aliases: ['email', 'email address', 'e-mail'] },
  { key: 'city', label: 'City', aliases: ['city', 'town', 'place'] },
  { key: 'address', label: 'Address', aliases: ['address', 'location'] },
  { key: 'pincode', label: 'PIN code', aliases: ['pincode', 'pin', 'pin code', 'zip', 'postal code'] },
  { key: 'source', label: 'Source', aliases: ['source', 'lead source'] },
  { key: 'region', label: 'Region', aliases: ['region', 'area', 'zone'] },
  { key: 'intent', label: 'Intent (HOT/WARM/COLD)', aliases: ['intent', 'priority', 'temperature'] },
  { key: 'segment', label: 'Segment', aliases: ['segment', 'type', 'category'] },
  { key: 'requirement', label: 'Requirement', aliases: ['requirement', 'requirements', 'need', 'interest', 'product'] },
  { key: 'remark', label: 'Remark', aliases: ['remark', 'remarks', 'note', 'notes', 'comment', 'comments'] },
  { key: 'assignTo', label: 'Assign to (user email)', aliases: ['assign to', 'assigned to', 'owner', 'owner email', 'assignee'] },
];

/** Minimal CSV reader: handles quoted values with commas, double quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

type Result = { row: number; ok: boolean; duplicate: boolean; errors: string[]; warnings: string[] };
type Report = { total: number; ready: number; withErrors: number; duplicates: number; imported?: number; results: Result[] };

export default function ImportPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [fileName, setFileName] = useState('');
  const [header, setHeader] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [map, setMap] = useState<Record<string, number>>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [report, setReport] = useState<Report | null>(null);
  const [fileError, setFileError] = useState('');
  const { data: meta } = useSalesMeta();
  // The company's own fields can be imported too; their keys start with "custom.".
  const allFields = [
    ...FIELDS,
    ...(meta?.fields ?? []).map((f) => ({
      key: 'custom.' + f.key,
      label: f.label + (f.type === 'SELECT' ? ` (${f.options.join('/')})` : f.type === 'CHECKBOX' ? ' (yes/no)' : f.type === 'DATE' ? ' (YYYY-MM-DD)' : ''),
      aliases: [f.label.toLowerCase(), f.key],
      required: f.required && f.type !== 'CHECKBOX',
    })),
  ];

  function load(file: File) {
    setReport(null);
    setFileError('');
    if (!file.name.toLowerCase().endsWith('.csv')) { setFileError('Please choose a .csv file. In Excel: File → Save As → CSV (Comma delimited).'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const rows = parseCsv(String(reader.result).replace(/^\uFEFF/, ''));
      if (rows.length < 2) { setFileError('The file needs a header row and at least one lead.'); return; }
      const h = rows[0].map((x) => x.trim());
      const m: Record<string, number> = {};
      for (const f of allFields) {
        const idx = h.findIndex((col) => f.aliases.includes(col.toLowerCase()));
        if (idx >= 0) m[f.key] = idx;
      }
      setFileName(file.name);
      setHeader(h);
      setData(rows.slice(1));
      setMap(m);
    };
    reader.readAsText(file);
  }

  const rows = () =>
    data.map((r) => {
      const o: Record<string, string | Record<string, string>> = {};
      const custom: Record<string, string> = {};
      for (const [k, idx] of Object.entries(map)) {
        if (!(idx >= 0) || !r[idx]?.trim()) continue;
        if (k.startsWith('custom.')) custom[k.slice(7)] = r[idx].trim();
        else o[k] = r[idx].trim();
      }
      if (Object.keys(custom).length) o.custom = custom;
      return o;
    });

  const run = useMutation({
    mutationFn: (commit: boolean) => post<Report>('/sales/leads/import', { rows: rows(), commit, skipDuplicates }),
    onSuccess: (r, commit) => {
      setReport(r);
      if (commit) {
        toast('ok', `${r.imported} lead${r.imported === 1 ? '' : 's'} imported`);
        qc.invalidateQueries({ queryKey: ['leads'] });
        qc.invalidateQueries({ queryKey: ['usage'] });
      }
    },
  });

  function template() {
    const csv = allFields.map((f) => f.label.replace(/ \(.*\)/, '')).join(',') + '\nRavi Kumar,9876543210,,ravi@example.com,Thrissur,,680001,Website,,HOT,Residential,5 kW rooftop,Called from website,\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'leads-template.csv';
    a.click();
  }

  const missing = allFields.filter((f) => f.required && !(map[f.key] >= 0));
  const problems = report?.results.filter((r) => !r.ok || r.warnings.length) ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/sales/leads" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Leads</Link>
      <PageHeader title="Import leads" subtitle="Upload a CSV file. We'll check every row before anything is saved." actions={<Button variant="secondary" onClick={template}><Download className="size-4" /> Download template</Button>} />

      <Card className="p-6">
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-center hover:border-brand-400 hover:bg-brand-50/30">
          <FileUp className="size-8 text-slate-400" />
          <span className="font-medium">{fileName || 'Choose a CSV file'}</span>
          <span className="text-sm text-slate-500">{fileName ? `${data.length} rows found. Choose another file to replace it.` : 'Up to 5,000 leads per file.'}</span>
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        </label>
        {fileError && <p className="mt-3 text-sm text-red-600">{fileError}</p>}
      </Card>

      {header.length > 0 && (
        <Card className="p-6">
          <h2 className="font-semibold">Match your columns</h2>
          <p className="mb-4 text-sm text-slate-500">We matched what we could. Check and fix anything that's wrong.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {allFields.map((f) => (
              <div key={f.key} className="grid grid-cols-[11rem_1fr] items-center gap-2 text-sm">
                <span className={cx(f.required && 'font-medium')}>{f.label}{f.required && ' *'}</span>
                <Select value={map[f.key] ?? -1} onChange={(e) => { setReport(null); setMap({ ...map, [f.key]: Number(e.target.value) }); }}>
                  <option value={-1}>— skip —</option>
                  {header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </Select>
              </div>
            ))}
          </div>
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-brand-600" checked={skipDuplicates} onChange={(e) => { setReport(null); setSkipDuplicates(e.target.checked); }} />
            Skip rows whose phone number already exists (instead of reporting them as errors)
          </label>
          <div className="mt-5 flex items-center gap-3">
            <Button variant="secondary" disabled={!!missing.length} loading={run.isPending && !run.variables} onClick={() => run.mutate(false)}>Check file</Button>
            {missing.length > 0 && <span className="text-sm text-red-600">Match {missing.map((m) => m.label).join(' and ')} first.</span>}
          </div>
          <div className="mt-3"><ErrorText error={run.error} /></div>
        </Card>
      )}

      {report && (
        <Card className="p-6">
          {report.imported != null ? (
            <div className="flex items-center gap-3 text-emerald-700"><CheckCircle2 className="size-6" /><span className="text-lg font-semibold">{report.imported} leads imported</span>
              <Link to="/sales/leads" className="ml-auto"><Button>View leads</Button></Link></div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Badge color="green">{report.ready} ready</Badge>
              {report.withErrors > 0 && <Badge color="red">{report.withErrors} with errors (won't be imported)</Badge>}
              {report.duplicates > 0 && <Badge color="amber">{report.duplicates} duplicate phone{report.duplicates === 1 ? '' : 's'}</Badge>}
              <Button className="ml-auto" disabled={!report.ready} loading={run.isPending && run.variables === true} onClick={() => run.mutate(true)}>Import {report.ready} lead{report.ready === 1 ? '' : 's'}</Button>
            </div>
          )}
          {problems.length > 0 && (
            <div className="mt-5 max-h-96 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Problem</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {problems.map((p) => (
                    <tr key={p.row}>
                      <td className="px-3 py-2 align-top tabular-nums">{p.row + 1}</td>
                      <td className="px-3 py-2">
                        {p.errors.map((e) => <div key={e} className="flex items-center gap-1.5 text-red-700"><XCircle className="size-3.5" />{e}</div>)}
                        {p.warnings.map((w) => <div key={w} className="flex items-center gap-1.5 text-amber-800"><AlertTriangle className="size-3.5" />{w}</div>)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-slate-200 px-3 py-2 text-xs text-slate-500">Row numbers match your spreadsheet (row 1 is the header).</p>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
