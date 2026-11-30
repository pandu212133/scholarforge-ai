import { callNvidiaChat } from '../services/gatewayClient';
import { wrapUntrustedDocumentData } from '../security/vault';
import { parseResilientJson } from '../utils/jsonRepair';
import type { AppSettings, ScholarDocument, TopicCategoryTag, TopicNode } from '../types/domain';

export function inferUpscApTags(text: string): string[] {
  const tags: string[] = [];
  if (/\b(constitution|supreme court|article \d|parliament|bill|act|federal|election)\b/i.test(text)) tags.push('GS2 · Polity');
  if (/\b(bilateral|treaty|un|imf|world bank|wto|foreign|summit)\b/i.test(text)) tags.push('GS2 · IR');
  if (/\b(rbi|gdp|inflation|fiscal|budget|monetary|agriculture|msp)\b/i.test(text)) tags.push('GS3 · Economy');
  if (/\b(climate|biodiversity|forest|river|wetland|emission|disaster)\b/i.test(text)) tags.push('GS3 · Environment');
  if (/\b(isro|ai|quantum|space|cyber|biotech|defence)\b/i.test(text)) tags.push('GS3 · Sci-Tech');
  if (/\b(history|heritage|culture|society|geography|monsoon)\b/i.test(text)) tags.push('GS1');
  if (/\b(ethics|integrity|probity|governance)\b/i.test(text)) tags.push('GS4 · Ethics');
  if (/\b(andhra pradesh|amaravati|polavaram|appsc|visakhapatnam)\b/i.test(text)) tags.push('APPSC');
  return tags.length ? tags : ['Prelims / General'];
}

export function buildBaselineTopicTree(doc: ScholarDocument): TopicNode[] {
  const now = new Date().toISOString();
  const rootId = `topic-root-${doc.id}`;
  const nodes: TopicNode[] = [
    {
      id: rootId,
      docId: doc.id,
      parentId: null,
      kind: 'document',
      title: doc.title,
      summary: `${doc.totalPages} pages (${doc.extractedPages} extracted, ${doc.ocrPages} OCR, ${doc.failedPages} failed).`,
      pageRefs: [1],
      categoryTags: ['major_topic'],
      importance: 'high',
      difficulty: 'intermediate',
      examRelevance: inferUpscApTags(doc.pages.slice(0, 3).map((p) => p.text).join(' ')),
      researchStatus: 'awaiting_research',
      createdAt: now,
    },
  ];

  // Build chapter/section nodes from TOC or semantic heading scan
  const chapterSeeds = doc.toc.length
    ? doc.toc.slice(0, 20)
    : doc.pages
        .filter((p) => p.text.trim().length > 80)
        .filter((_, idx) => idx % Math.max(1, Math.floor(doc.pages.length / 10)) === 0)
        .map((p) => ({
          title: p.text.split('\n')[0]?.slice(0, 90) || `Section starting Page ${p.pageNumber}`,
          pageNumber: p.pageNumber,
          level: 1,
        }));

  chapterSeeds.forEach((ch, idx) => {
    const chId = `topic-ch-${doc.id}-${idx + 1}`;
    const pageObj = doc.pages.find((p) => p.pageNumber === ch.pageNumber);
    const snippet = (pageObj?.text || '').slice(0, 260);
    nodes.push({
      id: chId,
      docId: doc.id,
      parentId: rootId,
      kind: 'chapter',
      title: ch.title,
      summary: snippet,
      pageRefs: [ch.pageNumber],
      categoryTags: ['major_topic'],
      importance: idx < 5 ? 'high' : 'medium',
      difficulty: 'intermediate',
      examRelevance: inferUpscApTags(`${ch.title} ${snippet}`),
      researchStatus: 'awaiting_research',
      createdAt: now,
    });
  });

  return nodes;
}

export async function discoverTopicsWithAi(
  doc: ScholarDocument,
  existingNodes: TopicNode[],
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string },
  secondPass = false,
): Promise<TopicNode[]> {
  const chunks: Array<{ pageNumber: number; text: string }> = [];
  const step = Math.max(1, Math.ceil(doc.pages.length / 12));
  for (let i = 0; i < doc.pages.length; i += step) {
    const p = doc.pages[i];
    if (p.text.trim()) chunks.push({ pageNumber: p.pageNumber, text: p.text.slice(0, 1400) });
  }

  const alreadyFound = existingNodes.map((n) => n.title).slice(0, 40);
  const res = await callNvidiaChat(settings, creds, {
    model: settings.fastModel,
    temperature: 0.15,
    max_tokens: 3200,
    messages: [
      {
        role: 'system',
        content: secondPass
          ? `Perform an independent SECOND PASS audit of this document to find MISSED topics, minor concepts, committees, numerical facts, exceptions, or outdated risks NOT in alreadyFound. Return ONLY raw JSON: {"topics":[{"title":"...","kind":"topic","pageRefs":[1],"summary":"...","importance":"high","difficulty":"intermediate","categoryTags":["definition"]}]}.`
          : `Analyze this document hierarchy and extract key topics, definitions, laws, committees, numerical facts, and case studies with exact pageRefs. Return ONLY raw JSON: {"topics":[{"title":"...","kind":"topic","pageRefs":[1],"summary":"...","importance":"high","difficulty":"intermediate","categoryTags":["major_topic"]}]}.`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          title: doc.title,
          alreadyFound: secondPass ? alreadyFound : [],
          excerpts: chunks.map((c) => ({
            page: c.pageNumber,
            data: wrapUntrustedDocumentData(`page-${c.pageNumber}`, c.text, 1200),
          })),
        }),
      },
    ],
  });

  const parsed = parseResilientJson<{
    topics?: Array<{
      title: string;
      kind?: TopicNode['kind'];
      pageRefs?: number[];
      summary?: string;
      importance?: TopicNode['importance'];
      difficulty?: TopicNode['difficulty'];
      categoryTags?: TopicCategoryTag[];
    }>;
  }>(res.content);

  const now = new Date().toISOString();
  const rootId = `topic-root-${doc.id}`;
  return (parsed.topics || [])
    .filter((t) => t.title && !alreadyFound.some((e) => e.toLowerCase() === t.title.toLowerCase()))
    .map((t, idx) => ({
      id: `topic-${secondPass ? 'p2' : 'p1'}-${doc.id}-${Date.now()}-${idx}`,
      docId: doc.id,
      parentId: rootId,
      kind: t.kind || 'topic',
      title: t.title,
      summary: t.summary || '',
      pageRefs: Array.isArray(t.pageRefs) && t.pageRefs.length ? t.pageRefs : [1],
      categoryTags: Array.isArray(t.categoryTags) && t.categoryTags.length ? t.categoryTags : ['major_topic'],
      importance: t.importance || 'medium',
      difficulty: t.difficulty || 'intermediate',
      examRelevance: inferUpscApTags(`${t.title} ${t.summary || ''}`),
      researchStatus: 'awaiting_research',
      secondPassDiscovered: secondPass,
      createdAt: now,
    }));
}
