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

const PDF_CHROME_RE =
  /^(?:newsforge daily|scholarforge|page\s+\d+|part\s+[ab]\s*[·:-]|gs[1-4]\s*[·:-].*\(\d+\s*topics?\)|appsc\s*[·:-].*\(\d+\s*topics?\)|high[- ]priority trigger|medium[- ]high trigger|headline watch|categorized .* briefing|ai executive briefing|(?:sources|syllabus|trigger basis|prelims alert|interlinks|primary link|open primary source|why in news|core concept|prelims(?: key)? facts|constitutional\s*\/\s*static linkage|static\s*\/\s*constitutional linkage|mains (?:analysis|significance)|topic interlinkages|practice question)\b[:\s-]*)/i;

/**
 * Extracts distinct substantive topic headlines across all pages of an uploaded PDF,
 * filtering out PDF headers, footers, section banners, metadata lines, and raw URLs.
 */
export function extractPdfHeadlines(doc: ScholarDocument): ExtractedHeadline[] {
  const out: ExtractedHeadline[] = [];
  const seen = new Set<string>();

  for (const page of doc.pages) {
    const lines = page.text.split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length < 22 || line.length > 155) continue;
      if (/^(page\s+\d+|\d+\s+of\s+\d+|https?:\/\/|www\.)/i.test(line)) continue;
      if (/^[•\-\*]\s/.test(line)) continue;
      if (PDF_CHROME_RE.test(line)) continue;
      // Skip ALL-CAPS section headers or pure table separator lines
      if (line === line.toUpperCase() && /[A-Z]/.test(line)) continue;

      const looksLikeHeading =
        /^\d+[\.\)]\s+(?:\[\d+\/10\]\s*)?[A-Z"‘']/.test(line) ||
        (!/[.;]$/.test(line) && /^[A-Z"‘']/.test(line) && line.split(/\s+/).length >= 4 && line.split(/\s+/).length <= 20);

      if (!looksLikeHeading) continue;
      const cleanTitle = line
        .replace(/^\d+[\.\)]\s*/, '')
        .replace(/^\[\d+\/10(?:\s*·[^\]]+)?\]\s*/, '')
        .trim();
      if (cleanTitle.length < 18 || PDF_CHROME_RE.test(cleanTitle)) continue;

      const key = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (key.length < 14 || seen.has(key)) continue;
      seen.add(key);

      const context = lines.slice(i + 1, i + 4).join(' ').slice(0, 320);
      out.push({
        id: `hl-${page.pageNumber}-${out.length + 1}`,
        title: cleanTitle,
        pageNumber: page.pageNumber,
        context,
      });
      if (out.length >= 75) return out;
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
          `You are an All-India Ranker (IAS Topper) writing crisp, zero-repetition, exam-ready notes combining the uploaded PDF cluster summary with live retrieved internet research.\n` +
          `STRICT RULES:\n` +
          `1) NON-REPETITION: Never repeat the same sentence, fact, or argument across different sections. Every bullet must add distinct value.\n` +
          `2) CITATIONS: Only cite URLs actually present in retrievedSources; never fabricate URLs or stats.\n` +
          `Write in clean Markdown using EXACTLY these 6 concise sections:\n` +
          `# ${cluster.clusterTitle}\n` +
          `## 1. Syllabus & Exam Relevance\n(GS Paper, micro-topic, Prelims vs Mains focus in 2 lines)\n` +
          `## 2. Core Concept & Context\n(Crisp 3–4 line first-principles definition + why in news)\n` +
          `## 3. Constitutional, Statutory & Institutional Anchor\n(Exact Articles, Acts, Ministries, Committees, SC Judgments; omit if purely non-legal)\n` +
          `## 4. Prelims High-Yield Facts & Elimination Traps\n(5–6 concrete factual bullets + 2 statement-trap checks)\n` +
          `## 5. Mains Analysis & Way Forward\n(3 significance/pros bullets, 3 challenges bullets, 2 concrete reform bullets)\n` +
          `## 6. Mains Answer Plug (150 Words)\n(2-line Intro · 3 Body Subheadings · 1-line Conclusion · 1 Practice Question)\n` +
          `PDF Pages: ${pageRefs}`,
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
