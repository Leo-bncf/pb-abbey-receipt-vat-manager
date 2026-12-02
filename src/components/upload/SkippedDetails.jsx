/* Under a finished scan: what was NOT added, and why — so nothing disappears silently.
 * "already" = this ticket is already in the book (shows which one); "twice_in_scan" = the
 * same purchase appears twice in this scan (often the ticket + its card-payment slip);
 * "no_ticket" = a page with no ticket on it (usually the back of a ticket, the side with
 * the ads: it was put in the wrong way round). */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/api/base44Client';

const REASON = { already: 'already in the book', twice_in_scan: 'twice in this scan (ticket + card slip?)', no_ticket: 'no ticket on this page' };
const money = (n) => (n == null ? '' : `${Number(n).toFixed(2)} €`);
const day = (d) => (d ? d.split('-').reverse().join('/') : '');

export default function SkippedDetails({ jobId, note }) {
  const [open, setOpen] = useState(false);
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['scan_skipped', jobId],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from('scan_skipped').select('*').eq('job_id', jobId).order('page_number', { ascending: true });
      if (error) throw error;
      return data || [];
    },
  });
  const noTicket = /with no ticket/.test(note || '');
  return (
    <span>
      {' · '}
      <button onClick={() => setOpen((o) => !o)} className="underline hover:text-neutral-700">{note.replace(/^Skipped: /, 'not added: ')}</button>
      {noTicket && <span className="text-amber-700"> — a page with no ticket is usually the back of a ticket (the side with ads): turn it over and scan it again</span>}
      {open && (
        <span className="block mt-1.5 border rule bg-neutral-50">
          {isLoading ? <span className="block px-3 py-2">Loading…</span>
            : rows.length === 0 ? <span className="block px-3 py-2">No details kept for this scan (scans before 30 Nov 2026).</span>
            : rows.map((r) => (
              <span key={r.id} className="block px-3 py-1.5 border-b border-neutral-100 last:border-0 text-neutral-600">
                {r.page_number ? <span className="text-neutral-400">p.{r.page_number} · </span> : null}
                {r.vendor_name || '—'} {day(r.receipt_date)} {money(r.total_amount)}
                <span className={r.reason === 'no_ticket' ? 'text-amber-700' : 'text-neutral-400'}> — {REASON[r.reason] || r.reason}</span>
                {r.matched_label && r.reason === 'already' ? <span className="text-neutral-400"> (as: {r.matched_label})</span> : null}
              </span>
            ))}
        </span>
      )}
    </span>
  );
}
