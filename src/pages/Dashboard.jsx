import { workspace, currentWorkspace } from '@/lib/workspace';
import React, { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Upload, Download, Search, Trash2, Eye, ChevronUp, ChevronDown,
  Folder, FolderPlus, ChevronRight, ArrowLeft, Pencil, Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { base44 } from '@/api/base44Client';
import { matchesQuery } from '@/lib/search';
import { createPageUrl } from '@/utils';
import AppShell, { StatStrip } from '@/components/AppShell';
import ReceiptDetailModal from '../components/receipts/ReceiptDetailModal';
import { format } from 'date-fns';
import { askText } from '@/components/AskText';
import { useAuth } from '@/lib/AuthContext';
import { isNotary } from '@/lib/role';

const SYM = { GBP: '£', EUR: '€', USD: '$' };
const fmt2 = (n) => (Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Amounts keep their own currency (EUR receipts are stored in EUR, not converted).
const money = (n, cur = workspace().currency) => (SYM[cur] ? `${SYM[cur]}${fmt2(n)}` : `${fmt2(n)} ${cur}`);
// Sum per currency, never adding € to £: "£1,093.03 + €220.42".
const sumBy = (rows, field) => {
  const m = {};
  rows.forEach((r) => { const c = r.currency || workspace().currency; m[c] = (m[c] || 0) + (Number(r[field]) || 0); });
  const parts = Object.entries(m).sort(([a], [b]) => (a === 'GBP' ? -1 : b === 'GBP' ? 1 : a.localeCompare(b))).map(([c, v]) => money(v, c));
  return parts.length ? parts.join(' + ') : money(0); // empty: the book's own currency (€ for Carnas)
};

const statusChip = {
  reviewed: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  extracted: 'text-neutral-600 bg-neutral-100 border-neutral-200',
  error: 'text-red-700 bg-red-50 border-red-200',
  uploaded: 'text-neutral-500 bg-neutral-50 border-neutral-200',
  processing: 'text-amber-700 bg-amber-50 border-amber-200',
};

export default function Dashboard() {
  const flat = currentWorkspace() === 'carnas'; // Carnas: no folders, every receipt in one list by date
  const { user } = useAuth();
  const readOnlyDocs = isNotary(user); // notary: can correct lines, cannot add or delete documents
  const [currentFolderId, setCurrentFolderId] = useState(null); // null = root (explorer)
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedReceipt, setSelectedReceipt] = useState(null);
  const [sortField, setSortField] = useState('receipt_date');
  const [sortDirection, setSortDirection] = useState('desc');
  const [selectedIds, setSelectedIds] = useState([]);

  const qc = useQueryClient();
  // Scans still being read: while there are any, refresh the list by itself so a ticket you
  // just scanned shows up (and can be searched) without reloading the page.
  const { data: reading = [] } = useQuery({
    queryKey: ['scan_jobs_active'],
    queryFn: () => base44.entities.ScanJob.filter({ status: 'queued' }, '-created_date', 50).then(async (q) => [...q, ...(await base44.entities.ScanJob.filter({ status: 'running' }, '-created_date', 10))]),
    refetchInterval: 15000, refetchOnWindowFocus: true,
  });
  const { data: receipts = [], isLoading } = useQuery({ queryKey: ['receipts'], queryFn: () => base44.entities.Receipt.list('-created_date', 5000), refetchInterval: reading.length ? 15000 : false, refetchOnWindowFocus: true, refetchOnMount: 'always' });
  const { data: folders = [] } = useQuery({ queryKey: ['folders'], queryFn: () => base44.entities.Folder.list('name') });

  const del = useMutation({
    mutationFn: async (ids) => { for (const id of ids) await base44.entities.Receipt.delete(id); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['receipts'] }); setSelectedIds([]); },
  });
  const createFolder = useMutation({
    mutationFn: (name) => base44.entities.Folder.create({ name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['folders'] }),
  });
  const renameFolder = useMutation({
    mutationFn: ({ id, name }) => base44.entities.Folder.update(id, { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['folders'] }),
  });
  const deleteFolder = useMutation({
    mutationFn: (id) => base44.entities.Folder.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['folders'] }); setCurrentFolderId(null); },
  });

  const isRoot = currentFolderId === null;
  const currentFolder = folders.find((f) => f.id === currentFolderId);

  // Folders with their receipt counts/totals (for the explorer tiles)
  const folderCards = useMemo(() => folders.map((f) => {
    const rs = receipts.filter((r) => r.folder_id === f.id);
    return { ...f, count: rs.length, total: sumBy(rs, 'total_amount') };
  }), [folders, receipts]);

  const rootReceipts = useMemo(() => receipts.filter((r) => !r.folder_id), [receipts]);

  // Receipts shown in the current view (a folder, or root loose receipts)
  const inScope = useMemo(() => (flat ? receipts : isRoot ? rootReceipts : receipts.filter((r) => r.folder_id === currentFolderId)), [flat, isRoot, rootReceipts, receipts, currentFolderId]);

  const stats = useMemo(() => {
    const base = isRoot ? receipts : inScope; // root stats = whole account
    return {
      count: base.length,
      total: sumBy(base, 'total_amount'),
      vat: sumBy(base, 'vat_amount'),
      vendors: new Set(base.map((r) => r.vendor_name)).size,
    };
  }, [isRoot, receipts, inScope]);

  const rows = useMemo(() => {
    let f = [...inScope];
    if (searchQuery) f = f.filter((r) => matchesQuery(r, searchQuery));
    f.sort((a, b) => {
      let av = a[sortField], bv = b[sortField];
      if (sortField.endsWith('_date')) { av = av ? new Date(av).getTime() : 0; bv = bv ? new Date(bv).getTime() : 0; }
      if (av == null) av = ''; if (bv == null) bv = '';
      return (sortDirection === 'asc' ? 1 : -1) * (av > bv ? 1 : av < bv ? -1 : 0);
    });
    return f;
  }, [inScope, searchQuery, sortField, sortDirection]);

  const sort = (field) => { if (sortField === field) setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc')); else { setSortField(field); setSortDirection('desc'); } };
  const toggleAll = (c) => setSelectedIds(c ? rows.map((r) => r.id) : []);
  const toggleOne = (id, c) => setSelectedIds((s) => (c ? [...s, id] : s.filter((i) => i !== id)));
  const delSelected = async () => { if (selectedIds.length && confirm(`Delete ${selectedIds.length} receipt(s)?`)) await del.mutateAsync(selectedIds); };
  const newFolder = async () => { const n = await askText('New folder name', { okLabel: 'Create' }); if (n && n.trim()) createFolder.mutate(n.trim()); };

  const Th = ({ field, children, right }) => (
    <th className={`px-4 py-2.5 text-xs font-semibold text-neutral-500 ${right ? 'text-right' : 'text-left'}`}>
      {field ? (
        <button onClick={() => sort(field)} className={`inline-flex items-center gap-1 hover:text-neutral-800 ${right ? 'flex-row-reverse' : ''}`}>
          {children}{sortField === field && (sortDirection === 'asc' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
        </button>
      ) : children}
    </th>
  );

  const Table = () => (
    <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden ">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 border-b border-neutral-200">
            <tr>
              <th className="px-4 py-2.5 w-10"><Checkbox checked={selectedIds.length === rows.length && rows.length > 0} onCheckedChange={toggleAll} /></th>
              <Th field="receipt_date">Date</Th>
              <Th field="vendor_name">Vendor</Th>
              <Th>Country</Th>
              <Th field="total_amount" right>Total</Th>
              {!flat && <Th right>VAT</Th>}
              <Th>Status</Th>
              <Th right>Conf.</Th>
              <th className="px-4 py-2.5 w-10"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {isLoading ? (
              <tr><td colSpan={9} className="px-4 py-16 text-center text-neutral-400">Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-16 text-center text-neutral-400">No receipts here</td></tr>
            ) : rows.map((r) => (
              <tr key={r.id} className="hover:bg-neutral-50">
                <td className="px-4 py-2.5"><Checkbox checked={selectedIds.includes(r.id)} onCheckedChange={(c) => toggleOne(r.id, c)} /></td>
                <td className="px-4 py-2.5 text-neutral-500 whitespace-nowrap">{r.receipt_date ? format(new Date(r.receipt_date), 'dd/MM/yyyy') : '—'}</td>
                <td className="px-4 py-2.5">
                  <div className="font-medium text-neutral-800">{r.vendor_name || 'Unknown'}</div>
                  <div className="text-xs text-neutral-400 truncate max-w-[220px]">{r.file_name}</div>
                </td>
                <td className="px-4 py-2.5 text-neutral-500">{r.country || '—'}</td>
                <td className="px-4 py-2.5 text-right tabular-nums font-fig font-semibold text-neutral-900">{money(r.total_amount, r.currency)}</td>
                {!flat && <td className="px-4 py-2.5 text-right tabular-nums font-fig text-neutral-500">{money(r.vat_amount, r.currency)}{r.vat_rate ? <span className="text-neutral-300"> · {Math.round(r.vat_rate)}%</span> : ''}</td>}
                <td className="px-4 py-2.5"><span className={`inline-block px-2 py-0.5 rounded text-xs border ${statusChip[r.status] || statusChip.uploaded}`}>{r.needs_review && !r.is_reviewed ? 'review' : r.status}</span></td>
                <td className="px-4 py-2.5 text-right tabular-nums font-fig text-neutral-400">{r.confidence_score != null ? `${Math.round(r.confidence_score)}%` : '—'}</td>
                <td className="px-4 py-2.5 text-right"><button onClick={() => setSelectedReceipt(r)} className="text-neutral-400 hover:text-neutral-900"><Eye className="w-4 h-4" /></button></td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="border-t-2 border-neutral-300 bg-neutral-50">
              <tr>
                <td className="px-4 py-3"></td>
                <td className="px-4 py-3 text-[11px] uppercase tracking-[0.1em] font-medium text-neutral-500" colSpan={3}>Total · {rows.length} receipt{rows.length !== 1 ? 's' : ''}</td>
                <td className="px-4 py-3 text-right tabular-nums font-fig font-semibold text-neutral-900">{sumBy(rows, 'total_amount')}</td>
                <td className="px-4 py-3 text-right tabular-nums font-fig font-semibold text-neutral-900">{sumBy(rows, 'vat_amount')}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );

  const actions = (
    <>
      {!readOnlyDocs && selectedIds.length > 0 && (
        <Button variant="outline" className="gap-2 border-red-200 text-red-600 hover:bg-red-50" onClick={delSelected} disabled={del.isPending}>
          <Trash2 className="w-4 h-4" /> Delete ({selectedIds.length})
        </Button>
      )}
      {!readOnlyDocs && isRoot && !flat && <Button variant="outline" className="gap-2" onClick={newFolder}><FolderPlus className="w-4 h-4" /> New folder</Button>}
      <Link to={createPageUrl('Reports')}><Button variant="outline" className="gap-2"><Download className="w-4 h-4" /> Export</Button></Link>
      {!readOnlyDocs && <Link to={createPageUrl('Upload')}><Button className="gap-2 bg-neutral-900 hover:bg-neutral-800 text-white"><Upload className="w-4 h-4" /> Upload</Button></Link>}
    </>
  );

  return (
    <AppShell title={flat ? 'Payments' : 'Documents'} subtitle={flat ? `${stats.count} payments · ${stats.total} paid` : `${stats.count} receipts · ${stats.total} · VAT ${stats.vat}`} actions={actions}>
      {/* Stats — ledger strip */}
      <div className="mb-6">
        <StatStrip items={flat ? [
          { label: 'Total paid', value: stats.total },
          { label: 'Payments', value: stats.count },
          { label: 'Paid to', value: `${stats.vendors} supplier${stats.vendors === 1 ? '' : 's'}` },
        ] : [
          { label: 'Total spend', value: stats.total },
          { label: 'Total VAT', value: stats.vat },
          { label: 'Receipts', value: stats.count },
          { label: 'Vendors', value: stats.vendors },
        ]} />
      </div>

      {/* Breadcrumb */}
      {!flat && <div className="flex items-center gap-2 text-sm mb-4">
        <button onClick={() => { setCurrentFolderId(null); setSelectedIds([]); }} className={`inline-flex items-center gap-1.5 ${isRoot ? 'text-neutral-900 font-medium' : 'text-neutral-500 hover:text-neutral-900'}`}>
          <Folder className="w-4 h-4" /> All documents
        </button>
        {!isRoot && (
          <>
            <ChevronRight className="w-4 h-4 text-neutral-300" />
            <span className="text-neutral-900 font-medium">{currentFolder?.name || 'Folder'}</span>
            <button onClick={async () => { const n = await askText('Rename folder', { defaultValue: currentFolder?.name, okLabel: 'Rename' }); if (n && n.trim()) renameFolder.mutate({ id: currentFolderId, name: n.trim() }); }} className="ml-1 text-neutral-400 hover:text-neutral-700"><Pencil className="w-3.5 h-3.5" /></button>
          </>
        )}
      </div>}

      {/* Search */}
      <div className="relative mb-5 max-w-md">
        <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <Input placeholder="Search store, amount (76,00), date (29/07/2019)…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-9 bg-white" />
      </div>

      {/* ROOT: folder explorer + loose receipts. FOLDER: just the table */}
      {reading.length > 0 && <p className="mb-3 text-[13px] text-blue-700 bg-white border rule px-4 py-2.5 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {reading.length} scan{reading.length > 1 ? 's' : ''} still being read — the new receipts will appear here by themselves.</p>}
      {flat && (rows.length ? <Table /> : <p className="text-[13px] text-neutral-400 py-10 text-center bg-white border rule">{searchQuery ? 'Nothing matches.' : 'No receipts yet.'}</p>)}

      {!flat && isRoot && !searchQuery && (
        <>
          {/* Folders — dense ledger table */}
          <div className="bg-white border rule overflow-hidden mb-8">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 border-b rule">
                <tr>
                  <th className="px-4 py-2.5 text-left text-[11px] uppercase tracking-[0.1em] font-medium text-neutral-400">Folder</th>
                  <th className="px-4 py-2.5 text-right text-[11px] uppercase tracking-[0.1em] font-medium text-neutral-400">Receipts</th>
                  <th className="px-4 py-2.5 text-right text-[11px] uppercase tracking-[0.1em] font-medium text-neutral-400">Total</th>
                  <th className="px-4 py-2.5 w-8"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {folderCards.map((f) => (
                  <tr key={f.id} onClick={() => { setCurrentFolderId(f.id); setSelectedIds([]); }}
                    className="group cursor-pointer hover:bg-neutral-50">
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-2.5 font-medium text-neutral-800">
                        <Folder className="w-4 h-4 text-neutral-400" strokeWidth={1.75} /> {f.name}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-fig text-neutral-600">{f.count}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-fig font-medium text-neutral-900">{f.total}</td>
                    <td className="px-4 py-3 text-right"><ChevronRight className="w-4 h-4 text-neutral-300 group-hover:text-neutral-700" /></td>
                  </tr>
                ))}
                {folderCards.length === 0 && (
                  <tr><td colSpan={4} className="px-4 py-10 text-center text-neutral-400">No folders yet — create one to organise receipts.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {rootReceipts.length > 0 && (
            <>
              <h2 className="text-[11px] uppercase tracking-[0.1em] font-medium text-neutral-400 mb-3">Unfiled receipts</h2>
              <Table />
            </>
          )}
        </>
      )}

      {!flat && (!isRoot || searchQuery) && (
        <>
          {!isRoot && (
            <button onClick={() => { setCurrentFolderId(null); setSelectedIds([]); }} className="inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 mb-3">
              <ArrowLeft className="w-4 h-4" /> Back to all documents
            </button>
          )}
          <Table />
          {!isRoot && currentFolder && (
            <button onClick={() => { if (confirm(`Delete folder "${currentFolder.name}"? Receipts inside stay but become unfiled.`)) deleteFolder.mutate(currentFolderId); }}
              className="mt-4 inline-flex items-center gap-1.5 text-sm text-red-500 hover:text-red-700">
              <Trash2 className="w-3.5 h-3.5" /> Delete this folder
            </button>
          )}
        </>
      )}

      <ReceiptDetailModal receipt={selectedReceipt} isOpen={!!selectedReceipt} onClose={() => setSelectedReceipt(null)} />
    </AppShell>
  );
}
