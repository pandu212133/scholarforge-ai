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

export function generatePdfReportBytes(bundle: ResearchReportBundle): Uint8Array {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const mdLines = buildResearchMarkdown(bundle).split('\n');
  let y = 16;
  const pageH = 297;
  const margin = 15;
  const usable = 180;

  for (const line of mdLines) {
    const clean = line.replace(/₹/g, 'Rs. ').replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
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
