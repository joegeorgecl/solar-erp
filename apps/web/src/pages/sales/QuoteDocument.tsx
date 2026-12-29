import { amountInWords, computeTotals, money, type Quote, proposalFigures, proposalOf } from '../../lib/quotes';

const d = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const qty = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** The quote as the customer sees it. Used on screen and for printing / saving as PDF. */
export default function QuoteDocument({ q }: { q: Quote }) {
  const t = computeTotals(q.items, q.discountPct);
  const c = q.company;
  const ps = proposalOf(c.proposalSettings);
  const section = (title: string, text: string) => text ? (
    <section className="mt-6 break-inside-avoid">
      <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</div>
      <p className="mt-1 whitespace-pre-line text-slate-700">{text}</p>
    </section>
  ) : null;
  return (
    <article className="quote-doc mx-auto max-w-[800px] bg-white p-10 text-[13px] leading-relaxed text-slate-800">
      <header className="flex items-start justify-between gap-6 border-b-2 border-slate-800 pb-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{c.name}</h1>
          {c.address && <p className="mt-1 max-w-xs whitespace-pre-line text-slate-600">{c.address}</p>}
          <p className="text-slate-600">{[c.phone, c.email].filter(Boolean).join(' · ')}</p>
          {c.gstin && <p className="text-slate-600">GSTIN: {c.gstin}</p>}
        </div>
        <div className="text-right">
          <h2 className="text-2xl font-light tracking-widest text-slate-900">QUOTATION</h2>
          <table className="ml-auto mt-2 text-left">
            <tbody>
              <tr><td className="pr-3 text-slate-500">Number</td><td className="font-semibold">{q.number}</td></tr>
              <tr><td className="pr-3 text-slate-500">Date</td><td>{d(q.sentAt ?? q.createdAt)}</td></tr>
              <tr><td className="pr-3 text-slate-500">Valid until</td><td>{d(q.validUntil)}</td></tr>
            </tbody>
          </table>
        </div>
      </header>

      <section className="mt-5 grid grid-cols-2 gap-6">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Quotation for</div>
          <div className="mt-1 font-semibold text-slate-900">{q.lead.name}</div>
          {[q.lead.address, q.lead.city, q.lead.pincode].filter(Boolean).length > 0 && <div>{[q.lead.address, q.lead.city, q.lead.pincode].filter(Boolean).join(', ')}</div>}
          <div>{[q.lead.phone, q.lead.email].filter(Boolean).join(' · ')}</div>
        </div>
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Prepared by</div>
          <div className="mt-1 font-semibold text-slate-900">{q.createdBy.name}</div>
          <div>{[q.createdBy.phone, q.createdBy.email].filter(Boolean).join(' · ')}</div>
        </div>
      </section>
      {ps.intro && <p className="mt-5 whitespace-pre-line text-slate-700">{ps.intro}</p>}

      {q.title && <h3 className="mt-6 text-base font-semibold text-slate-900">{q.title}</h3>}

      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-y border-slate-300 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
            <th className="py-2 pl-2 pr-2 font-semibold">#</th>
            <th className="py-2 pr-2 font-semibold">Item</th>
            <th className="py-2 pr-2 font-semibold">HSN</th>
            <th className="py-2 pr-2 text-right font-semibold">Qty</th>
            <th className="py-2 pr-2 text-right font-semibold">Rate</th>
            <th className="py-2 pr-2 text-right font-semibold">GST</th>
            <th className="py-2 pr-2 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {q.items.map((it, i) => (
            <tr key={i} className="break-inside-avoid border-b border-slate-200 align-top">
              <td className="py-2 pl-2 pr-2 text-slate-500">{i + 1}</td>
              <td className="py-2 pr-2">
                <div className="font-medium text-slate-900">{it.name}</div>
                {it.description && <div className="whitespace-pre-line text-xs text-slate-500">{it.description}</div>}
              </td>
              <td className="py-2 pr-2 text-slate-600">{it.hsn ?? ''}</td>
              <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums">{qty(it.qty)} {it.unit}</td>
              <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums">{money(it.unitPrice)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{it.taxRate}%</td>
              <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums">{money(Math.round(it.qty * it.unitPrice * 100) / 100)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="mt-4 flex break-inside-avoid justify-end">
        <table className="w-72 tabular-nums">
          <tbody>
            <Row label="Subtotal" value={money(t.subtotal)} />
            {q.discountPct > 0 && <Row label={`Discount (${q.discountPct}%)`} value={'− ' + money(t.discountAmount)} />}
            {t.byRate.map(([rate, tax]) => <Row key={rate} label={`GST ${rate}%`} value={money(tax)} />)}
            <tr className="border-t-2 border-slate-800 text-base font-bold text-slate-900">
              <td className="pt-2">Total</td>
              <td className="pt-2 text-right">{money(t.total)}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <p className="mt-2 text-right text-xs italic text-slate-600">{amountInWords(t.total)}</p>
      {ps.showFigures && <ProposalFigures q={q} showSubsidy={ps.showSubsidy} />}
      {section('Warranty', ps.warranty)}
      {section('Payment details', ps.bank)}

      {q.notes && (
        <section className="mt-6 break-inside-avoid">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Notes</div>
          <p className="mt-1 whitespace-pre-line">{q.notes}</p>
        </section>
      )}
      {q.terms && (
        <section className="mt-6 break-inside-avoid">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Terms & conditions</div>
          <p className="mt-1 whitespace-pre-line text-slate-700">{q.terms}</p>
        </section>
      )}

      <footer className="mt-14 flex break-inside-avoid justify-between text-xs text-slate-500">
        <div className="w-48 border-t border-slate-400 pt-1">Customer acceptance</div>
        <div className="w-48 border-t border-slate-400 pt-1 text-right">For {c.name}</div>
      </footer>
    </article>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <tr>
      <td className="py-0.5 text-slate-600">{label}</td>
      <td className="py-0.5 text-right">{value}</td>
    </tr>
  );
}

/** Expected generation and what the customer pays after subsidy. Shown only when the quote has these figures. */
export function ProposalFigures({ q, showSubsidy = true }: { q: Quote; showSubsidy?: boolean }) {
  const p = proposalFigures(q);
  if (p.day == null && p.kseb == null && (p.subsidy == null || !showSubsidy)) return null;
  const n = (v: number) => v.toLocaleString('en-IN');
  return (
    <section className="mt-6 grid break-inside-avoid gap-4 sm:grid-cols-2">
      {p.day != null && (
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Expected generation</div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            {([['A day', p.day], ['A month', p.month], ['A year', p.year]] as const).map(([k, v]) => (
              <div key={k}><div className="text-lg font-semibold tabular-nums text-slate-900">{n(v ?? 0)}</div><div className="text-xs text-slate-500">units {k.toLowerCase()}</div></div>
            ))}
          </div>
        </div>
      )}
      {(p.kseb != null || (showSubsidy && p.subsidy != null)) && (
        <table className="w-full rounded-lg border border-slate-200 text-sm tabular-nums">
          <tbody>
            {p.kseb != null && <Row label="KSEB charges" value={money(p.kseb)} />}
            <Row label={p.kseb != null ? 'Total with KSEB charges' : 'Total'} value={money(p.before)} />
            {showSubsidy && p.subsidy != null && <Row label="Expected subsidy" value={'− ' + money(p.subsidy)} />}
            {showSubsidy && p.after != null && <tr className="border-t border-slate-300 font-semibold text-slate-900"><td className="px-3 pt-2">Your cost after subsidy</td><td className="px-3 pt-2 text-right">{money(p.after)}</td></tr>}
          </tbody>
        </table>
      )}
    </section>
  );
}
