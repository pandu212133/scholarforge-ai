import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Home,
  Layers,
  MessageSquare,
  Network,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import { db, DEFAULT_SETTINGS, deleteDocumentCascade, estimateStorageUsage, getSettings, saveSettings } from './storage/db';
import { ingestPdfFile } from './engines/pdfEngine';
import { buildBaselineTopicTree, discoverTopicsWithAi } from './engines/topicEngine';
import { enqueueTopicsForResearch, estimateResearchCalls, processResearchQueue } from './research/orchestrator';
import { searchDocumentsBm25 } from './engines/ragEngine';
import { generateFlashcardsAndQuizzes, scheduleFsrsCard } from './engines/learningEngine';
import {
  buildAnkiFlashcardsCsv,
  buildBibliographyExport,
  buildClaimsCsv,
  buildResearchMarkdown,
  generateDocxReportBytes,
  generatePdfReportBytes,
  triggerFileDownload,
} from './engines/exportEngine';
import { callNvidiaChat } from './services/gatewayClient';
import { renderSafeMarkdownHtml, wrapUntrustedDocumentData } from './security/vault';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { AcademyView } from './components/AcademyView';
import { SettingsView } from './components/SettingsView';
import { TopperPipelineView } from './components/TopperPipelineView';
import type {
  AppSettings,
  ChatMessage,
  ClaimRecord,
  Flashcard,
  GraphEdge,
  GraphNode,
  MistakeEntry,
  QuizQuestion,
  ResearchJob,
  ResearchLevel,
  ScholarDocument,
  TopicNode,
  TopicResearchDossier,
} from './types/domain';

type NavTab =
  | 'home'
  | 'pipeline'
  | 'library'
  | 'reader'
  | 'research'
  | 'graph'
  | 'chat'
  | 'academy'
  | 'flashcards'
  | 'reports'
  | 'settings';

export function App() {
  const [tab, setTab] = useState<NavTab>('home');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [creds, setCreds] = useState({ nvidiaKey: '', searchKey: '', gatewayToken: '' });
  const [docs, setDocs] = useState<ScholarDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string>('');
  const [topics, setTopics] = useState<TopicNode[]>([]);
  const [dossiers, setDossiers] = useState<TopicResearchDossier[]>([]);
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [jobs, setJobs] = useState<ResearchJob[]>([]);
  const [graphNodes, setGraphNodes] = useState<GraphNode[]>([]);
  const [graphEdges, setGraphEdges] = useState<GraphEdge[]>([]);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [mistakes, setMistakes] = useState<MistakeEntry[]>([]);
  const [activePage, setActivePage] = useState(1);
  const [selectedTopicId, setSelectedTopicId] = useState('');
  const [researchLevel, setResearchLevel] = useState<ResearchLevel>(3);
  const [ocrEnabled, setOcrEnabled] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatScope, setChatScope] = useState<'single' | 'multi'>('single');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [storageInfo, setStorageInfo] = useState({ usageBytes: 0, quotaBytes: 0 });
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const pauseRef = useRef(false);
  const cancelRef = useRef(false);

  const activeDoc = docs.find((d) => d.id === activeDocId) || docs[0] || null;
  const activeDossier = dossiers.find((d) => d.topicId === selectedTopicId) || dossiers[0] || null;

  const reloadAll = useCallback(async () => {
    const [s, allDocs, est] = await Promise.all([getSettings(), db.documents.toArray(), estimateStorageUsage()]);
    setSettings(s);
    setDocs(allDocs);
    setStorageInfo(est);
    const targetId = activeDocId && allDocs.some((d) => d.id === activeDocId) ? activeDocId : allDocs[0]?.id || '';
    setActiveDocId(targetId);
    if (targetId) {
      const [ts, ds, cs, js, gns, ges, fcs, qs, ms] = await Promise.all([
        db.topics.where('docId').equals(targetId).toArray(),
        db.dossiers.where('docId').equals(targetId).toArray(),
        db.claims.where('docId').equals(targetId).toArray(),
        db.jobs.where('docId').equals(targetId).toArray(),
        db.graphNodes.where('docId').equals(targetId).toArray(),
        db.graphEdges.where('docId').equals(targetId).toArray(),
        db.flashcards.where('docId').equals(targetId).toArray(),
        db.quizzes.where('docId').equals(targetId).toArray(),
        db.mistakes.where('docId').equals(targetId).toArray(),
      ]);
      setTopics(ts);
      setDossiers(ds);
      setClaims(cs);
      setJobs(js);
      setGraphNodes(gns);
      setGraphEdges(ges);
      setFlashcards(fcs);
      setQuestions(qs);
      setMistakes(ms);
    }
  }, [activeDocId]);

  useEffect(() => {
    reloadAll();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [reloadAll]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark' || (settings.theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.setProperty('--reader-font-size', `${settings.fontSize || 16}px`);
  }, [settings.theme, settings.fontSize]);

  const handleImportPdf = async (file: File) => {
    setBusy(true);
    setStatusMsg(`Importing ${file.name}…`);
    try {
      const doc = await ingestPdfFile(file, {
        enableOcrFallback: ocrEnabled,
        onProgress: (_, __, msg) => setStatusMsg(msg),
      });
      const duplicate = await db.documents.where('sha256').equals(doc.sha256).first();
      if (duplicate) {
        setActiveDocId(duplicate.id);
        setStatusMsg(`Document already in library (${duplicate.title}). Switched to existing copy.`);
        await reloadAll();
        return;
      }
      await db.documents.put(doc);
      const baseTopics = buildBaselineTopicTree(doc);
      await db.topics.bulkPut(baseTopics);
      setActiveDocId(doc.id);
      setActivePage(1);
      await reloadAll();
      setStatusMsg(
        `Imported "${doc.title}": ${doc.totalPages} pages (${doc.extractedPages} extracted, ${doc.ocrPages} OCR, ${doc.failedPages} failed).`,
      );
      setTab('reader');
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : 'PDF import failed.');
    } finally {
      setBusy(false);
    }
  };

  const ensureAiConsent = async (doc: ScholarDocument): Promise<boolean> => {
    if (doc.aiConsentGranted) return true;
    const ok = window.confirm(
      `Send extracted excerpts from "${doc.title}" to your NVIDIA NIM gateway? Note: cloud inference is processed by NVIDIA.`,
    );
    if (!ok) return false;
    await db.documents.update(doc.id, { aiConsentGranted: true });
    await reloadAll();
    return true;
  };

  const handleDiscoverTopics = async (secondPass = false) => {
    if (!activeDoc) return;
    if (!(await ensureAiConsent(activeDoc))) return;
    setBusy(true);
    setStatusMsg(secondPass ? 'Running Pass 2 audit for missed topics…' : 'Discovering hierarchical topics via NVIDIA…');
    try {
      const discovered = await discoverTopicsWithAi(activeDoc, topics, settings, creds, secondPass);
      if (discovered.length) await db.topics.bulkPut(discovered);
      await reloadAll();
      setStatusMsg(`${secondPass ? 'Pass 2' : 'Pass 1'} discovered ${discovered.length} new topic(s).`);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : 'Topic discovery failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartResearch = async (targetTopics: TopicNode[]) => {
    if (!activeDoc || !targetTopics.length) return;
    if (!(await ensureAiConsent(activeDoc))) return;
    pauseRef.current = false;
    cancelRef.current = false;
    setBusy(true);
    setStatusMsg(`Queueing ${targetTopics.length} topic(s) at Level ${researchLevel}…`);
    try {
      await enqueueTopicsForResearch(activeDoc, targetTopics, researchLevel);
      const res = await processResearchQueue(activeDoc, settings, creds, {
        shouldPause: () => pauseRef.current,
        shouldCancel: () => cancelRef.current,
        onProgress: (j) => setStatusMsg(`${j.currentAgent}: ${j.topicTitle} (${j.state})`),
      });
      await reloadAll();
      setStatusMsg(
        res.budgetReached
          ? `Paused cleanly: document budget reached (${res.completed} completed).`
          : res.paused
            ? `Queue paused (${res.completed} completed).`
            : `Completed ${res.completed} topic dossier(s).`,
      );
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : 'Research orchestration error.');
    } finally {
      setBusy(false);
    }
  };

  const handleChatSend = async (customPrompt?: string) => {
    const q = (customPrompt || chatInput).trim();
    if (!q || !activeDoc) return;
    if (!(await ensureAiConsent(activeDoc))) return;
    const scopeDocs = chatScope === 'multi' ? docs : [activeDoc];
    const hits = searchDocumentsBm25(scopeDocs, q, { topK: 5 });
    const userMsg: ChatMessage = { id: `m-${Date.now()}`, role: 'user', content: q, createdAt: new Date().toISOString() };
    setChatMessages((p) => [...p, userMsg]);
    if (!customPrompt) setChatInput('');
    setBusy(true);
    try {
      const res = await callNvidiaChat(settings, creds, {
        model: settings.fastModel,
        messages: [
          {
            role: 'system',
            content:
              `Answer strictly using the retrieved PDF passages below, citing [Page N] for every factual claim. Distinguish PDF facts from general context clearly.`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              question: q,
              passages: hits.map((h) => ({
                doc: h.docTitle,
                page: h.pageNumber,
                excerpt: wrapUntrustedDocumentData(`p${h.pageNumber}`, h.text, 1000),
              })),
            }),
          },
        ],
      });
      const assistantMsg: ChatMessage = {
        id: `m-${Date.now() + 1}`,
        role: 'assistant',
        content: res.content,
        citations: hits.map((h) => ({ pageNumber: h.pageNumber, excerpt: h.text.slice(0, 140) })),
        createdAt: new Date().toISOString(),
      };
      setChatMessages((p) => [...p, assistantMsg]);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : 'Chat request failed.');
    } finally {
      setBusy(false);
    }
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
    { id: 'pipeline', label: '3-Step Topper', icon: <Sparkles className="w-4 h-4" /> },
    { id: 'library', label: 'Library', icon: <FolderOpen className="w-4 h-4" /> },
    { id: 'reader', label: 'Reader', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'research', label: 'Research', icon: <Search className="w-4 h-4" /> },
    { id: 'graph', label: 'Graph', icon: <Network className="w-4 h-4" /> },
    { id: 'chat', label: 'AI Chat', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'academy', label: 'Academy', icon: <Brain className="w-4 h-4" /> },
    { id: 'flashcards', label: 'Cards', icon: <Layers className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports', icon: <Download className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <SettingsIcon className="w-4 h-4" /> },
  ];

  const pageObj = activeDoc?.pages.find((p) => p.pageNumber === activePage) || activeDoc?.pages[0];
  const aiUsed = jobs.reduce((s, j) => s + j.aiCallsUsed, 0);
  const searchUsed = jobs.reduce((s, j) => s + j.searchCallsUsed, 0);
  const budgetEst = estimateResearchCalls(topics.filter((t) => t.kind !== 'document').length, researchLevel);

  return (
    <div className="min-h-screen flex flex-col pb-20 md:pb-6">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur px-4 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <img src="icon.svg" alt="" className="w-7 h-7 rounded-lg" />
          <div>
            <div className="text-sm font-extrabold tracking-tight">SCHOLARFORGE AI</div>
            <div className="text-[11px] text-slate-500">Local-First PDF Research &amp; Mastery</div>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {!isOnline && (
            <span className="px-2 py-1 rounded-full bg-amber-100 text-amber-800 font-semibold">Offline</span>
          )}
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`px-2.5 py-1 rounded-full font-semibold ${
              creds.nvidiaKey || settings.authMode === 'owner_gateway'
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
            }`}
          >
            {settings.localOnlyMode ? 'Local-Only' : creds.nvidiaKey ? 'NVIDIA Ready' : 'Setup Vault'}
          </button>
          <select
            aria-label="Theme"
            value={settings.theme}
            onChange={(e) => saveSettings({ theme: e.target.value as AppSettings['theme'] }).then(setSettings)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1 text-xs"
          >
            <option value="system">System</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </div>
      </header>

      <nav className="hidden md:flex gap-1.5 px-4 py-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto bg-slate-50 dark:bg-slate-900/60">
        {navItems.map((n) => (
          <button
            key={n.id}
            type="button"
            onClick={() => setTab(n.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              tab === n.id
                ? 'bg-sky-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            {n.icon}
            {n.label}
          </button>
        ))}
      </nav>

      {statusMsg && (
        <div className="bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-900 px-4 py-1.5 text-xs font-medium text-sky-900 dark:text-sky-200">
          {statusMsg}
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto p-4">
        {tab === 'home' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-xl font-bold">Research Intelligence Dashboard</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Active Document: {activeDoc ? `${activeDoc.title} (${activeDoc.totalPages} pages)` : 'None imported yet'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setTab('pipeline')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-semibold"
                >
                  <Sparkles className="w-4 h-4" />
                  3-Page Topper Pipeline
                </button>
                <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-700 text-white text-sm font-semibold cursor-pointer">
                  <Upload className="w-4 h-4" />
                  Import PDF
                  <input
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && handleImportPdf(e.target.files[0])}
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                ['PDFs in Vault', String(docs.length)],
                ['Topics Discovered', String(topics.length)],
                ['Verified Claims', `${claims.filter((c) => c.verificationStatus === 'supported').length}/${claims.length}`],
                ['Budget Used', `${aiUsed}/${settings.maxAiCallsPerDoc} AI · ${searchUsed}/${settings.maxSearchCallsPerDoc} Search`],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500 font-semibold">{k}</div>
                  <div className="text-lg font-bold mt-1">{v}</div>
                </div>
              ))}
            </div>

            {activeDoc && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <h2 className="text-sm font-bold mb-2">PDF Extraction Quality Report (Zero Silent Omissions)</h2>
                <div className="flex flex-wrap gap-3 text-xs">
                  <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-semibold">
                    Extracted: {activeDoc.extractedPages}
                  </span>
                  <span className="px-2.5 py-1 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 font-semibold">
                    OCR Recovered: {activeDoc.ocrPages}
                  </span>
                  <span className="px-2.5 py-1 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-semibold">
                    Partial: {activeDoc.partialPages}
                  </span>
                  <span className="px-2.5 py-1 rounded bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 font-semibold">
                    Failed: {activeDoc.failedPages}
                  </span>
                  <span className="text-slate-500">
                    Storage: {(storageInfo.usageBytes / (1024 * 1024)).toFixed(1)} MB used
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'pipeline' && (
          <TopperPipelineView
            doc={activeDoc}
            settings={settings}
            creds={creds}
            onUploadPdf={handleImportPdf}
            onEnsureConsent={ensureAiConsent}
          />
        )}

        {tab === 'library' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold">PDF Library &amp; Ingestion</h2>
                <label className="inline-flex items-center gap-2 text-xs text-slate-500 mt-1">
                  <input type="checkbox" checked={ocrEnabled} onChange={(e) => setOcrEnabled(e.target.checked)} />
                  Enable local Tesseract OCR fallback for scanned pages
                </label>
              </div>
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 text-white text-xs font-semibold cursor-pointer">
                <Upload className="w-4 h-4" />
                {busy ? 'Processing…' : 'Upload PDF'}
                <input
                  type="file"
                  accept="application/pdf"
                  disabled={busy}
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleImportPdf(e.target.files[0])}
                />
              </label>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {docs.map((d) => (
                <div
                  key={d.id}
                  className={`rounded-xl border p-4 bg-white dark:bg-slate-900 ${
                    d.id === activeDoc?.id ? 'border-sky-600' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-sm">{d.title}</h3>
                      <p className="text-xs text-slate-500">
                        {d.totalPages} pages · {d.language} · {(d.fileSize / 1024).toFixed(0)} KB
                      </p>
                    </div>
                    <FileText className="w-5 h-5 text-sky-600 shrink-0" />
                  </div>
                  <div className="flex gap-2 mt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveDocId(d.id);
                        setTab('reader');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-sky-700 text-white text-xs font-semibold"
                    >
                      Open Workspace
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteDocumentCascade(d.id);
                        await reloadAll();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-600 text-xs font-semibold"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'reader' && activeDoc && (
          <div className="grid gap-4 lg:grid-cols-12">
            <aside className="lg:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 max-h-[75vh] overflow-y-auto space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase text-slate-500">Chapter &amp; Topic Tree</h2>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleDiscoverTopics(false)}
                  className="text-[11px] font-semibold text-sky-700 dark:text-sky-400"
                >
                  + AI Discover
                </button>
              </div>
              {topics.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setSelectedTopicId(t.id);
                    if (t.pageRefs[0]) setActivePage(t.pageRefs[0]);
                  }}
                  className={`w-full text-left p-2 rounded-lg text-xs border ${
                    t.id === selectedTopicId
                      ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40'
                      : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="font-semibold line-clamp-2">{t.title}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    pp. {t.pageRefs.join(', ')} · {t.researchStatus}
                  </div>
                </button>
              ))}
            </aside>

            <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">
                  Page {pageObj?.pageNumber || 1} of {activeDoc.totalPages} ({pageObj?.status})
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={activePage <= 1}
                    onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={activePage >= activeDoc.totalPages}
                    onClick={() => setActivePage((p) => Math.min(activeDoc.totalPages, p + 1))}
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
              {pageObj?.warning && (
                <div className="p-2 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 text-xs">
                  {pageObj.warning}
                </div>
              )}
              <div className="prose-sf text-sm whitespace-pre-wrap max-h-[65vh] overflow-y-auto pr-1">
                {pageObj?.text || 'No extractable text on this page.'}
              </div>
            </section>

            <aside className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 max-h-[75vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase text-slate-500">Research Intelligence</h2>
                {selectedTopicId && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const t = topics.find((x) => x.id === selectedTopicId);
                      if (t) handleStartResearch([t]);
                    }}
                    className="px-2.5 py-1 rounded bg-sky-700 text-white text-[11px] font-semibold"
                  >
                    Research Topic
                  </button>
                )}
              </div>
              {activeDossier ? (
                <div className="space-y-2 text-xs">
                  <h3 className="font-bold text-sm">{activeDossier.topicTitle}</h3>
                  <p className="p-2 rounded bg-slate-100 dark:bg-slate-800">{activeDossier.coreDefinition}</p>
                  {activeDossier.beginnerExplanation && <p><strong>Foundation:</strong> {activeDossier.beginnerExplanation}</p>}
                  {activeDossier.indiaRelevance && <p><strong>India Relevance:</strong> {activeDossier.indiaRelevance}</p>}
                  {activeDossier.examinationRelevance && <p><strong>Exam Focus:</strong> {activeDossier.examinationRelevance}</p>}
                  {activeDossier.verifiedReferences.length > 0 && (
                    <div>
                      <strong>Verified Sources:</strong>
                      <ul className="list-disc pl-4 mt-1 space-y-1">
                        {activeDossier.verifiedReferences.map((r) => (
                          <li key={r.url}>
                            <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-sky-600 underline">
                              {r.title}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">Select a topic and click "Research Topic" to view multi-source verified intelligence.</p>
              )}
            </aside>
          </div>
        )}

        {tab === 'research' && activeDoc && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold">Multi-Agent Deep Research Orchestrator (L1–L5)</h2>
                  <p className="text-xs text-slate-500">
                    Estimated budget for {topics.filter((t) => t.kind !== 'document').length} topics at Level {researchLevel}:{' '}
                    ~{budgetEst.aiCalls} AI calls, ~{budgetEst.searchCalls} search calls.
                  </p>
                </div>
                <select
                  value={researchLevel}
                  onChange={(e) => setResearchLevel(Number(e.target.value) as ResearchLevel)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-semibold"
                >
                  <option value={1}>Level 1 · Instant Summary</option>
                  <option value={2}>Level 2 · Concept Understanding</option>
                  <option value={3}>Level 3 · Online Enrichment</option>
                  <option value={4}>Level 4 · Deep Research</option>
                  <option value={5}>Level 5 · Exhaustive Mastery</option>
                </select>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleDiscoverTopics(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Pass 1 Discover
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleDiscoverTopics(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Pass 2 Missed Topics
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleStartResearch(topics.filter((t) => t.kind !== 'document' && t.researchStatus === 'awaiting_research').slice(0, 5))}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-700 text-white text-xs font-semibold"
                >
                  <Play className="w-3.5 h-3.5" /> Research Next 5 Topics
                </button>
                <button
                  type="button"
                  onClick={() => {
                    pauseRef.current = true;
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-amber-400 text-amber-700 text-xs font-semibold"
                >
                  <Pause className="w-3.5 h-3.5" /> Pause
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-rose-400 text-rose-600 text-xs font-semibold"
                >
                  <Square className="w-3.5 h-3.5" /> Cancel
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <h3 className="text-sm font-bold mb-2">Claim-Level Fact Verification Database ({claims.length})</h3>
              {claims.length === 0 ? (
                <p className="text-xs text-slate-500">No verified claims yet. Run Level 3–5 research on topics.</p>
              ) : (
                <div className="space-y-2">
                  {claims.map((c) => (
                    <div key={c.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">Page {c.pageNumber} · {c.category}</span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 font-semibold">
                          {c.verificationStatus === 'supported' ? <CheckCircle2 className="w-3 h-3 text-emerald-600" /> : <ShieldAlert className="w-3 h-3 text-amber-600" />}
                          {c.verificationStatus}
                        </span>
                      </div>
                      <p>{c.claimText}</p>
                      {c.externalUrl && (
                        <a href={c.externalUrl} target="_blank" rel="noopener noreferrer" className="text-sky-600 underline block">
                          Source: {c.sourceTitle || c.externalUrl}
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'graph' && (
          <KnowledgeGraphView
            docTitle={activeDoc?.title || 'Document'}
            nodes={graphNodes}
            edges={graphEdges}
            topics={topics}
            onSelectTopic={(tid) => {
              setSelectedTopicId(tid);
              setTab('reader');
            }}
          />
        )}

        {tab === 'chat' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 max-w-4xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">Document RAG &amp; Source-Grounded Chat (BM25)</h2>
              <select
                value={chatScope}
                onChange={(e) => setChatScope(e.target.value as 'single' | 'multi')}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs"
              >
                <option value="single">Current Document Only</option>
                <option value="multi">All Library Documents ({docs.length})</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['Explain this like a beginner', 'Is this information still correct?', 'What are the UPSC exam implications?'].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleChatSend(q)}
                  className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-medium hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  {q}
                </button>
              ))}
            </div>
            <div className="space-y-3 max-h-[55vh] overflow-y-auto">
              {chatMessages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-xl text-sm ${
                    m.role === 'user' ? 'bg-sky-50 dark:bg-sky-950/40 ml-8' : 'bg-slate-100 dark:bg-slate-800 mr-8'
                  }`}
                >
                  <div className="prose-sf" dangerouslySetInnerHTML={{ __html: renderSafeMarkdownHtml(m.content) }} />
                  {m.citations && m.citations.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {m.citations.map((c, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setActivePage(c.pageNumber);
                            setTab('reader');
                          }}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-sky-700 dark:text-sky-400"
                        >
                          [Page {c.pageNumber}]
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleChatSend();
              }}
              className="flex gap-2"
            >
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask anything grounded in your PDFs…"
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold">
                Ask
              </button>
            </form>
          </div>
        )}

        {(tab === 'academy' || tab === 'flashcards') && (
          <AcademyView
            mode={tab}
            questions={questions}
            flashcards={flashcards}
            mistakes={mistakes}
            busy={busy}
            onGenerateStudySet={async () => {
              if (!activeDoc) return;
              const target = topics.find((t) => t.id === selectedTopicId) || topics[1] || topics[0];
              if (!target) return;
              if (!(await ensureAiConsent(activeDoc))) return;
              setBusy(true);
              try {
                const gen = await generateFlashcardsAndQuizzes(activeDoc, target, settings, creds);
                if (gen.flashcards.length) await db.flashcards.bulkPut(gen.flashcards);
                if (gen.questions.length) await db.quizzes.bulkPut(gen.questions);
                await reloadAll();
                setStatusMsg(`Generated ${gen.flashcards.length} flashcards and ${gen.questions.length} questions.`);
              } catch (e) {
                setStatusMsg(e instanceof Error ? e.message : 'Generation failed.');
              } finally {
                setBusy(false);
              }
            }}
            onAnswerQuestion={async (q, chosen) => {
              if (q.answerIndex !== undefined && chosen !== q.answerIndex) {
                await db.mistakes.put({
                  id: `mis-${Date.now()}`,
                  docId: q.docId,
                  topicId: q.topicId,
                  question: q.question,
                  mistakeCategory: 'knowledge_gap',
                  notes: q.explanation,
                  createdAt: new Date().toISOString(),
                });
                await reloadAll();
              }
            }}
            onRateFlashcard={async (card, rating) => {
              const updated = scheduleFsrsCard(card, rating);
              await db.flashcards.put(updated);
              await reloadAll();
            }}
          />
        )}

        {tab === 'reports' && activeDoc && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 max-w-3xl">
            <h2 className="text-lg font-bold">Export Complete Research Dossiers &amp; Study Sets</h2>
            <p className="text-xs text-slate-500">
              Every export records methodology, page citations, verified external links, and known limitations.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
              {[
                [
                  'PDF Report',
                  () => {
                    const bytes = generatePdfReportBytes({ document: activeDoc, topics, dossiers, claims, flashcards, reportTitle: `${activeDoc.title} — Research Dossier` });
                    triggerFileDownload(bytes, `${activeDoc.title}.pdf`, 'application/pdf');
                  },
                ],
                [
                  'DOCX Report',
                  async () => {
                    const bytes = await generateDocxReportBytes({ document: activeDoc, topics, dossiers, claims, flashcards, reportTitle: `${activeDoc.title} — Research Dossier` });
                    triggerFileDownload(bytes, `${activeDoc.title}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
                  },
                ],
                [
                  'Markdown (.md)',
                  () => {
                    const md = buildResearchMarkdown({ document: activeDoc, topics, dossiers, claims, flashcards, reportTitle: `${activeDoc.title} — Research Dossier` });
                    triggerFileDownload(md, `${activeDoc.title}.md`, 'text/markdown');
                  },
                ],
                [
                  'HTML Report',
                  () => {
                    const md = buildResearchMarkdown({ document: activeDoc, topics, dossiers, claims, flashcards, reportTitle: `${activeDoc.title} — Research Dossier` });
                    const html = `<!doctype html><html><meta charset="utf-8"><title>${activeDoc.title}</title><body>${renderSafeMarkdownHtml(md)}</body></html>`;
                    triggerFileDownload(html, `${activeDoc.title}.html`, 'text/html');
                  },
                ],
                [
                  'JSON Bundle',
                  () => {
                    const j = JSON.stringify({ document: activeDoc.title, topics, dossiers, claims }, null, 2);
                    triggerFileDownload(j, `${activeDoc.title}.json`, 'application/json');
                  },
                ],
                [
                  'Claims CSV',
                  () => triggerFileDownload(buildClaimsCsv(claims), `${activeDoc.title}-claims.csv`, 'text/csv'),
                ],
                [
                  'Anki Flashcards CSV',
                  () => triggerFileDownload(buildAnkiFlashcardsCsv(flashcards), `${activeDoc.title}-anki.csv`, 'text/csv'),
                ],
                [
                  'Bibliography (.txt)',
                  () => triggerFileDownload(buildBibliographyExport(dossiers), `${activeDoc.title}-bibliography.txt`, 'text/plain'),
                ],
                ['Printable Notes', () => window.print()],
              ].map(([label, fn]) => (
                <button
                  key={label as string}
                  type="button"
                  onClick={fn as () => void}
                  className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {label as string}
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={(patch) => saveSettings(patch).then(setSettings)}
            activeCreds={creds}
            onSetCreds={setCreds}
            onDataRestored={reloadAll}
          />
        )}
      </main>

      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 flex overflow-x-auto border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur pb-[env(safe-area-inset-bottom,0px)]">
        {navItems.map((n) => (
          <button
            key={n.id}
            type="button"
            onClick={() => setTab(n.id)}
            className={`min-w-[68px] flex-1 py-2 px-1 flex flex-col items-center gap-0.5 text-[10px] font-semibold shrink-0 ${
              tab === n.id ? 'text-sky-600' : 'text-slate-500'
            }`}
          >
            {n.icon}
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
export default App;
