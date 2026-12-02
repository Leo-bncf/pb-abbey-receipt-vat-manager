// Word invoices (.docx) are turned into a PDF in the browser before upload, so
// they go through the normal reading pipeline and can be previewed like any PDF.
// Old binary .doc files can't be read here: the caller asks for a PDF instead.
import mammoth from 'mammoth/mammoth.browser';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

export const isWord = (file) => /\.docx$/i.test(file.name);
export const isOldWord = (file) => /\.doc$/i.test(file.name);

export async function wordToPdf(file) {
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  // Render the document on an A4-width white page off screen, then rasterise it.
  const page = document.createElement('div');
  page.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;padding:48px;background:#fff;color:#000;'
    + 'font:13px/1.45 Arial,Helvetica,sans-serif;box-sizing:border-box';
  page.innerHTML = `<style>table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:3px 6px;vertical-align:top}
    img{max-width:100%}p{margin:0 0 6px}h1,h2,h3{margin:8px 0}</style>${html}`;
  document.body.appendChild(page);
  try {
    await Promise.all([...page.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
    const canvas = await html2canvas(page, { scale: 2, backgroundColor: '#ffffff' });
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
    const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight();
    const sliceH = Math.floor(canvas.width * (ph / pw)); // canvas pixels per PDF page
    for (let y = 0, n = 0; y < canvas.height; y += sliceH, n++) {
      const part = document.createElement('canvas');
      part.width = canvas.width; part.height = Math.min(sliceH, canvas.height - y);
      part.getContext('2d').drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height);
      if (n) pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, pw, part.height * (pw / canvas.width));
    }
    const name = file.name.replace(/\.docx$/i, '.pdf');
    return new File([pdf.output('blob')], name, { type: 'application/pdf' });
  } finally { page.remove(); }
}
