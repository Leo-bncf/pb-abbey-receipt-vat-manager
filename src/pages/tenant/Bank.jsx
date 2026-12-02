/* Tenant · Bank — PB Abbey's bank accounts: balances, money in, and which rent
 * each payment pays. Transactions come from the monthly PDF statements (HSBC,
 * Handelsbanken…) imported here — read by the scanner, checked against the
 * statement's own balances. (Open Banking via Enable Banking stays in the code
 * but Enable Banking does not cover UK banks without a paid contract.)
 * Clear matches are applied by the server on its own (tenant named + exact
 * amount); the others wait here for a click. Nothing can be paid from here. */
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X, RefreshCw, Landmark, Upload, Loader2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { base44, supabase } from '@/api/base44Client';
import TenantShell from './TenantShell';
import { fmtDate } from './ui';

const gbp = (n) => `£${(Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const setting = async (id) => { const { data } = await supabase.from('app_settings').select('value').eq('id', id).maybeSingle(); return data?.value || null; };
const saveSetting = async (id, value) => { const { error } = await supabase.from('app_settings').upsert({ id, value }); if (error) throw error; };
const STATUS = {
  matched: ['text-emerald-700 border-emerald-200 bg-emerald-50', 'matched'],
  suggested: ['text-amber-700 border-amber-200 bg-amber-50', 'to confirm'],
  unmatched: ['text-neutral-600 border-neutral-200 bg-neutral-50', 'not matched'],
  ignored: ['text-neutral-400 border-neutral-200 bg-white', 'not rent'],
};

// Monthly PDF statements -> transactions (scan_jobs with source 'statement', book 'bank').
function StatementImport({ onDone }) {
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const jobsQ = useQuery({
    queryKey: ['bank_statement_jobs'],
    queryFn: async () => { const { data, error } = await supabase.from('scan_jobs').select('id,file_name,status,error,receipts_count,to_check_count,created_date').eq('source', 'statement').order('created_date', { ascending: false }).limit(8); if (error) throw error; return data; },
    refetchInterval: (q) => ((q.state.data || []).some((j) => ['queued', 'running'].includes(j.status)) ? 4000 : false),
  });
  const busy = (jobsQ.data || []).some((j) => ['queued', 'running'].includes(j.status));
  const wasBusy = React.useRef(false);
  useEffect(() => { if (wasBusy.current && !busy) onDone(); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const upload = useMutation({
    mutationFn: async (files) => {
      setErr('');
      for (const file of files) {
        if (!/\.pdf$/i.test(file.name)) throw new Error(`${file.name}: a statement must be a PDF`);
        const { file_url } = await base44.integrations.Core.UploadFile({ file });
        const { error } = await supabase.from('scan_jobs').insert({ file_url, file_name: file.name, file_type: 'pdf', source: 'statement', workspace: 'bank' });
        if (error) throw error;
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bank_statement_jobs'] }),
    onError: (e) => setErr(e.message),
  });
  return (
    <div className="bg-white border rule p-4 flex flex-col gap-3 text-[13px]">
      <p className="text-[11px] uppercase tracking-[0.1em] text-neutral-400">Import bank statements</p>
      <label className={`flex items-center justify-center gap-2 h-10 border border-dashed border-neutral-300 cursor-pointer hover:bg-neutral-50 ${upload.isPending ? 'opacity-50 pointer-events-none' : ''}`}>
        {upload.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Choose the PDF statement(s)
        <input type="file" accept=".pdf,application/pdf" multiple className="hidden" onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; if (f.length) upload.mutate(f); }} />
      </label>
      <p className="text-[12px] text-neutral-500">The monthly statement as downloaded from the bank (HSBC, Handelsbanken…). Importing the same month twice is harmless: lines already known are skipped.</p>
      {err && <p className="text-red-700 text-[12px]">{err}</p>}
      {(jobsQ.data || []).length > 0 && (
        <ul className="divide-y divide-neutral-100 border-t rule">
          {jobsQ.data.map((j) => (
            <li key={j.id} className="py-2">
              <p className="flex items-center gap-1.5">{['queued', 'running'].includes(j.status) ? <Loader2 className="w-3.5 h-3.5 animate-spin text-neutral-400" /> : j.status === 'error' || j.to_check_count ? <AlertCircle className="w-3.5 h-3.5 text-amber-600" /> : <Check className="w-3.5 h-3.5 text-emerald-600" />}<span className="truncate">{j.file_name}</span></p>
              <p className={`text-[12px] ${j.status === 'error' || j.to_check_count ? 'text-amber-800' : 'text-neutral-500'}`}>{['queued', 'running'].includes(j.status) ? 'Reading the statement…' : j.error || ''}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Bank() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('suggested');
  const [pick, setPick] = useState(null);
  const cfgQ = useQuery({ queryKey: ['bank_cfg'], queryFn: () => setting('bank') });
  const linksQ = useQuery({ queryKey: ['bank_links'], queryFn: async () => { const { data, error } = await supabase.from('bank_links').select('*').order('created_date', { ascending: false }); if (error) throw error; return data; },
    refetchInterval: (q) => ((q.state.data || []).some((l) => ['requested', 'code_received'].includes(l.status)) ? 3000 : false) });
  const accQ = useQuery({ queryKey: ['bank_accounts'], queryFn: async () => { const { data, error } = await supabase.from('bank_accounts').select('*').eq('active', true); if (error) throw error; return data; } });
  const txQ = useQuery({ queryKey: ['bank_tx'], queryFn: async () => { const { data, error } = await supabase.from('bank_transactions').select('id,account_id,booking_date,amount,counterparty,remittance,match_status,rent_payment_id,matched_by').order('booking_date', { ascending: false }).limit(1000); if (error) throw error; return data; } });
  const { data: payments = [] } = useQuery({ queryKey: ['rent_payments'], queryFn: () => base44.entities.RentPayment.list('-due_date', 5000) });
  const cfg = cfgQ.data;
  const refresh = () => ['bank_links', 'bank_accounts', 'bank_tx', 'rent_payments', 'actions'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  // Back from the bank: hand the code to the server.
  useEffect(() => {
    const code = params.get('code'); const state = params.get('state');
    if (!code || !state) return;
    supabase.from('bank_links').update({ code, status: 'code_received', updated_date: new Date().toISOString() }).eq('state', state).eq('status', 'awaiting_user')
      .then(() => { setParams({}, { replace: true }); refresh(); });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const confirm = useMutation({ mutationFn: async ({ tx, rent }) => { const { error } = await supabase.rpc('confirm_bank_match', { p_tx: tx, p_rent: rent }); if (error) throw error; }, onSuccess: () => { setPick(null); refresh(); } });
  const ignore = useMutation({ mutationFn: async (tx) => { const { error } = await supabase.from('bank_transactions').update({ match_status: 'ignored', rent_payment_id: null }).eq('id', tx); if (error) throw error; }, onSuccess: refresh });
  const syncNow = useMutation({ mutationFn: () => saveSetting('bank_request', { sync: true }) });

  const byId = useMemo(() => Object.fromEntries(payments.map((p) => [p.id, p])), [payments]);
  const open = payments.filter((p) => Number(p.outstanding) > 0.005 && p.status !== 'paid');
  const credits = (txQ.data || []).filter((t) => t.amount > 0);
  const rows = tab === 'all' ? (txQ.data || []) : credits.filter((t) => (tab === 'suggested' ? t.match_status === 'suggested' : tab === 'unmatched' ? t.match_status === 'unmatched' : t.match_status === 'matched'));
  const links = linksQ.data || [];

  if (cfgQ.isLoading) return <TenantShell title="Bank"><p className="text-[13px] text-neutral-400">Loading…</p></TenantShell>;
  const tabBtn = (k, label, n) => <button key={k} onClick={() => setTab(k)} className={`h-8 px-3 text-[12px] border ${tab === k ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white border-neutral-300 text-neutral-600'}`}>{label}{n != null && <span className="ml-1.5 font-fig opacity-70">{n}</span>}</button>;

  return (
    <TenantShell title="Bank" subtitle="PB Abbey's accounts from the monthly statements. Payments are matched to the rent; nothing can be paid from here."
      actions={cfg?.app_id && links.some((l) => l.status === 'linked') && <Button variant="outline" className="gap-2 border-neutral-300" onClick={() => syncNow.mutate()} disabled={syncNow.isPending}><RefreshCw className="w-4 h-4" /> {syncNow.isSuccess ? 'Requested' : 'Sync now'}</Button>}>
      <>
        {/* accounts + linking */}
        <div className="mb-8 grid md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4">
          <div className="bg-white border rule">
            <p className="px-4 py-2.5 border-b rule text-[11px] uppercase tracking-[0.1em] text-neutral-400">Accounts</p>
            <ul className="divide-y divide-neutral-200">
              {(accQ.data || []).map((a) => (
                <li key={a.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="font-medium flex items-center gap-1.5"><Landmark className="w-4 h-4 text-neutral-400" />{a.name}</p><p className="text-[12px] text-neutral-500 font-fig">{a.bank}{a.iban ? ` · ${a.iban}` : ''} · {a.balance_date ? `balance on ${fmtDate(a.balance_date)}` : a.last_sync ? `synced ${fmtDate(a.last_sync)}` : ''}</p></div>
                  <p className="font-fig text-[16px] shrink-0">{a.balance != null ? gbp(a.balance) : '—'}</p>
                </li>
              ))}
              {!(accQ.data || []).length && <li className="px-4 py-6 text-[13px] text-neutral-500">No statement imported yet.</li>}
            </ul>
          </div>
          <StatementImport onDone={refresh} />
        </div>

        {/* transactions */}
        <div className="mb-3 flex flex-wrap gap-2">
          {tabBtn('suggested', 'To confirm', credits.filter((t) => t.match_status === 'suggested').length)}
          {tabBtn('unmatched', 'Money in, not matched', credits.filter((t) => t.match_status === 'unmatched').length)}
          {tabBtn('matched', 'Matched', credits.filter((t) => t.match_status === 'matched').length)}
          {tabBtn('all', 'All transactions')}
        </div>
        <ul className="bg-white border rule divide-y divide-neutral-200">
          {rows.slice(0, 300).map((t) => {
            const p = byId[t.rent_payment_id];
            return (
              <li key={t.id} className="px-4 py-3 flex flex-col md:flex-row md:items-center gap-2 md:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px]"><span className={`font-fig font-medium ${t.amount > 0 ? 'text-emerald-700' : 'text-neutral-800'}`}>{t.amount > 0 ? '+' : ''}{gbp(t.amount)}</span> <span className="text-neutral-500">· {fmtDate(t.booking_date)}</span> {t.counterparty && <span className="font-medium">· {t.counterparty}</span>}</p>
                  {t.remittance && <p className="text-[12px] text-neutral-500 break-words">{t.remittance}</p>}
                  {p && <p className="text-[12px] mt-0.5">{t.match_status === 'matched' ? 'Pays' : 'Probably'}: <b>{p.tenant_name}</b> · {p.notes?.split(' — ')[0]} · due {fmtDate(p.due_date)}{t.matched_by === 'auto' ? <span className="text-neutral-400"> · matched automatically</span> : ''}</p>}
                  {pick === t.id && (
                    <select autoFocus defaultValue="" onChange={(e) => e.target.value && confirm.mutate({ tx: t.id, rent: e.target.value })} className="mt-2 h-9 w-full max-w-xl px-2 border border-neutral-300 bg-white text-[13px]">
                      <option value="" disabled>Which rent does this pay?</option>
                      {open.map((o) => <option key={o.id} value={o.id}>{o.tenant_name} · {o.notes?.split(' — ')[0]} · due {fmtDate(o.due_date)} · {gbp(o.outstanding)} owed</option>)}
                    </select>
                  )}
                </div>
                {t.amount > 0 && t.match_status !== 'matched' && (
                  <div className="flex flex-wrap gap-1.5 shrink-0">
                    {t.match_status === 'suggested' && p && <button onClick={() => confirm.mutate({ tx: t.id, rent: p.id })} className="h-8 px-2.5 inline-flex items-center gap-1 text-[12px] bg-neutral-900 text-white"><Check className="w-3.5 h-3.5" /> Yes</button>}
                    <button onClick={() => setPick(pick === t.id ? null : t.id)} className="h-8 px-2.5 text-[12px] border border-neutral-300 text-neutral-600">Other rent…</button>
                    {t.match_status !== 'ignored' && <button onClick={() => ignore.mutate(t.id)} className="h-8 px-2.5 inline-flex items-center gap-1 text-[12px] border border-neutral-300 text-neutral-500"><X className="w-3.5 h-3.5" /> Not rent</button>}
                  </div>
                )}
              </li>
            );
          })}
          {!rows.length && <li className="px-4 py-8 text-center text-[13px] text-neutral-400">{(accQ.data || []).length ? 'Nothing here.' : 'Transactions appear here once a statement is imported.'}</li>}
        </ul>
        <p className="mt-2 text-[12px] text-neutral-500">A payment is matched on its own only when the tenant's name is on it and the amount is exactly what they owe; each confirmation teaches the app the name used on the bank line.</p>
      </>
    </TenantShell>
  );
}
