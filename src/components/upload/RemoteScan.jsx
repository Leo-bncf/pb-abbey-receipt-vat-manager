/* "Scan" through a scanner plugged into another computer (e.g. the Fujitsu at the house
 * in the Gard). Clicking asks our server for a scan; the small scan agent on that PC
 * scans the pile in the feeder and sends the PDF back into THIS app — the page the
 * click came from (Receipts & VAT or Carnas) decides where the receipts go.
 * Works from any device: the PC next to the scanner just needs to be on. */
import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScanLine, Loader2, CheckCircle, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/api/base44Client';
import { currentWorkspace } from '@/lib/workspace';

const ONLINE_MS = 90 * 1000; // the agent checks in at least every ~30 s
const STEP = {
  queued: 'Waiting for the scanner computer…',
  claimed: 'The scanner computer got it…',
  scanning: 'Scanning the pages in the feeder…',
  uploading: 'Sending the scan…',
};

export default function RemoteScan({ folderId, period, createdBy, disabled, label }) {
  const qc = useQueryClient();
  const [reqId, setReqId] = useState(null);
  const [duplex, setDuplex] = useState(false); // till receipts: front only (tick "Both sides" for double-sided documents)
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const [blank, setBlank] = useState(0);

  const { data: devices } = useQuery({
    queryKey: ['scan_devices'],
    queryFn: async () => {
      const { data, error } = await supabase.from('scan_devices').select('id,name,last_seen,disabled').eq('disabled', false).order('last_seen', { ascending: false, nullsFirst: false });
      if (error) throw error;
      return data || [];
    },
    refetchInterval: 10000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
  });
  const [help, setHelp] = useState(false);
  const { data: recent = [] } = useQuery({
    queryKey: ['scan_requests_recent'],
    enabled: help,
    queryFn: async () => {
      const { data, error } = await supabase.from('scan_requests').select('id,created_date,status,pages,error').order('created_date', { ascending: false }).limit(6);
      if (error) throw error;
      return data || [];
    },
    refetchInterval: help ? 5000 : false,
  });
  const { data: req } = useQuery({
    queryKey: ['scan_request', reqId],
    enabled: !!reqId,
    queryFn: async () => {
      const { data, error } = await supabase.from('scan_requests').select('*').eq('id', reqId).single();
      if (error) throw error;
      return data;
    },
    refetchInterval: (q) => (['done', 'error', 'cancelled'].includes(q.state.data?.status) ? false : 2000),
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    if (!req) return;
    if (req.status === 'done') {
      setDone(req.pages ? `${req.pages} page${req.pages > 1 ? 's' : ''} scanned — the receipts are being read below.` : 'Scanned — the receipts are being read below.');
      setBlank(req.blank_pages || 0);
      setReqId(null);
      qc.invalidateQueries({ queryKey: ['scan_jobs'] });
    } else if (req.status === 'error' || req.status === 'cancelled') {
      setErr(req.error || 'The scan did not work.');
      setReqId(null);
    }
  }, [req?.status]);

  // Give up waiting if the scanner computer never picks it up.
  useEffect(() => {
    if (!reqId || req?.status !== 'queued') return undefined;
    const t = setTimeout(async () => {
      await supabase.from('scan_requests').update({ status: 'cancelled', error: 'The scanner computer did not answer', updated_date: new Date().toISOString() }).eq('id', reqId).eq('status', 'queued');
      qc.invalidateQueries({ queryKey: ['scan_request', reqId] });
    }, 60000);
    return () => clearTimeout(t);
  }, [reqId, req?.status]);

  if (!devices?.length) return null; // no remote scanner set up: show nothing

  const online = devices.find((d) => d.last_seen && Date.now() - new Date(d.last_seen).getTime() < ONLINE_MS);
  const dev = online || devices[0];
  const busy = !!reqId;

  // Stop the current scan, or anything stuck: the scanner PC sees it within ~15 s and closes the scan software.
  const ACTIVE = ['queued', 'claimed', 'scanning', 'uploading'];
  const cancelReq = async (why) => {
    const { error } = await supabase.from('scan_requests').update({ status: 'cancelled', error: why, updated_date: new Date().toISOString() }).in('status', ACTIVE);
    if (error) { setErr(error.message); return; }
    setReqId(null); setErr(why); qc.invalidateQueries({ queryKey: ['scan_requests_recent'] });
  };
  const when = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  const go = async () => {
    setErr(''); setDone(null); setBlank(0);
    const { data, error } = await supabase.from('scan_requests').insert({
      workspace: currentWorkspace(), folder_id: folderId || null, period: period || null,
      options: { duplex }, created_by: createdBy || null,
    }).select('id').single();
    if (error) { setErr(error.message); return; }
    setReqId(data.id);
  };

  return (
    <div className="mt-3 border rule bg-white px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <Button onClick={go} disabled={disabled || busy} className="rounded-none gap-2 shrink-0">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />} {label || 'Scan'}
      </Button>
      <div className="min-w-0 flex-1 text-[13px]">
        {busy ? <span className="text-neutral-700">{STEP[req?.status] || STEP.queued}</span>
          : online ? <span className="text-neutral-600">{dev.name} · ready — put the receipts in the feeder, printed side facing down, then click</span>
          : <span className="text-neutral-500">{dev.name} · not heard from for a while: the computer next to the scanner must be on (you can still try){dev.last_seen ? ` (last seen ${new Date(dev.last_seen).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})` : ''}.</span>}
        {done && <p className="text-green-700 mt-1 flex items-center gap-1.5"><CheckCircle className="w-3.5 h-3.5 shrink-0" /> {done}</p>}
        {blank > 0 && <p className="text-amber-700 mt-1 flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5 shrink-0" /> {blank} blank page{blank > 1 ? 's' : ''} left out — probably ticket{blank > 1 ? 's' : ''} put in the wrong way round: turn {blank > 1 ? 'them' : 'it'} over and scan again.</p>}
        {err && <p className="text-red-700 mt-1 flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5 shrink-0" /> {err}</p>}
      </div>
      {!busy && <label className="flex items-center gap-1.5 text-[12px] text-neutral-500 shrink-0"><input type="checkbox" checked={duplex} onChange={(e) => setDuplex(e.target.checked)} /> Both sides</label>}
      {busy && <button onClick={() => cancelReq('Cancelled from the app')} className="text-[12px] text-neutral-600 underline shrink-0">Cancel</button>}
      <button onClick={() => setHelp((h) => !h)} className="text-[12px] text-neutral-400 hover:text-neutral-700 underline shrink-0">{help ? 'Hide scanner help' : 'Scanner help'}</button>
      {help && (
        <div className="basis-full border-t rule pt-3 mt-1 text-[12px] text-neutral-600 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span>{dev.name} · last contact {dev.last_seen ? when(dev.last_seen) : 'never'}{online ? ' (online)' : ' (not online)'}</span>
            <Button variant="outline" onClick={() => cancelReq('Scanner reset from the app')} className="rounded-none h-7 px-3 text-[12px] border-neutral-300">Reset scanner</Button>
          </div>
          <p className="text-neutral-500">Reset stops anything stuck and closes the scan software on the scanner computer (within ~15 seconds). If a Fujitsu error window is open on that computer's screen, close it too. Not online for more than 5 minutes: switch that computer on and open the Windows session — the link restarts by itself.</p>
          {recent.length > 0 && (
            <ul className="divide-y divide-neutral-100 border rule">
              {recent.map((r) => (
                <li key={r.id} className="px-3 py-1.5 flex flex-wrap gap-x-3">
                  <span className="text-neutral-400 w-28 shrink-0">{when(r.created_date)}</span>
                  <span className={r.status === 'error' ? 'text-red-700' : r.status === 'done' ? 'text-green-700' : 'text-neutral-700'}>{r.status}{r.pages ? ` · ${r.pages} page${r.pages > 1 ? 's' : ''}` : ''}</span>
                  {r.error && <span className="text-neutral-500 min-w-0 break-words">{r.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
