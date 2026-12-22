import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { Button, ErrorText, Spinner } from '../../components/ui';
import { get } from '../../lib/api';
import type { Quote } from '../../lib/quotes';
import QuoteDocument from './QuoteDocument';

/** Just the quote, for printing or "Save as PDF" in the browser's print dialog. */
export default function QuotePrintPage() {
  const { id } = useParams();
  const { data, error } = useQuery({ queryKey: ['quote', id], queryFn: () => get<Quote>(`/sales/quotes/${id}`) });

  useEffect(() => {
    if (data) document.title = `${data.number} ${data.lead.name}`; // becomes the PDF's file name
  }, [data]);

  if (error) return <div className="p-10"><ErrorText error={error} /></div>;
  if (!data) return <Spinner />;
  return (
    <div className="min-h-screen bg-slate-100 py-8 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[800px] items-center justify-between print:hidden">
        <p className="text-sm text-slate-600">To save a PDF, click Print and choose “Save as PDF”.</p>
        <Button onClick={() => window.print()}><Printer className="size-4" /> Print</Button>
      </div>
      <div className="shadow-lg print:shadow-none">
        <QuoteDocument q={data} />
      </div>
      <style>{'@page { size: A4; margin: 12mm; } @media print { .quote-doc { padding: 0 !important; max-width: none !important; } }'}</style>
    </div>
  );
}
