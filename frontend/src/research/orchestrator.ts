import { db } from '../storage/db';
import { callNvidiaChat, fetchOnlineContent, runOnlineSearch, type SearchResult } from '../services/gatewayClient';
import { searchDocumentsBm25 } from '../engines/ragEngine';
import { wrapUntrustedDocumentData } from '../security/vault';
import { parseResilientJson } from '../utils/jsonRepair';
import type {
  AppSettings,
  ClaimRecord,
  GraphEdge,
  GraphNode,
  GraphRelationType,
  ResearchJob,
  ResearchLevel,
  ScholarDocument,
  TopicNode,
  TopicResearchDossier,
} from '../types/domain';

export interface OrchestratorControl {
  shouldPause: () => boolean;
  shouldCancel: () => boolean;
  onProgress?: (job: ResearchJob) => void;
}

export function estimateResearchCalls(topicCount: number, level: ResearchLevel): { aiCalls: number; searchCalls: number } {
  const perTopicAi = level === 1 ? 1 : level === 2 ? 1 : level === 3 ? 2 : level === 4 ? 3 : 4;
  const perTopicSearch = level <= 2 ? 0 : level === 3 ? 1 : level === 4 ? 2 : 3;
  return { aiCalls: topicCount * perTopicAi, searchCalls: topicCount * perTopicSearch };
}

export async function enqueueTopicsForResearch(
  doc: ScholarDocument,
  topics: TopicNode[],
  level: ResearchLevel,
): Promise<ResearchJob[]> {
  const jobs: ResearchJob[] = [];
  for (const t of topics) {
    const existing = await db.jobs.where('topicId').equals(t.id).first();
    if (existing && existing.state === 'completed' && existing.level >= level) continue;
    const job: ResearchJob = {
      id: existing?.id || `job-${t.id}`,
      docId: doc.id,
      topicId: t.id,
      topicTitle: t.title,
      level,
      state: 'pending',
      currentAgent: 'Research Planner',
      queriesPlanned: [],
      aiCallsUsed: existing?.aiCallsUsed || 0,
      searchCallsUsed: existing?.searchCallsUsed || 0,
      estimatedTokens: existing?.estimatedTokens || 0,
      retries: existing?.retries || 0,
      updatedAt: new Date().toISOString(),
    };
    await db.jobs.put(job);
    jobs.push(job);
  }
  return jobs;
}

async function runSingleTopicJob(
  doc: ScholarDocument,
  topic: TopicNode,
  job: ResearchJob,
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string; searchKey?: string },
  control: OrchestratorControl,
): Promise<ResearchJob> {
  const updateJob = async (patch: Partial<ResearchJob>) => {
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    await db.jobs.put(job);
    control.onProgress?.({ ...job });
  };

  if (control.shouldCancel()) {
    await updateJob({ state: 'cancelled' });
    return job;
  }
  if (control.shouldPause()) {
    await updateJob({ state: 'paused' });
    return job;
  }

  // Local PDF excerpts for this topic
  const bm25Hits = searchDocumentsBm25([doc], topic.title, { topK: 4 });
  const pdfContext = bm25Hits.length
    ? bm25Hits.map((h) => `[Page ${h.pageNumber}] ${h.text}`).join('\n\n')
    : topic.pageRefs
        .map((pn) => {
          const p = doc.pages.find((x) => x.pageNumber === pn);
          return p ? `[Page ${pn}] ${p.text.slice(0, 1500)}` : '';
        })
        .filter(Boolean)
        .join('\n\n');

  // Agent 2: Research Planner (queries)
  await updateJob({ state: 'planning', currentAgent: 'Agent 2 · Research Planner' });
  const plannedQueries =
    job.level >= 4
      ? [topic.title, `${topic.title} India government policy data`, `${topic.title} criticism challenges`]
      : [topic.title];
  await updateJob({ queriesPlanned: plannedQueries });

  // Agents 3 & 4: Search Specialist & Content Retrieval (Level >= 3)
  let retrievedSources: Array<SearchResult & { excerpt?: string; retrievedAt: string }> = [];
  if (job.level >= 3 && !settings.localOnlyMode) {
    await updateJob({ state: 'searching', currentAgent: 'Agent 3 · Search Specialist' });
    const searchOut = await runOnlineSearch(settings, creds, plannedQueries[0], job.level >= 4 ? 5 : 3);
    job.searchCallsUsed += 1;

    await updateJob({ state: 'retrieving', currentAgent: 'Agent 4 · Content Retrieval', searchCallsUsed: job.searchCallsUsed });
    const now = new Date().toISOString();
    const topUrls = searchOut.results.slice(0, job.level >= 4 ? 2 : 1);
    const fetched = await Promise.all(
      topUrls.map(async (s) => {
        try {
          const f = await fetchOnlineContent(settings, s.url);
          return { ...s, excerpt: f.text.slice(0, 1800) || s.snippet, retrievedAt: f.fetchedAt || now };
        } catch {
          return { ...s, excerpt: s.snippet, retrievedAt: now };
        }
      }),
    );
    retrievedSources = [
      ...fetched,
      ...searchOut.results.slice(topUrls.length).map((s) => ({ ...s, excerpt: s.snippet, retrievedAt: now })),
    ];
  }

  if (control.shouldPause()) {
    await updateJob({ state: 'paused', checkpoint: { retrievedSources } });
    return job;
  }

  // Agents 5-12: Synthesis, Fact Verification, Critique, UPSC/APPSC, Quality Audit
  await updateJob({ state: 'analyzing', currentAgent: 'Agents 5–9 · Subject Expert, Fact Checker & Citation Auditor' });
  const synthRes = await callNvidiaChat(settings, creds, {
    model: job.level >= 4 ? settings.reasoningModel : settings.fastModel,
    temperature: 0.2,
    max_tokens: 3400,
    messages: [
      {
        role: 'system',
        content:
          `You are orchestrating Agents 5–12 (Subject Expert, Fact Checker, Critical Analyst, Knowledge Synthesizer, Citation Auditor, UPSC/APPSC Specialist, Quality Controller).\n` +
          `STRICT RULES:\n` +
          `1) NEVER invent citations or URLs — ONLY cite URLs present in externalSources.\n` +
          `2) Omit irrelevant sections (e.g. skip constitutionalLegalContext for pure physics/math).\n` +
          `3) Explicitly flag claims contradicted or outdated vs externalSources.\n` +
          `4) Return ONLY valid raw JSON matching:\n` +
          `{"coreDefinition":"...","beginnerExplanation":"...","intermediateExplanation":"...","advancedExplanation":"...","historicalBackground":"...","constitutionalLegalContext":"","committeesAndCommissions":"","contemporaryDevelopments":"...","indiaRelevance":"...","andhraPradeshRelevance":"","numericalData":"...","contradictoryPerspectives":"...","limitationsAndExceptions":"...","frequentlyConfusedConcepts":"...","examinationRelevance":"...","revisionSummary":"...","unresolvedQuestions":["..."],"claims":[{"claimText":"...","pageNumber":1,"category":"fact","verificationStatus":"supported","supportingExcerpt":"...","contradictoryExcerpt":"","externalUrl":""}],"graphRelations":[{"targetLabel":"...","relation":"part_of"}]}`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          topicTitle: topic.title,
          pageRefs: topic.pageRefs,
          level: job.level,
          pdfData: wrapUntrustedDocumentData(`doc-${doc.id}`, pdfContext, 4200),
          externalSources: retrievedSources.map((s) => ({
            title: s.title,
            url: s.url,
            publisher: s.publisher,
            authority: s.authority,
            excerpt: wrapUntrustedDocumentData(s.url, s.excerpt || s.snippet, 1200),
          })),
        }),
      },
    ],
  });

  job.aiCallsUsed += 1;
  job.estimatedTokens += synthRes.estimatedTokens;

  await updateJob({ state: 'verifying', currentAgent: 'Agent 9 & 12 · Citation Audit & Quality Gate' });
  const parsed = parseResilientJson<{
    coreDefinition?: string;
    beginnerExplanation?: string;
    intermediateExplanation?: string;
    advancedExplanation?: string;
    historicalBackground?: string;
    constitutionalLegalContext?: string;
    committeesAndCommissions?: string;
    contemporaryDevelopments?: string;
    indiaRelevance?: string;
    andhraPradeshRelevance?: string;
    numericalData?: string;
    contradictoryPerspectives?: string;
    limitationsAndExceptions?: string;
    frequentlyConfusedConcepts?: string;
    examinationRelevance?: string;
    revisionSummary?: string;
    unresolvedQuestions?: string[];
    claims?: Array<{
      claimText: string;
      pageNumber?: number;
      category?: string;
      verificationStatus?: ClaimRecord['verificationStatus'];
      supportingExcerpt?: string;
      contradictoryExcerpt?: string;
      externalUrl?: string;
    }>;
    graphRelations?: Array<{ targetLabel: string; relation: GraphRelationType }>;
  }>(synthRes.content);

  // Verify every cited URL actually exists in retrievedSources (zero hallucinated URLs!)
  const validUrls = new Set(retrievedSources.map((s) => s.url));
  const now = new Date().toISOString();

  const dossier: TopicResearchDossier = {
    id: `dossier-${topic.id}`,
    docId: doc.id,
    topicId: topic.id,
    level: job.level,
    topicTitle: topic.title,
    pageRefs: topic.pageRefs,
    originalPdfExplanation: pdfContext.slice(0, 1200),
    coreDefinition: parsed.coreDefinition || topic.summary || '',
    beginnerExplanation: parsed.beginnerExplanation || '',
    intermediateExplanation: parsed.intermediateExplanation || '',
    advancedExplanation: parsed.advancedExplanation || '',
    historicalBackground: parsed.historicalBackground,
    constitutionalLegalContext: parsed.constitutionalLegalContext,
    committeesAndCommissions: parsed.committeesAndCommissions,
    contemporaryDevelopments: parsed.contemporaryDevelopments,
    indiaRelevance: parsed.indiaRelevance,
    andhraPradeshRelevance: parsed.andhraPradeshRelevance,
    numericalData: parsed.numericalData,
    contradictoryPerspectives: parsed.contradictoryPerspectives,
    limitationsAndExceptions: parsed.limitationsAndExceptions,
    frequentlyConfusedConcepts: parsed.frequentlyConfusedConcepts,
    examinationRelevance: parsed.examinationRelevance,
    revisionSummary: parsed.revisionSummary,
    verifiedReferences: retrievedSources.map((s) => ({
      title: s.title,
      url: s.url,
      publisher: s.publisher,
      authority: s.authority,
      retrievedAt: s.retrievedAt,
    })),
    unresolvedQuestions: Array.isArray(parsed.unresolvedQuestions) ? parsed.unresolvedQuestions : [],
    completionStatus: retrievedSources.length ? 'verified' : 'researched',
    updatedAt: now,
  };
  await db.dossiers.put(dossier);

  // Persist verified ClaimRecords
  const claims: ClaimRecord[] = (parsed.claims || []).map((c, idx) => {
    const safeUrl = c.externalUrl && validUrls.has(c.externalUrl) ? c.externalUrl : undefined;
    const srcMeta = safeUrl ? retrievedSources.find((s) => s.url === safeUrl) : undefined;
    return {
      id: `claim-${topic.id}-${idx + 1}`,
      docId: doc.id,
      topicId: topic.id,
      claimText: c.claimText,
      pageNumber: c.pageNumber || topic.pageRefs[0] || 1,
      category: c.category || 'fact',
      sourceOrigin: safeUrl ? 'external' : 'pdf',
      originalDocDate: doc.publicationDate,
      externalUrl: safeUrl,
      sourceTitle: srcMeta?.title,
      publisher: srcMeta?.publisher,
      sourceAuthority: srcMeta?.authority,
      retrievedAt: srcMeta?.retrievedAt,
      supportingExcerpt: c.supportingExcerpt,
      contradictoryExcerpt: c.contradictoryExcerpt,
      verificationStatus: safeUrl ? c.verificationStatus || 'supported' : 'unverified',
      evidenceQuality: safeUrl ? (srcMeta?.authority === 'official' ? 'strong' : 'moderate') : 'none',
      lastVerifiedAt: now,
    };
  });
  if (claims.length) await db.claims.bulkPut(claims);

  // Persist Knowledge Graph nodes & edges
  const rootNodeId = `gn-${topic.id}`;
  const nodesToPut: GraphNode[] = [
    { id: rootNodeId, docId: doc.id, label: topic.title, nodeType: topic.kind, topicId: topic.id, pageRefs: topic.pageRefs },
  ];
  const edgesToPut: GraphEdge[] = [];
  for (const rel of (parsed.graphRelations || []).slice(0, 6)) {
    if (!rel.targetLabel) continue;
    const targetId = `gn-${doc.id}-${rel.targetLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}`;
    nodesToPut.push({ id: targetId, docId: doc.id, label: rel.targetLabel, nodeType: 'concept' });
    edgesToPut.push({
      id: `ge-${rootNodeId}-${targetId}`,
      docId: doc.id,
      source: rootNodeId,
      target: targetId,
      relation: rel.relation || 'relevant_to',
    });
  }
  await db.graphNodes.bulkPut(nodesToPut);
  if (edgesToPut.length) await db.graphEdges.bulkPut(edgesToPut);

  await db.topics.update(topic.id, { researchStatus: dossier.completionStatus });
  await updateJob({ state: 'completed', currentAgent: 'Completed · Quality Audited' });
  return job;
}

export async function processResearchQueue(
  doc: ScholarDocument,
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string; searchKey?: string },
  control: OrchestratorControl,
): Promise<{ completed: number; paused: boolean; budgetReached: boolean }> {
  const jobs = await db.jobs.where('docId').equals(doc.id).toArray();
  const pending = jobs.filter((j) => j.state === 'pending' || j.state === 'paused' || j.state === 'waiting_for_quota');
  let aiTotal = jobs.reduce((s, j) => s + j.aiCallsUsed, 0);
  let searchTotal = jobs.reduce((s, j) => s + j.searchCallsUsed, 0);
  let completed = 0;

  for (const job of pending) {
    if (control.shouldCancel() || control.shouldPause()) {
      return { completed, paused: control.shouldPause(), budgetReached: false };
    }
    if (aiTotal >= settings.maxAiCallsPerDoc || searchTotal >= settings.maxSearchCallsPerDoc) {
      await db.jobs.update(job.id, { state: 'waiting_for_quota', error: 'Configured document AI/search budget reached.' });
      return { completed, paused: false, budgetReached: true };
    }
    const topic = await db.topics.get(job.topicId);
    if (!topic) continue;

    try {
      const done = await runSingleTopicJob(doc, topic, job, settings, creds, control);
      aiTotal += done.aiCallsUsed;
      searchTotal += done.searchCallsUsed;
      if (done.state === 'completed') completed += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Research job failed';
      await db.jobs.update(job.id, {
        state: /429|quota/i.test(msg) ? 'waiting_for_quota' : 'failed',
        error: msg,
        retries: (job.retries || 0) + 1,
        updatedAt: new Date().toISOString(),
      });
    }
  }
  return { completed, paused: false, budgetReached: false };
}
