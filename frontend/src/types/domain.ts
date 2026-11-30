export type PageQualityStatus = 'extracted' | 'partial' | 'ocr' | 'failed';

export interface PageExtractionResult {
  pageNumber: number;
  status: PageQualityStatus;
  text: string;
  charCount: number;
  usedOcr: boolean;
  hasTables: boolean;
  tableConfidence?: 'high' | 'medium' | 'low';
  tables?: string[][][];
  footnotes?: string[];
  equations?: string[];
  hasImages: boolean;
  warning?: string;
}

export interface ScholarDocument {
  id: string;
  title: string;
  fileName: string;
  sha256: string;
  fileSize: number;
  importedAt: string;
  publicationDate?: string;
  language: string;
  totalPages: number;
  extractedPages: number;
  partialPages: number;
  failedPages: number;
  ocrPages: number;
  pdfBlob?: ArrayBuffer;
  pages: PageExtractionResult[];
  toc: Array<{ title: string; pageNumber: number; level: number }>;
  bibliography: string[];
  aiConsentGranted: boolean;
  lastUpdatedAt: string;
}

export type TopicKind =
  | 'document'
  | 'chapter'
  | 'section'
  | 'topic'
  | 'subtopic'
  | 'concept'
  | 'claim'
  | 'evidence';

export type TopicCategoryTag =
  | 'major_topic'
  | 'minor_topic'
  | 'definition'
  | 'terminology'
  | 'historical_event'
  | 'date'
  | 'numerical_fact'
  | 'scientific_principle'
  | 'constitutional_provision'
  | 'law_amendment'
  | 'scheme'
  | 'institution'
  | 'committee'
  | 'report'
  | 'case_study'
  | 'geography'
  | 'personality'
  | 'theory'
  | 'argument'
  | 'counterargument'
  | 'exception'
  | 'unresolved_question'
  | 'outdated_risk'
  | 'prerequisite';

export type ResearchStatus =
  | 'awaiting_research'
  | 'in_progress'
  | 'researched'
  | 'verified'
  | 'manual_review';

export interface TopicNode {
  id: string;
  docId: string;
  parentId: string | null;
  kind: TopicKind;
  title: string;
  summary: string;
  pageRefs: number[];
  categoryTags: TopicCategoryTag[];
  importance: 'high' | 'medium' | 'low';
  difficulty: 'basic' | 'intermediate' | 'advanced';
  examRelevance: string[]; // e.g. ['Prelims', 'GS2', 'APPSC']
  researchStatus: ResearchStatus;
  secondPassDiscovered?: boolean;
  createdAt: string;
}

export type VerificationStatus =
  | 'supported'
  | 'partially_supported'
  | 'contradicted'
  | 'outdated'
  | 'unverified'
  | 'insufficient_evidence'
  | 'disputed'
  | 'opinion_interpretation';

export interface ClaimRecord {
  id: string;
  docId: string;
  topicId: string;
  claimText: string;
  pageNumber: number;
  category: string;
  sourceOrigin: 'pdf' | 'external' | 'ai_synthesis' | 'user_note';
  originalDocDate?: string;
  externalUrl?: string;
  sourceTitle?: string;
  publisher?: string;
  sourceAuthority?: 'official' | 'academic' | 'encyclopedic' | 'web';
  publishedAt?: string;
  retrievedAt?: string;
  supportingExcerpt?: string;
  contradictoryExcerpt?: string;
  verificationStatus: VerificationStatus;
  evidenceQuality: 'strong' | 'moderate' | 'weak' | 'none';
  lastVerifiedAt: string;
  history?: Array<{
    previousStatus: VerificationStatus;
    newInfo: string;
    changedAt: string;
    sourceUrl?: string;
  }>;
}

export type ResearchLevel = 1 | 2 | 3 | 4 | 5;

export interface TopicResearchDossier {
  id: string;
  docId: string;
  topicId: string;
  level: ResearchLevel;
  topicTitle: string;
  pageRefs: number[];
  originalPdfExplanation: string;
  coreDefinition: string;
  beginnerExplanation: string;
  intermediateExplanation: string;
  advancedExplanation: string;
  historicalBackground?: string;
  theoriesAndPrinciples?: string;
  constitutionalLegalContext?: string;
  committeesAndCommissions?: string;
  datesAndTimelines?: string;
  contemporaryDevelopments?: string;
  indiaRelevance?: string;
  andhraPradeshRelevance?: string;
  globalContext?: string;
  realWorldExamples?: string;
  numericalData?: string;
  contradictoryPerspectives?: string;
  limitationsAndExceptions?: string;
  frequentlyConfusedConcepts?: string;
  relatedTopics?: string[];
  sourceBackedConclusions?: string;
  examinationRelevance?: string;
  revisionSummary?: string;
  verifiedReferences: Array<{
    title: string;
    url: string;
    publisher?: string;
    authority?: string;
    retrievedAt: string;
  }>;
  unresolvedQuestions: string[];
  completionStatus: ResearchStatus;
  updatedAt: string;
}

export type JobState =
  | 'pending'
  | 'extracting'
  | 'planning'
  | 'searching'
  | 'retrieving'
  | 'analyzing'
  | 'verifying'
  | 'synthesizing'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'cancelled'
  | 'waiting_for_quota';

export interface ResearchJob {
  id: string;
  docId: string;
  topicId: string;
  topicTitle: string;
  level: ResearchLevel;
  state: JobState;
  currentAgent: string;
  queriesPlanned: string[];
  aiCallsUsed: number;
  searchCallsUsed: number;
  estimatedTokens: number;
  retries: number;
  error?: string;
  checkpoint?: Record<string, unknown>;
  updatedAt: string;
}

export type GraphRelationType =
  | 'causes'
  | 'depends_on'
  | 'contradicts'
  | 'supports'
  | 'part_of'
  | 'similar_to'
  | 'different_from'
  | 'precedes'
  | 'follows'
  | 'regulates'
  | 'implemented_by'
  | 'relevant_to';

export interface GraphNode {
  id: string;
  docId: string;
  label: string;
  nodeType: string;
  topicId?: string;
  pageRefs?: number[];
}

export interface GraphEdge {
  id: string;
  docId: string;
  source: string;
  target: string;
  relation: GraphRelationType;
}

export interface Flashcard {
  id: string;
  docId: string;
  topicId: string;
  front: string;
  back: string;
  clozeText?: string;
  tags: string[];
  // FSRS state
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  dueAt: string;
  lastReviewedAt?: string;
}

export interface QuizQuestion {
  id: string;
  docId: string;
  topicId: string;
  format:
    | 'statement_mcq'
    | 'multi_statement'
    | 'assertion_reason'
    | 'match_following'
    | 'chronological'
    | 'pair_based'
    | 'elimination'
    | 'mains_10m'
    | 'mains_15m'
    | 'essay'
    | 'interview';
  difficulty: 'basic' | 'intermediate' | 'advanced' | 'upsc_level';
  question: string;
  options?: string[];
  answerIndex?: number;
  explanation: string;
  isVerifiedPyq: false; // Never invent PYQs; AI-generated questions always marked clearly
  pyqYearTag?: string;
}

export interface MistakeEntry {
  id: string;
  docId: string;
  topicId: string;
  question: string;
  mistakeCategory:
    | 'knowledge_gap'
    | 'conceptual_misunderstanding'
    | 'factual_mistake'
    | 'elimination_mistake'
    | 'overconfidence';
  notes: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Array<{ pageNumber: number; excerpt: string; url?: string }>;
  createdAt: string;
}

export interface ChatSession {
  id: string;
  docId: string; // 'multi' for multi-document
  scopeLabel: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface UserNote {
  id: string;
  docId: string;
  topicId?: string;
  pageNumber?: number;
  content: string;
  updatedAt: string;
}

export interface AppSettings {
  id: 'singleton';
  gatewayUrl: string;
  gatewayAccessToken?: string;
  authMode: 'byok' | 'owner_gateway';
  fastModel: string;
  reasoningModel: string;
  visionModel: string;
  embeddingModel: string;
  searchProvider: string;
  searxngUrl?: string;
  maxAiCallsPerDoc: number;
  maxSearchCallsPerDoc: number;
  maxResearchDepth: number;
  concurrency: number;
  theme: 'light' | 'dark' | 'system';
  fontSize: number;
  localOnlyMode: boolean;
}
