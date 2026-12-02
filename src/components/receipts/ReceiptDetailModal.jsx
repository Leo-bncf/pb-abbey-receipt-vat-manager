import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import {
  X, FileText, Calendar, Building2, MapPin, Coins,
  Percent, CheckCircle, AlertCircle, ExternalLink, Copy, Info, Pencil, RefreshCw
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { Badge } from '@/components/ui/badge';
import { format } from 'date-fns';
import ReceiptCrop from './ReceiptCrop';

// Fields that can be corrected by hand from the receipt's detail window.
const EDIT_FIELDS = ['vendor_name', 'receipt_date', 'total_amount', 'currency', 'vat_amount', 'vat_rate', 'country'];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const vatFromRate = (total, rate) => (rate ? r2(total - total / (1 + rate / 100)) : 0);

export default function ReceiptDetailModal({ receipt: initial, isOpen, onClose }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [receipt, setReceipt] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  useEffect(() => { setReceipt(initial); setEditing(false); setSaveErr(''); }, [initial?.id]);
  if (!isOpen || !receipt) return null;

  const startEdit = () => {
    setForm(Object.fromEntries(EDIT_FIELDS.map((f) => [f, receipt[f] ?? ''])));
    setSaveErr(''); setEditing(true);
  };
  const set = (k, v) => setForm((s) => ({ ...s, [k]: v }));
  const save = async () => {
    setSaving(true); setSaveErr('');
    try {
      const clean = {
        vendor_name: String(form.vendor_name || '').trim(),
        receipt_date: form.receipt_date || null,
        total_amount: r2(form.total_amount),
        currency: String(form.currency || receipt.currency || '').trim().toUpperCase(),
        vat_amount: r2(form.vat_amount),
        vat_rate: Number(String(form.vat_rate).replace(',', '.')) || 0,
        country: String(form.country || '').trim(),
      };
      const changed = EDIT_FIELDS.filter((f) => String(receipt[f] ?? '') !== String(clean[f] ?? ''));
      for (const f of changed) {
        await base44.entities.ReceiptCorrection.create({
          receipt_id: receipt.id, field_name: f, original_value: String(receipt[f] ?? ''), corrected_value: String(clean[f] ?? ''),
          correction_reason: 'edited from receipt details', corrected_by: user?.email || '',
        });
      }
      const vatTouched = changed.includes('vat_amount') || changed.includes('vat_rate');
      const patch = {
        ...clean,
        // VAT typed in by hand is read from the paper: it is no longer a guess.
        ...(vatTouched ? { vat_explicit: clean.vat_amount > 0 || receipt.vat_explicit, vat_inferred: false, is_tax_free: false } : {}),
        is_reviewed: true, needs_review: false, status: 'reviewed',
        reviewed_by: user?.email || '', reviewed_date: new Date().toISOString(),
      };
      await base44.entities.Receipt.update(receipt.id, patch);
      setReceipt({ ...receipt, ...patch });
      setEditing(false);
      qc.invalidateQueries({ queryKey: ['receipts'] });
    } catch (e) {
      setSaveErr(e.message || 'Could not save');
    } finally { setSaving(false); }
  };

  // Check if this is from a multi-receipt file
  const isMultiReceipt = receipt.extraction_notes?.includes('receipts from same image') || 
                         receipt.file_name?.includes('[');
  const locationMatch = receipt.extraction_notes?.match(/\[Location: ([^\]]+)\]/);
  const location = locationMatch ? locationMatch[1] : null;
  
  // Extract page number if mentioned (e.g., "page 2", "page 5")
  const pageMatch = receipt.extraction_notes?.match(/page (\d+)/i) || location?.match(/page (\d+)/i);
  const pageNumber = receipt.page_number || (pageMatch ? parseInt(pageMatch[1]) : null);
  const hasBox = Array.isArray(receipt.box_2d) && receipt.box_2d.length === 4;
  
  // For PDFs, append page number to URL
  const displayUrl = receipt.file_type === 'pdf' && pageNumber 
    ? `${receipt.file_url}#page=${pageNumber}`
    : receipt.file_url;

  const lbl = 'block text-[11px] uppercase tracking-wide text-neutral-500 mb-1';
  const formatCurrency = (amount, currency) => {
    if (!amount && amount !== 0) return '-';
    const symbols = { GBP: '£', EUR: '€', USD: '$' };
    const symbol = symbols[currency] || currency || '';
    return `${symbol}${Number(amount).toFixed(2)}`;
  };

  const fields = [
    { label: 'Vendor', value: receipt.vendor_name, icon: Building2 },
    { label: 'Date', value: receipt.receipt_date ? format(new Date(receipt.receipt_date), 'dd/MM/yyyy') : '-', icon: Calendar },
    { label: 'Country', value: receipt.country, icon: MapPin },
    { label: 'Currency', value: receipt.currency, icon: Coins },
    { label: 'Total Amount', value: formatCurrency(receipt.total_amount, receipt.currency), icon: Coins, highlight: true },
    { label: 'VAT Amount', value: formatCurrency(receipt.vat_amount, receipt.currency), icon: Percent, highlight: true },
    { label: 'VAT Rate', value: receipt.vat_rate ? `${receipt.vat_rate}%` : '-', icon: Percent },
    { label: 'VAT', value: receipt.vat_explicit ? 'Printed on receipt' : (receipt.vat_inferred ? 'Rate inferred (not printed)' : 'Calculated from rate'), icon: CheckCircle },
    { label: 'Tax Free', value: receipt.is_tax_free ? 'Yes' : 'No', icon: AlertCircle },
  ];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="bg-white rounded max-w-4xl w-full max-h-[90vh] overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded bg-neutral-100 flex items-center justify-center">
                <FileText className="w-5 h-5 text-neutral-900" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-neutral-900">Receipt Details</h2>
                <p className="text-sm text-neutral-500">{receipt.file_name}</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-neutral-100 rounded-lg transition-colors"
            >
              <X className="w-5 h-5 text-neutral-500" />
            </button>
          </div>

          {/* Content */}
          <div className="flex flex-col lg:flex-row max-h-[calc(90vh-80px)] overflow-hidden">
            {/* Left: Image Preview */}
            <div className="lg:w-1/2 p-6 bg-neutral-900 border-b lg:border-b-0 lg:border-r border-neutral-700">
              {isMultiReceipt && location && !hasBox && (
                <div className="mb-4 p-3 bg-amber-500/20 border border-amber-500/30 rounded-lg flex items-start gap-2">
                  <Info className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm text-amber-200 font-medium">Multi-receipt file</p>
                    <p className="text-xs text-amber-300 mt-1">
                      This receipt is located at: <span className="font-semibold">{location}</span>
                    </p>
                    <p className="text-xs text-amber-400 mt-1">
                      Look for vendor "{receipt.vendor_name}" with total {receipt.total_amount} {receipt.currency}
                    </p>
                  </div>
                </div>
              )}
              <div className="aspect-[3/4] rounded bg-neutral-900 border border-neutral-700 overflow-hidden relative">
                {receipt.file_url ? (
                  <ReceiptCrop fileUrl={receipt.file_url} fileType={receipt.file_type} pageNumber={pageNumber}
                    box={hasBox ? receipt.box_2d : null} className="w-full h-full" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-neutral-500">
                    <FileText className="w-16 h-16" />
                  </div>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 w-full bg-neutral-900 border-neutral-600 text-neutral-200 hover:bg-neutral-700"
                onClick={() => window.open(displayUrl, '_blank')}
              >
                <ExternalLink className="w-4 h-4 mr-2" />
                {pageNumber ? `Open Page ${pageNumber}` : 'Open Full Size'}
              </Button>
            </div>

            {/* Right: Extracted Data */}
            <div className="lg:w-1/2 p-6 overflow-y-auto">
              <div className="space-y-6">
                {/* Status & Confidence */}
                <div className="flex items-center gap-3 flex-wrap">
                  <Badge className={`
                    ${receipt.status === 'reviewed' ? 'bg-green-100 text-green-700' :
                      receipt.status === 'extracted' ? 'bg-blue-100 text-blue-700' :
                      receipt.status === 'error' ? 'bg-red-100 text-red-700' :
                      'bg-neutral-100 text-neutral-600'}
                  `}>
                    {receipt.status}
                  </Badge>
                  {receipt.confidence_score !== undefined && (
                    <Badge variant="outline" className={`
                      ${receipt.confidence_score >= 80 ? 'border-green-200 text-green-700' :
                        receipt.confidence_score >= 50 ? 'border-amber-200 text-amber-700' :
                        'border-red-200 text-red-700'}
                    `}>
                      {receipt.confidence_score}% confidence
                    </Badge>
                  )}
                  {receipt.needs_review && !receipt.is_reviewed && (
                    <Badge className="bg-amber-100 text-amber-700">
                      Needs Review
                    </Badge>
                  )}
                </div>

                {receipt.verification && receipt.verification !== 'OK' && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-[13px] text-amber-900">
                    <p className="font-semibold">Check this one against the receipt</p>
                    <p className="mt-0.5">
                      Second reader: {receipt.verification}
                      {receipt.verifier_amount != null && ` — it read ${formatCurrency(receipt.verifier_amount, receipt.currency)}`}
                      {receipt.verifier_date && ` on ${format(new Date(receipt.verifier_date), 'dd/MM/yyyy')}`}.
                    </p>
                  </div>
                )}
                {receipt.verification === 'OK' && (
                  <p className="text-[12px] text-emerald-700 flex items-center gap-1.5"><CheckCircle className="w-3.5 h-3.5" /> Amount and date confirmed by two independent readers</p>
                )}

                {editing ? (
                  <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2"><label className={lbl}>Vendor</label><Input value={form.vendor_name} onChange={(e) => set('vendor_name', e.target.value)} className="h-9" autoFocus /></div>
                      <div><label className={lbl}>Date</label><Input type="date" value={form.receipt_date || ''} onChange={(e) => set('receipt_date', e.target.value)} className="h-9" /></div>
                      <div><label className={lbl}>Country</label><Input value={form.country} onChange={(e) => set('country', e.target.value)} className="h-9" /></div>
                      <div><label className={lbl}>Total amount</label><Input type="number" step="0.01" value={form.total_amount} onChange={(e) => set('total_amount', e.target.value)} className="h-9" /></div>
                      <div><label className={lbl}>Currency</label><Input value={form.currency} onChange={(e) => set('currency', e.target.value)} className="h-9" placeholder="EUR" /></div>
                      <div><label className={lbl}>VAT rate (%)</label><Input type="number" step="0.1" value={form.vat_rate} onChange={(e) => set('vat_rate', e.target.value)} className="h-9" /></div>
                      <div><label className={lbl}>VAT amount</label><Input type="number" step="0.01" value={form.vat_amount} onChange={(e) => set('vat_amount', e.target.value)} className="h-9" /></div>
                      {Number(form.vat_rate) > 0 && Number(form.total_amount) > 0 && Math.abs(vatFromRate(Number(form.total_amount), Number(form.vat_rate)) - Number(form.vat_amount)) > 0.011 && (
                        <button type="button" onClick={() => set('vat_amount', vatFromRate(Number(form.total_amount), Number(form.vat_rate)))}
                          className="col-span-2 text-left text-[12px] text-neutral-600 hover:text-neutral-900 flex items-center gap-1.5">
                          <RefreshCw className="w-3.5 h-3.5" /> Calculate VAT: {form.vat_rate}% of {form.total_amount} → {vatFromRate(Number(form.total_amount), Number(form.vat_rate)).toFixed(2)}
                        </button>
                      )}
                    </div>
                    {saveErr && <p className="text-[12px] text-red-700">{saveErr}</p>}
                    <div className="flex gap-2">
                      <Button type="submit" disabled={saving} className="flex-1 bg-neutral-900 hover:bg-neutral-800">{saving ? 'Saving…' : 'Save'}</Button>
                      <Button type="button" variant="outline" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
                    </div>
                  </form>
                ) : (
                <>
                <Button variant="outline" size="sm" className="w-full gap-2" onClick={startEdit}>
                  <Pencil className="w-4 h-4" /> Edit (vendor, date, amount, VAT…)
                </Button>
                {/* Extracted Fields */}
                <div className="space-y-3">
                  {fields.map((field) => (
                    <div 
                      key={field.label}
                      className={`flex items-center justify-between p-3 rounded-lg ${
                        field.highlight ? 'bg-neutral-50' : 'bg-neutral-50'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <field.icon className={`w-4 h-4 ${
                          field.highlight ? 'text-neutral-900' : 'text-neutral-400'
                        }`} />
                        <span className="text-sm text-neutral-600">{field.label}</span>
                      </div>
                      <span className={`text-sm font-medium ${
                        field.highlight ? 'text-neutral-800' : 'text-neutral-900'
                      }`}>
                        {field.value || '-'}
                      </span>
                    </div>
                  ))}
                </div>
                </>
                )}

                {/* OCR Text */}
                {receipt.ocr_text && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-sm font-semibold text-neutral-700">OCR Text</h3>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigator.clipboard.writeText(receipt.ocr_text)}
                      >
                        <Copy className="w-4 h-4" />
                      </Button>
                    </div>
                    <div className="p-4 bg-neutral-50 rounded-lg max-h-48 overflow-y-auto">
                      <pre className="text-xs text-neutral-600 whitespace-pre-wrap font-mono">
                        {receipt.ocr_text}
                      </pre>
                    </div>
                  </div>
                )}

                {/* Extraction Notes */}
                {receipt.extraction_notes && (
                  <div className="p-4 bg-blue-50 rounded-lg">
                    <h3 className="text-sm font-semibold text-blue-800 mb-1">AI Notes</h3>
                    <p className="text-sm text-blue-700">{receipt.extraction_notes}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}