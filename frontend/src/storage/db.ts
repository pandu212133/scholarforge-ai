import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  ChatSession,
  ClaimRecord,
  Flashcard,
  GraphEdge,
  GraphNode,
  MistakeEntry,
  QuizQuestion,
  ResearchJob,
  ScholarDocument,
  TopicNode,
  TopicResearchDossier,
  UserNote,
} from '../types/domain';

export class ScholarForgeDB extends Dexie {
  documents!: Table<ScholarDocument, string>;
  topics!: Table<TopicNode, string>;
  dossiers!: Table<TopicResearchDossier, string>;
  claims!: Table<ClaimRecord, string>;
  jobs!: Table<ResearchJob, string>;
  graphNodes!: Table<GraphNode, string>;
  graphEdges!: Table<GraphEdge, string>;
  flashcards!: Table<Flashcard, string>;
  quizzes!: Table<QuizQuestion, string>;
  mistakes!: Table<MistakeEntry, string>;
  chats!: Table<ChatSession, string>;
  notes!: Table<UserNote, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('scholarforge_ai_db');
    this.version(1).stores({
      documents: 'id, sha256, importedAt, title',
      topics: 'id, docId, parentId, kind, researchStatus',
      dossiers: 'id, docId, topicId, completionStatus',
      claims: 'id, docId, topicId, verificationStatus',
      jobs: 'id, docId, topicId, state, updatedAt',
      graphNodes: 'id, docId, topicId',
      graphEdges: 'id, docId, source, target, relation',
      flashcards: 'id, docId, topicId, dueAt',
      quizzes: 'id, docId, topicId, difficulty, format',
      mistakes: 'id, docId, topicId, mistakeCategory, createdAt',
      chats: 'id, docId, updatedAt',
      notes: 'id, docId, topicId, updatedAt',
      settings: 'id',
    });
  }
}

export const db = new ScholarForgeDB();

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'singleton',
  gatewayUrl: 'https://scholarforge-gateway.pandu-harry.workers.dev',
  authMode: 'byok',
  fastModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  reasoningModel: 'nvidia/nemotron-3-ultra-550b-a55b',
  visionModel: 'nvidia/nemotron-parse',
  embeddingModel: 'nvidia/nv-embedqa-e5-v5',
  searchProvider: 'public_multi',
  maxAiCallsPerDoc: 40,
  maxSearchCallsPerDoc: 30,
  maxResearchDepth: 3,
  concurrency: 2,
  theme: 'system',
  fontSize: 16,
  localOnlyMode: false,
};

export async function getSettings(): Promise<AppSettings> {
  const existing = await db.settings.get('singleton');
  return { ...DEFAULT_SETTINGS, ...(existing || {}) };
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const next = { ...(await getSettings()), ...patch, id: 'singleton' as const };
  await db.settings.put(next);
  return next;
}

export async function estimateStorageUsage(): Promise<{ usageBytes: number; quotaBytes: number }> {
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    const est = await navigator.storage.estimate();
    return { usageBytes: est.usage || 0, quotaBytes: est.quota || 0 };
  }
  return { usageBytes: 0, quotaBytes: 0 };
}

export async function exportDatabaseBackup(includePdfBinaries = false): Promise<string> {
  const docs = await db.documents.toArray();
  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    documents: docs.map((d) => ({
      ...d,
      pdfBlob: includePdfBinaries && d.pdfBlob ? Array.from(new Uint8Array(d.pdfBlob)) : undefined,
    })),
    topics: await db.topics.toArray(),
    dossiers: await db.dossiers.toArray(),
    claims: await db.claims.toArray(),
    jobs: await db.jobs.toArray(),
    graphNodes: await db.graphNodes.toArray(),
    graphEdges: await db.graphEdges.toArray(),
    flashcards: await db.flashcards.toArray(),
    quizzes: await db.quizzes.toArray(),
    mistakes: await db.mistakes.toArray(),
    chats: await db.chats.toArray(),
    notes: await db.notes.toArray(),
    settings: await getSettings(),
  };
  return JSON.stringify(payload, null, 2);
}

export async function restoreDatabaseBackup(jsonText: string): Promise<{ documentsRestored: number }> {
  const data = JSON.parse(jsonText);
  if (!data || typeof data !== 'object' || data.schemaVersion !== 1) {
    throw new Error('Invalid or unsupported ScholarForge backup schema.');
  }

  await db.transaction(
    'rw',
    [db.documents, db.topics, db.dossiers, db.claims, db.jobs, db.graphNodes, db.graphEdges, db.flashcards, db.quizzes, db.mistakes, db.chats, db.notes],
    async () => {
      if (Array.isArray(data.documents)) {
        const docs = data.documents.map((d: ScholarDocument & { pdfBlob?: number[] }) => ({
          ...d,
          pdfBlob: Array.isArray(d.pdfBlob) ? new Uint8Array(d.pdfBlob).buffer : undefined,
        }));
        await db.documents.bulkPut(docs);
      }
      if (Array.isArray(data.topics)) await db.topics.bulkPut(data.topics);
      if (Array.isArray(data.dossiers)) await db.dossiers.bulkPut(data.dossiers);
      if (Array.isArray(data.claims)) await db.claims.bulkPut(data.claims);
      if (Array.isArray(data.jobs)) await db.jobs.bulkPut(data.jobs);
      if (Array.isArray(data.graphNodes)) await db.graphNodes.bulkPut(data.graphNodes);
      if (Array.isArray(data.graphEdges)) await db.graphEdges.bulkPut(data.graphEdges);
      if (Array.isArray(data.flashcards)) await db.flashcards.bulkPut(data.flashcards);
      if (Array.isArray(data.quizzes)) await db.quizzes.bulkPut(data.quizzes);
      if (Array.isArray(data.mistakes)) await db.mistakes.bulkPut(data.mistakes);
      if (Array.isArray(data.chats)) await db.chats.bulkPut(data.chats);
      if (Array.isArray(data.notes)) await db.notes.bulkPut(data.notes);
    },
  );

  return { documentsRestored: Array.isArray(data.documents) ? data.documents.length : 0 };
}

export async function deleteDocumentCascade(docId: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.documents, db.topics, db.dossiers, db.claims, db.jobs, db.graphNodes, db.graphEdges, db.flashcards, db.quizzes, db.mistakes, db.chats, db.notes],
    async () => {
      await db.documents.delete(docId);
      await db.topics.where('docId').equals(docId).delete();
      await db.dossiers.where('docId').equals(docId).delete();
      await db.claims.where('docId').equals(docId).delete();
      await db.jobs.where('docId').equals(docId).delete();
      await db.graphNodes.where('docId').equals(docId).delete();
      await db.graphEdges.where('docId').equals(docId).delete();
      await db.flashcards.where('docId').equals(docId).delete();
      await db.quizzes.where('docId').equals(docId).delete();
      await db.mistakes.where('docId').equals(docId).delete();
      await db.chats.where('docId').equals(docId).delete();
      await db.notes.where('docId').equals(docId).delete();
    },
  );
}
