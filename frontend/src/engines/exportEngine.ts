import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { jsPDF } from 'jspdf';
import type { ClaimRecord, Flashcard, ScholarDocument, TopicNode, TopicResearchDossier } from '../types/domain';

export interface ResearchReportBundle {
  document: ScholarDocument;
  topics: TopicNode[];
  dossiers: TopicResearchDossier[];
  claims: ClaimRecord[];
  flashcards: Flashcard[];
  reportTitle: string;
}

export function buildResearchMarkdown(bundle: ResearchReportBundle): string {
  const { document: doc, dossiers, claims, reportTitle } = bundle;
  const verifiedCount = claims.filter((c) => c.verificationStatus === 'supported').length;
  const lines = [
    `# ${reportTitle}`,
    `**Source Document:** ${doc.fileName} (${doc.totalPages} pages | Extracted: ${doc.extractedPages}, OCR: ${doc.ocrPages}, Failed: ${doc.failedPages})`,
    `**Generated:** ${new Date().toISOString()} | **Topics Researched:** ${dossiers.length} | **Supported Claims:** ${verifiedCount}/${claims.length}`,
    `**Methodology:** Multi-agent NVIDIA inference paired with verified public/official external retrieval.`,
    '',
    '---',
  ];

  for (const d of dossiers) {
    lines.push('', `## ${d.topicTitle} (Pages: ${d.pageRefs.join(', ')})`);
    lines.push(`**Status:** ${d.completionStatus} | **Core Definition:** ${d.coreDefinition}`);
    if (d.beginnerExplanation) lines.push('', `### Conceptual Foundation\n${d.beginnerExplanation}`);
    if (d.advancedExplanation) lines.push('', `### Advanced Analysis\n${d.advancedExplanation}`);
    if (d.constitutionalLegalContext) lines.push('', `### Constitutional & Legal Context\n${d.constitutionalLegalContext}`);
    if (d.indiaRelevance) lines.push('', `### India Relevance\n${d.indiaRelevance}`);
    if (d.andhraPradeshRelevance) lines.push('', `### Andhra Pradesh Relevance\n${d.andhraPradeshRelevance}`);
    if (d.numericalData) lines.push('', `### Supporting Data\n${d.numericalData}`);
    if (d.contradictoryPerspectives) lines.push('', `### Contradictory Perspectives\n${d.contradictoryPerspectives}`);
    if (d.examinationRelevance) lines.push('', `### UPSC / APPSC Exam Relevance\n${d.examinationRelevance}`);
    if (d.verifiedReferences.length) {
      lines.push('', '**Verified References:**');
      for (const r of d.verifiedReferences) lines.push(`- [${r.title}](${r.url}) (${r.publisher || r.authority || 'web'})`);
    }
  }

  lines.push('', '---', '## Known Limitations', '- Free public APIs may have narrower recall than paid search indices; offline mode uses cached data only.');
  return lines.join('\n');
}

export function buildClaimsCsv(claims: ClaimRecord[]): string {
  const esc = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
  const header = ['ClaimID', 'Page', 'Category', 'Status', 'EvidenceQuality', 'ClaimText', 'SourceURL', 'Publisher'].join(',');
  const rows = claims.map((c) =>
    [c.id, String(c.pageNumber), c.category, c.verificationStatus, c.evidenceQuality, c.claimText, c.externalUrl || '', c.publisher || '']
      .map(esc)
      .join(','),
  );
  return [header, ...rows].join('\n');
}

export function buildAnkiFlashcardsCsv(flashcards: Flashcard[]): string {
  const esc = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
  return flashcards.map((f) => [f.clozeText || f.front, f.back, f.tags.join(' ')].map(esc).join(',')).join('\n');
}

export function buildBibliographyExport(dossiers: TopicResearchDossier[]): string {
  const seen = new Set<string>();
  const refs: string[] = [];
  for (const d of dossiers) {
    for (const r of d.verifiedReferences) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      refs.push(`${r.publisher || 'Source'}. "${r.title}". ${r.url} (Retrieved ${r.retrievedAt})`);
    }
  }
  return refs.join('\n');
}

function cleanPdfLine(str: string): string {
  return String(str || '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[→➔➜]/g, '->')
    .replace(/[✦★☆●▪▫◆◇]/g, '*')
    .replace(/[🔥⚡🎯🔍📰🔇⚠]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013/g, '-')
    .replace(/\u2014/g, ' -- ')
    .replace(/\u2026/g, '...')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F\uFFFD]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function generateTopperNotesPdfBytes(params: {
  title: string;
  subjectTag?: string;
  keywordsUsed: string[];
  pdfPages?: number[];
  notesMarkdown: string;
  sources: Array<{ title: string; url: string; publisher?: string; authority?: string }>;
}): Uint8Array {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = 210;
  const pageH = 297;
  const margin = 15;
  const usable = pageW - margin * 2;
  let y = margin;

  const NAVY: [number, number, number] = [15, 76, 129];
  const DARK: [number, number, number] = [15, 23, 42];
  const SLATE: [number, number, number] = [71, 85, 105];

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 16) {
      pdf.addPage();
      y = margin;
    }
  };

  const writeWrapped = (text: string, opts: { size?: number; bold?: boolean; color?: [number, number, number]; indent?: number; spaceAfter?: number } = {}) => {
    const clean = cleanPdfLine(text);
    if (!clean) return;
    const size = opts.size ?? 9.5;
    const indent = opts.indent ?? 0;
    const col = opts.color ?? DARK;
    pdf.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    pdf.setTextColor(col[0], col[1], col[2]);
    const wrapped = pdf.splitTextToSize(clean, usable - indent);
    const lineH = size * 0.43;
    for (const wl of wrapped) {
      ensureSpace(lineH + 1);
      pdf.text(wl, margin + indent, y);
      y += lineH;
    }
    y += opts.spaceAfter ?? 1.4;
  };

  const drawBanner = (heading: string) => {
    ensureSpace(22);
    y += 1.5;
    pdf.setFillColor(235, 243, 251);
    pdf.rect(margin, y - 4.6, usable, 8, 'F');
    pdf.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
    pdf.rect(margin, y - 4.6, 1.8, 8, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10.2);
    pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    pdf.text(cleanPdfLine(heading), margin + 4, y + 0.5);
    y += 6.5;
  };

  // Header accent + metadata block
  pdf.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.rect(margin, y - 3, usable, 1.2, 'F');
  y += 2.5;
  writeWrapped('SCHOLARFORGE AI · IAS TOPPER RESEARCH NOTES', { size: 8.8, bold: true, color: NAVY, spaceAfter: 1 });
  writeWrapped(params.title, { size: 13.5, bold: true, color: DARK, spaceAfter: 1.5 });
  writeWrapped(
    `Subject: ${params.subjectTag || 'General Studies'} | Keywords: ${params.keywordsUsed.join(', ')}${params.pdfPages?.length ? ` | PDF Pages: ${params.pdfPages.join(', ')}` : ''}`,
    { size: 8.5, color: SLATE, spaceAfter: 3 },
  );

  // Render Markdown sections cleanly with consecutive line deduplication
  const seenRecent = new Set<string>();
  for (const rawLine of String(params.notesMarkdown || '').split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^---+$/.test(trimmed) || /^\|[-:\s|]+\|$/.test(trimmed)) {
      if (!trimmed) y += 1.2;
      continue;
    }
    if (/^#\s+/.test(trimmed)) continue; // Already rendered in title banner
    if (/^#{2,3}\s+/.test(trimmed)) {
      drawBanner(trimmed.replace(/^#+\s*/, ''));
      continue;
    }
    const isBullet = /^[-*•]\s+/.test(trimmed);
    const bodyText = isBullet ? `* ${trimmed.replace(/^[-*•]\s+/, '')}` : trimmed;
    const dedupKey = cleanPdfLine(bodyText).toLowerCase();
    if (dedupKey.length > 24 && seenRecent.has(dedupKey)) continue;
    seenRecent.add(dedupKey);
    writeWrapped(bodyText, {
      size: 9.3,
      indent: isBullet ? 3 : 0,
      spaceAfter: isBullet ? 1.1 : 1.5,
    });
  }

  if (params.sources.length) {
    drawBanner(`Verified Internet Sources (${params.sources.length})`);
    for (const s of params.sources) {
      ensureSpace(6);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.8);
      pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
      const label = cleanPdfLine(`* ${s.title} (${s.publisher || s.authority || 'source'}) ->`);
      const wrapped = pdf.splitTextToSize(label, usable - 2);
      wrapped.forEach((wl: string, idx: number) => {
        ensureSpace(4.2);
        if (idx === 0 && s.url) pdf.textWithLink(wl, margin + 2, y, { url: s.url });
        else pdf.text(wl, margin + 2, y);
        y += 3.9;
      });
      y += 0.8;
    }
  }

  const total = pdf.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.25);
    pdf.line(margin, pageH - 12, pageW - margin, pageH - 12);
    pdf.setFontSize(8);
    pdf.setTextColor(120, 120, 120);
    pdf.text(`ScholarForge AI · Page ${p} of ${total}`, pageW / 2, pageH - 7.5, { align: 'center' });
  }

  return new Uint8Array(pdf.output('arraybuffer'));
}

export function generatePdfReportBytes(bundle: ResearchReportBundle): Uint8Array {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const mdLines = buildResearchMarkdown(bundle).split('\n');
  let y = 16;
  const pageH = 297;
  const margin = 15;
  const usable = 180;

  for (const line of mdLines) {
    const clean = cleanPdfLine(line.replace(/^#+\s*/, ''));
    if (!clean) {
      y += 2;
      continue;
    }
    const isHeading = /^#{1,3}\s/.test(line);
    pdf.setFont('helvetica', isHeading ? 'bold' : 'normal');
    pdf.setFontSize(isHeading ? 11 : 9.2);
    const wrapped = pdf.splitTextToSize(clean, usable);
    for (const wLine of wrapped) {
      if (y > pageH - 16) {
        pdf.addPage();
        y = margin;
      }
      pdf.text(wLine, margin, y);
      y += isHeading ? 5 : 4.1;
    }
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}

export async function generateDocxReportBytes(bundle: ResearchReportBundle): Promise<Uint8Array> {
  const children: Paragraph[] = [
    new Paragraph({ text: bundle.reportTitle, heading: HeadingLevel.TITLE }),
    new Paragraph({
      children: [
        new TextRun({
          text: `${bundle.document.fileName} · ${bundle.document.totalPages} pages · ${bundle.dossiers.length} researched topics`,
          italics: true,
        }),
      ],
    }),
  ];
  for (const d of bundle.dossiers) {
    children.push(new Paragraph({ text: `${d.topicTitle} (pp. ${d.pageRefs.join(', ')})`, heading: HeadingLevel.HEADING_1 }));
    if (d.coreDefinition) children.push(new Paragraph({ text: `Core Definition: ${d.coreDefinition}` }));
    if (d.advancedExplanation) children.push(new Paragraph({ text: d.advancedExplanation }));
    if (d.examinationRelevance) children.push(new Paragraph({ text: `Exam Relevance: ${d.examinationRelevance}` }));
  }
  const doc = new Document({ creator: 'ScholarForge AI', title: bundle.reportTitle, sections: [{ children }] });
  const b64 = await Packer.toBase64String(doc);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function triggerFileDownload(content: string | Uint8Array, filename: string, mime: string): void {
  const blob =
    typeof content === 'string'
      ? new Blob([content], { type: mime })
      : new Blob([content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
