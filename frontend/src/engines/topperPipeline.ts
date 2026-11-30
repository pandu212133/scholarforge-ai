import { callNvidiaChat, fetchOnlineContent, runOnlineSearch, type SearchResult } from '../services/gatewayClient';
import { wrapUntrustedDocumentData } from '../security/vault';
import { parseResilientJson } from '../utils/jsonRepair';
import type { AppSettings, ScholarDocument } from '../types/domain';

export interface ExtractedHeadline {
  id: string;
  title: string;
  pageNumber: number;
  context: string;
}

export interface HeadlineCluster {
  id: string;
  clusterTitle: string;
  subjectTag: string;
  rationale: string;
  headlines: ExtractedHeadline[];
}

export interface ClusterSummaryResult {
  clusterId: string;
  clusterTitle: string;
  subjectTag: string;
  executiveSummary: string;
  mergedPoints: string[];
  keywords: string[];
}

export interface TopperNotesResult {
  clusterId: string;
  keywordsUsed: string[];
  notesMarkdown: string;
  sources: Array<{ title: string; url: string; publisher?: string; authority: string }>;
  generatedAt: string;
}

/**
 * Extracts distinct headlines / topic lines across all pages of an uploaded PDF.
 */
export function extractPdfHeadlines(doc: ScholarDocument): ExtractedHeadline[] {
  const out: ExtractedHeadline[] = [];
  const seen = new Set<string>();

  for (const page of doc.pages) {
    const lines = page.text.split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length < 18 || line.length > 160) continue;
      if (/^(page\s+\d+|\d+\s+of\s+\d+|https?:\/\/|www\.)/i.test(line)) continue;
      if (/^•/.test(line) && line.length > 130) continue;

      const looksLikeHeading =
        /^\d+[\.\)]\s+[A-Z]/.test(line) ||
        /^(?:chapter|unit|part|topic|gs[1-4]|appsc)\b/i.test(line) ||
        (!/[.,;]$/.test(line) && /^[A-Z0-9"‘']/.test(line) && line.split(/\s+/).length >= 3 && line.split(/\s+/).length <= 22);

      if (!looksLikeHeading) continue;
      const cleanTitle = line.replace(/^\d+[\.\)]\s*/, '').trim();
      const key = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (key.length < 12 || seen.has(key)) continue;
      seen.add(key);

      const context = lines.slice(i + 1, i + 4).join(' ').slice(0, 320);
      out.push({
        id: `hl-${page.pageNumber}-${out.length + 1}`,
        title: cleanTitle,
        pageNumber: page.pageNumber,
        context,
      });
      if (out.length >= 90) return out;
    }
  }

  // Fallback if PDF has dense prose with few standalone headings
  if (!out.length) {
    for (const page of doc.pages.slice(0, 40)) {
      const firstSentence = page.text.split(/(?<=[.!?])\s+/)[0]?.trim();
      if (firstSentence && firstSentence.length >= 20) {
        out.push({
          id: `hl-${page.pageNumber}-fallback`,
          title: firstSentence.slice(0, 130),
          pageNumber: page.pageNumber,
          context: page.text.slice(0, 320),
        });
      }
    }
  }

  return out;
}

/**
 * Page 1: Sends extracted PDF headlines to NVIDIA AI to analyze each headline and cluster
 * same-topic headlines together regardless of source/section.
 */
export async function aiClusterHeadlines(
  headlines: ExtractedHeadline[],
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string },
): Promise<HeadlineCluster[]> {
  if (!headlines.length) return [];

  const targetList = headlines.slice(0, 60);
  const res = await callNvidiaChat(settings, creds, {
    model: settings.fastModel,
    temperature: 0.15,
    max_tokens: 3800,
    messages: [
      {
        role: 'system',
        content:
          `You are a UPSC & Academic Information Architect.\n` +
          `Analyze each extracted PDF headline and CLUSTER headlines that cover the SAME underlying topic/theme together (even if they come from different sections or phrasing).\n` +
          `Do NOT cluster unrelated topics together just because they share generic words like "India", "Court", or "Report".\n` +
          `Return ONLY valid raw JSON (no markdown fences):\n` +
          `{"clusters":[{"clusterTitle":"Unified concise topic title","subjectTag":"GS2 · Polity / GS3 · Economy / etc.","rationale":"1-line reason why these headlines belong together","headlineIds":["hl-1-1","hl-3-2"]}]}\n` +
          `Every input headlineId should appear in exactly one cluster.`,
      },
      {
        role: 'user',
        content: JSON.stringify(
          targetList.map((h) => ({
            id: h.id,
            page: h.pageNumber,
            headline: wrapUntrustedDocumentData(h.id, h.title, 180),
          })),
        ),
      },
    ],
  });

  const parsed = parseResilientJson<{
    clusters?: Array<{
      clusterTitle?: string;
      subjectTag?: string;
      rationale?: string;
      headlineIds?: string[];
    }>;
  }>(res.content);

  const byId = new Map(targetList.map((h) => [h.id, h]));
  const assigned = new Set<string>();
  const clusters: HeadlineCluster[] = [];

  for (const [idx, c] of (parsed.clusters || []).entries()) {
    const members: ExtractedHeadline[] = [];
    for (const hid of c.headlineIds || []) {
      const h = byId.get(hid);
      if (h && !assigned.has(hid)) {
        assigned.add(hid);
        members.push(h);
      }
    }
    if (!members.length) continue;
    clusters.push({
      id: `cl-${Date.now()}-${idx + 1}`,
      clusterTitle: c.clusterTitle || members[0].title,
      subjectTag: c.subjectTag || 'General Studies',
      rationale: c.rationale || 'Semantically grouped by AI',
      headlines: members,
    });
  }

  // Ensure any leftover headlines are preserved cleanly as standalone clusters
  for (const h of targetList) {
    if (!assigned.has(h.id)) {
      clusters.push({
        id: `cl-rem-${h.id}`,
        clusterTitle: h.title,
        subjectTag: 'General Studies',
        rationale: 'Standalone topic from PDF',
        headlines: [h],
      });
    }
  }

  return clusters.sort((a, b) => b.headlines.length - a.headlines.length);
}

/**
 * Page 2: Summarises the selected cluster's headlines + PDF pages and extracts searchable keywords.
 */
export async function aiSummarizeCluster(
  cluster: HeadlineCluster,
  doc: ScholarDocument,
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string },
): Promise<ClusterSummaryResult> {
  const pageNums = [...new Set(cluster.headlines.map((h) => h.pageNumber))].slice(0, 6);
  const pageTexts = pageNums.map((pn) => ({
    page: pn,
    text: wrapUntrustedDocumentData(`page-${pn}`, doc.pages.find((p) => p.pageNumber === pn)?.text || '', 1500),
  }));

  const res = await callNvidiaChat(settings, creds, {
    model: settings.fastModel,
    temperature: 0.2,
    max_tokens: 2400,
    messages: [
      {
        role: 'system',
        content:
          `You are a Senior UPSC Mentor. Summarize the clustered headlines and their PDF excerpts into one crisp consolidated brief, and extract 6–10 high-yield searchable keywords/concepts for deep internet research.\n` +
          `Return ONLY valid raw JSON (no markdown fences):\n` +
          `{"executiveSummary":"3-5 line consolidated summary","mergedPoints":["point 1","point 2","point 3"],"keywords":["keyword 1","keyword 2","keyword 3"]}`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          clusterTitle: cluster.clusterTitle,
          subjectTag: cluster.subjectTag,
          headlines: cluster.headlines.map((h) => `[Page ${h.pageNumber}] ${h.title}`),
          pdfExcerpts: pageTexts,
        }),
      },
    ],
  });

  const parsed = parseResilientJson<{
    executiveSummary?: string;
    mergedPoints?: string[];
    keywords?: string[];
  }>(res.content);

  return {
    clusterId: cluster.id,
    clusterTitle: cluster.clusterTitle,
    subjectTag: cluster.subjectTag,
    executiveSummary: parsed.executiveSummary || cluster.headlines.map((h) => h.title).join('; '),
    mergedPoints: Array.isArray(parsed.mergedPoints) ? parsed.mergedPoints : [],
    keywords: Array.isArray(parsed.keywords) && parsed.keywords.length ? parsed.keywords : [cluster.clusterTitle],
  };
}

/**
 * Page 3: Searches the internet for the selected keyword(s), retrieves authentic pages, and builds
 * comprehensive IAS Topper-grade structured notes.
 */
export async function aiBuildTopperNotesForKeyword(
  cluster: HeadlineCluster,
  summary: ClusterSummaryResult,
  selectedKeywords: string[],
  doc: ScholarDocument,
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string; searchKey?: string },
  onStatus?: (msg: string) => void,
): Promise<TopperNotesResult> {
  const queryBase = selectedKeywords.join(' ');
  onStatus?.(`Searching internet sources for: ${queryBase}…`);

  const searchRes = await runOnlineSearch(settings, creds, queryBase, 6);
  const retrieved: Array<SearchResult & { fullExcerpt: string }> = [];

  onStatus?.(`Found ${searchRes.results.length} sources — retrieving full content…`);
  for (const item of searchRes.results.slice(0, 4)) {
    try {
      const fetched = await fetchOnlineContent(settings, item.url);
      retrieved.push({ ...item, fullExcerpt: fetched.text.slice(0, 2200) || item.snippet });
    } catch {
      retrieved.push({ ...item, fullExcerpt: item.snippet });
    }
  }
  for (const item of searchRes.results.slice(4)) {
    retrieved.push({ ...item, fullExcerpt: item.snippet });
  }

  onStatus?.(`Synthesizing IAS Topper-grade notes with ${settings.reasoningModel}…`);
  const pageRefs = [...new Set(cluster.headlines.map((h) => h.pageNumber))].join(', ');

  const aiRes = await callNvidiaChat(settings, creds, {
    model: settings.reasoningModel,
    temperature: 0.2,
    max_tokens: 4096,
    messages: [
      {
        role: 'system',
        content:
          `You are an All-India Ranker (IAS Topper) preparing comprehensive, exam-ready, gathered notes combining the uploaded PDF's cluster summary with live retrieved internet research.\n` +
          `STRICT CITATION RULE: Only cite URLs actually present in retrievedSources; never fabricate URLs or data.\n` +
          `Write in crisp, structured Markdown using EXACTLY this IAS Topper Note Format:\n` +
          `# ${cluster.clusterTitle} — Focus: ${selectedKeywords.join(', ')}\n` +
          `## 1. UPSC / APPSC Syllabus Micro-Mapping\n` +
          `## 2. Core Concept & Context (Why in News)\n` +
          `## 3. Constitutional, Statutory & Institutional Linkage\n(Articles, Acts, Ministries, Committees, SC Judgments)\n` +
          `## 4. Official Data, Indices & Facts (Prelims High-Yield)\n` +
          `## 5. Multi-Dimensional Analysis (GS1/GS2/GS3/GS4 Angles)\n` +
          `## 6. Challenges, Criticisms & Balanced Way Forward\n` +
          `## 7. Prelims Elimination Traps (2 Statement Traps)\n` +
          `## 8. Ready-to-Plug Mains Answer Framework\n(3-line Intro + 3 Body Subheadings + Conclusion + One 150-word Practice Question)\n` +
          `## 9. Verified Sources & PDF Pages\n(PDF Pages: ${pageRefs} + Retrieved Internet URLs)`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          documentTitle: doc.title,
          pdfPages: pageRefs,
          clusterSummary: summary.executiveSummary,
          mergedPdfPoints: summary.mergedPoints,
          selectedKeywords,
          retrievedSources: retrieved.map((r) => ({
            title: r.title,
            url: r.url,
            publisher: r.publisher,
            authority: r.authority,
            excerpt: wrapUntrustedDocumentData(r.url, r.fullExcerpt, 1600),
          })),
        }),
      },
    ],
  });

  return {
    clusterId: cluster.id,
    keywordsUsed: selectedKeywords,
    notesMarkdown: aiRes.content,
    sources: retrieved.map((r) => ({
      title: r.title,
      url: r.url,
      publisher: r.publisher,
      authority: r.authority,
    })),
    generatedAt: new Date().toISOString(),
  };
}
