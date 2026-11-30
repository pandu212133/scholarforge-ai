import * as pdfjsLib from 'pdfjs-dist';
import { sha256Buffer } from '../security/vault';
import type { PageExtractionResult, ScholarDocument } from '../types/domain';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
}

interface TextItemLike {
  str: string;
  transform: number[];
  width?: number;
}

export function detectLanguage(sampleText: string): string {
  if (/[\u0C00-\u0C7F]/.test(sampleText)) return 'Telugu / Mixed';
  if (/[\u0900-\u097F]/.test(sampleText)) return 'Hindi / Devanagari / Mixed';
  return 'English';
}

/**
 * Reconstructs reading order including 2-column academic/newspaper PDFs by separating left/right bands.
 */
export function reconstructReadingOrder(items: TextItemLike[], pageWidth: number): string {
  if (!items.length) return '';
  const midX = pageWidth * 0.48;
  const leftItems = items.filter((it) => (it.transform?.[4] ?? 0) < midX && it.str.trim());
  const rightItems = items.filter((it) => (it.transform?.[4] ?? 0) >= midX && it.str.trim());
  const looksTwoCol = leftItems.length > 25 && rightItems.length > 25 && pageWidth > 420;

  const sortBlock = (arr: TextItemLike[]) => {
    const sorted = arr
      .slice()
      .sort((a, b) => (b.transform?.[5] ?? 0) - (a.transform?.[5] ?? 0) || (a.transform?.[4] ?? 0) - (b.transform?.[4] ?? 0));
    const lines: string[] = [];
    let currentY: number | null = null;
    let buf: string[] = [];
    for (const it of sorted) {
      const y = Math.round(it.transform?.[5] ?? 0);
      if (currentY !== null && Math.abs(y - currentY) > 6) {
        if (buf.length) lines.push(buf.join(' ').replace(/\s+/g, ' ').trim());
        buf = [];
      }
      currentY = y;
      if (it.str) buf.push(it.str);
    }
    if (buf.length) lines.push(buf.join(' ').replace(/\s+/g, ' ').trim());
    return lines.join('\n');
  };

  if (looksTwoCol) {
    return `${sortBlock(leftItems)}\n\n${sortBlock(rightItems)}`.trim();
  }
  return sortBlock(items);
}

function detectPageSignals(text: string): {
  footnotes: string[];
  equations: string[];
  hasTables: boolean;
  tableConfidence?: 'high' | 'medium' | 'low';
} {
  const lines = text.split('\n');
  const footnotes = lines.filter((l) => /^\s*(?:\[\d+\]|\d{1,2}\.\s+[A-Z]|Note:)/i.test(l)).slice(0, 6);
  const equations = lines
    .filter((l) => /[=∑∫√±≤≥≈∆αβγλθ]/.test(l) && l.length < 120)
    .slice(0, 6);
  const tabularLines = lines.filter((l) => /\s{3,}|\t|\|/.test(l) || /(\d+%?.*){3,}/.test(l));
  const hasTables = tabularLines.length >= 3;
  const tableConfidence = !hasTables ? undefined : tabularLines.length >= 6 ? 'high' : 'medium';
  return { footnotes, equations, hasTables, tableConfidence };
}

function stripRepeatedHeadersFooters(pages: PageExtractionResult[]): PageExtractionResult[] {
  if (pages.length < 3) return pages;
  const firstLines = new Map<string, number>();
  const lastLines = new Map<string, number>();
  for (const p of pages) {
    const ls = p.text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!ls.length) continue;
    firstLines.set(ls[0], (firstLines.get(ls[0]) || 0) + 1);
    lastLines.set(ls[ls.length - 1], (lastLines.get(ls[ls.length - 1]) || 0) + 1);
  }
  const threshold = Math.max(2, Math.floor(pages.length * 0.45));
  return pages.map((p) => {
    const ls = p.text.split('\n');
    if (ls.length > 2 && (firstLines.get(ls[0].trim()) || 0) >= threshold) ls.shift();
    if (ls.length > 2 && (lastLines.get(ls[ls.length - 1].trim()) || 0) >= threshold) ls.pop();
    const cleaned = ls.join('\n').trim();
    return { ...p, text: cleaned, charCount: cleaned.length };
  });
}

export async function runLocalOcrOnPage(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
): Promise<string> {
  if (typeof document === 'undefined') return '';
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1.6 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  await page.render({ canvasContext: ctx, viewport }).promise;
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    const res = await worker.recognize(canvas);
    return String(res.data?.text || '').trim();
  } finally {
    await worker.terminate();
  }
}

export async function ingestPdfFile(
  file: File,
  opts: { enableOcrFallback?: boolean; onProgress?: (done: number, total: number, msg: string) => void } = {},
): Promise<ScholarDocument> {
  const buf = await file.arrayBuffer();
  const sha256 = await sha256Buffer(buf);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;

  const rawPages: PageExtractionResult[] = [];
  for (let p = 1; p <= totalPages; p++) {
    opts.onProgress?.(p, totalPages, `Extracting page ${p}/${totalPages}…`);
    try {
      const page = await pdfDoc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const opList = await page.getOperatorList().catch(() => null);
      const hasImages = Boolean(opList?.fnArray?.includes(pdfjsLib.OPS.paintImageXObject));
      let text = reconstructReadingOrder(content.items as TextItemLike[], viewport.width);
      let usedOcr = false;
      let status: PageExtractionResult['status'] = text.length >= 60 ? 'extracted' : 'partial';
      let warning: string | undefined;

      if (text.length < 60 && opts.enableOcrFallback) {
        opts.onProgress?.(p, totalPages, `Running local OCR on scanned page ${p}/${totalPages}…`);
        const ocrText = await runLocalOcrOnPage(pdfDoc, p).catch(() => '');
        if (ocrText.length >= 25) {
          text = ocrText;
          usedOcr = true;
          status = 'ocr';
        } else {
          warning = 'Low text density and OCR yielded minimal text.';
        }
      } else if (text.length < 60) {
        warning = text.length === 0 ? 'Scanned/image-only page (enable OCR fallback to read).' : 'Partial text extracted.';
      }

      const signals = detectPageSignals(text);
      rawPages.push({
        pageNumber: p,
        status,
        text,
        charCount: text.length,
        usedOcr,
        hasImages,
        ...signals,
        warning,
      });
    } catch (e) {
      rawPages.push({
        pageNumber: p,
        status: 'failed',
        text: '',
        charCount: 0,
        usedOcr: false,
        hasTables: false,
        hasImages: false,
        warning: e instanceof Error ? e.message : 'Failed to parse PDF page.',
      });
    }
  }

  const pages = stripRepeatedHeadersFooters(rawPages);

  // Extract outline TOC or heading fallback
  const toc: ScholarDocument['toc'] = [];
  try {
    const outline = await pdfDoc.getOutline();
    if (Array.isArray(outline)) {
      for (const item of outline.slice(0, 80)) {
        let pageNum = 1;
        if (Array.isArray(item.dest) && item.dest[0]) {
          pageNum = (await pdfDoc.getPageIndex(item.dest[0]).catch(() => 0)) + 1;
        }
        toc.push({ title: item.title, pageNumber: pageNum, level: 1 });
      }
    }
  } catch {
    // Fallback to heading heuristics below
  }
  if (!toc.length) {
    for (const p of pages) {
      const m = p.text.match(/^(?:chapter|unit|part|section)\s+[0-9ivx]+[^\n]{0,80}/im);
      if (m) toc.push({ title: m[0].trim(), pageNumber: p.pageNumber, level: 1 });
    }
  }

  const bibliography: string[] = [];
  for (const p of pages.slice(-Math.min(5, pages.length))) {
    if (/\b(references|bibliography|works cited|sources)\b/i.test(p.text)) {
      bibliography.push(...p.text.split('\n').filter((l) => l.length > 20).slice(0, 20));
    }
  }

  const sampleText = pages.slice(0, 4).map((p) => p.text).join(' ');
  return {
    id: `doc-${sha256.slice(0, 12)}`,
    title: file.name.replace(/\.pdf$/i, ''),
    fileName: file.name,
    sha256,
    fileSize: file.size,
    importedAt: new Date().toISOString(),
    language: detectLanguage(sampleText),
    totalPages,
    extractedPages: pages.filter((p) => p.status === 'extracted').length,
    partialPages: pages.filter((p) => p.status === 'partial').length,
    failedPages: pages.filter((p) => p.status === 'failed').length,
    ocrPages: pages.filter((p) => p.status === 'ocr').length,
    pdfBlob: buf,
    pages,
    toc,
    bibliography: [...new Set(bibliography)].slice(0, 40),
    aiConsentGranted: false,
    lastUpdatedAt: new Date().toISOString(),
  };
}
