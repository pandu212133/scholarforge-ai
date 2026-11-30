import type { ScholarDocument } from '../types/domain';

export interface RagChunk {
  docId: string;
  docTitle: string;
  pageNumber: number;
  text: string;
  score: number;
}

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * Local BM25 retrieval across single or multiple ScholarDocuments with exact PDF page citations.
 */
export function searchDocumentsBm25(
  docs: ScholarDocument[],
  query: string,
  opts: { topK?: number; chapterPageRange?: [number, number] } = {},
): RagChunk[] {
  const qTerms = [...new Set(tokenize(query))];
  if (!qTerms.length || !docs.length) return [];

  const chunks: Array<{ docId: string; docTitle: string; pageNumber: number; text: string; tokens: string[] }> = [];
  for (const doc of docs) {
    for (const p of doc.pages) {
      if (!p.text.trim()) continue;
      if (opts.chapterPageRange && (p.pageNumber < opts.chapterPageRange[0] || p.pageNumber > opts.chapterPageRange[1])) {
        continue;
      }
      // Split long pages into ~900-char semantic chunks preserving page number
      const paras = p.text.split(/\n{2,}/);
      let buf = '';
      for (const para of paras) {
        if ((buf + '\n' + para).length > 900 && buf) {
          chunks.push({ docId: doc.id, docTitle: doc.title, pageNumber: p.pageNumber, text: buf.trim(), tokens: tokenize(buf) });
          buf = para;
        } else {
          buf = buf ? `${buf}\n${para}` : para;
        }
      }
      if (buf.trim()) {
        chunks.push({ docId: doc.id, docTitle: doc.title, pageNumber: p.pageNumber, text: buf.trim(), tokens: tokenize(buf) });
      }
    }
  }

  if (!chunks.length) return [];
  const N = chunks.length;
  const avgDl = chunks.reduce((s, c) => s + c.tokens.length, 0) / N || 1;
  const df = new Map<string, number>();
  for (const term of qTerms) {
    let count = 0;
    for (const c of chunks) if (c.tokens.includes(term)) count++;
    df.set(term, count);
  }

  const k1 = 1.5;
  const b = 0.75;
  const scored: RagChunk[] = [];

  for (const c of chunks) {
    const tfMap = new Map<string, number>();
    for (const t of c.tokens) tfMap.set(t, (tfMap.get(t) || 0) + 1);
    let score = 0;
    for (const term of qTerms) {
      const f = tfMap.get(term) || 0;
      if (!f) continue;
      const n = df.get(term) || 0;
      const idf = Math.log((N - n + 0.5) / (n + 0.5) + 1);
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (c.tokens.length / avgDl))));
    }
    if (score > 0) {
      scored.push({
        docId: c.docId,
        docTitle: c.docTitle,
        pageNumber: c.pageNumber,
        text: c.text,
        score,
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, opts.topK ?? 6);
}
