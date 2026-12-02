// Forgiving receipt search: ignores case, accents, spaces, hyphens and punctuation, so
// "leroy merlin" finds "LEROY-MERLIN", and also matches amounts ("76", "76,00") and
// dates ("29/07/2019", "2019-07-29", "juillet 2019" is not needed: type 07/2019).
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function receiptHaystack(r) {
  const d = r.receipt_date || '';
  const [y, m, day] = d.split('-');
  const amt = Number(r.total_amount);
  const amounts = Number.isFinite(amt) ? [amt.toFixed(2), String(Math.abs(amt)), Math.abs(amt).toFixed(2)] : [];
  return norm([r.vendor_name, r.file_name, r.country, r.ocr_text, r.extraction_notes, d, day && `${day}/${m}/${y}`, ...amounts].join(' '));
}

// Every word of the query must appear (in any order).
export function matchesQuery(r, query) {
  const words = String(query || '').trim().split(/\s+/).map(norm).filter(Boolean);
  if (!words.length) return true;
  const hay = r.__hay || (r.__hay = receiptHaystack(r));
  return words.every((w) => hay.includes(w));
}
