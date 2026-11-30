import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Download, Globe, Layers, Sparkles, Upload } from 'lucide-react';
import {
  aiBuildTopperNotesForKeyword,
  aiClusterHeadlines,
  aiSummarizeCluster,
  extractPdfHeadlines,
  type ClusterSummaryResult,
  type ExtractedHeadline,
  type HeadlineCluster,
  type TopperNotesResult,
} from '../engines/topperPipeline';
import { renderSafeMarkdownHtml } from '../security/vault';
import { triggerFileDownload } from '../engines/exportEngine';
import { jsPDF } from 'jspdf';
import type { AppSettings, ScholarDocument } from '../types/domain';

interface Props {
  doc: ScholarDocument | null;
  settings: AppSettings;
  creds: { nvidiaKey: string; searchKey: string; gatewayToken: string };
  onUploadPdf: (file: File) => Promise<void>;
  onEnsureConsent: (doc: ScholarDocument) => Promise<boolean>;
}

interface SavedPipelineState {
  headlines: ExtractedHeadline[];
  clusters: HeadlineCluster[];
  selectedClusterId: string;
  summaries: Record<string, ClusterSummaryResult>;
  selectedKeywords: string[];
  notes: TopperNotesResult | null;
}

export const TopperPipelineView: React.FC<Props> = ({
  doc,
  settings,
  creds,
  onUploadPdf,
  onEnsureConsent,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [headlines, setHeadlines] = useState<ExtractedHeadline[]>([]);
  const [clusters, setClusters] = useState<HeadlineCluster[]>([]);
  const [selectedClusterId, setSelectedClusterId] = useState('');
  const [summaries, setSummaries] = useState<Record<string, ClusterSummaryResult>>({});
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [customKeyword, setCustomKeyword] = useState('');
  const [notes, setNotes] = useState<TopperNotesResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  // Load persisted pipeline state per document
  useEffect(() => {
    if (!doc) return;
    try {
      const raw = localStorage.getItem(`sf_topper_pipe_${doc.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedPipelineState;
        setHeadlines(parsed.headlines || []);
        setClusters(parsed.clusters || []);
        setSelectedClusterId(parsed.selectedClusterId || parsed.clusters?.[0]?.id || '');
        setSummaries(parsed.summaries || {});
        setSelectedKeywords(parsed.selectedKeywords || []);
        setNotes(parsed.notes || null);
        return;
      }
    } catch {
      // Fresh state
    }
    const extracted = extractPdfHeadlines(doc);
    setHeadlines(extracted);
    setClusters([]);
    setSelectedClusterId('');
    setSummaries({});
    setSelectedKeywords([]);
    setNotes(null);
  }, [doc]);

  useEffect(() => {
    if (!doc) return;
    const state: SavedPipelineState = {
      headlines,
      clusters,
      selectedClusterId,
      summaries,
      selectedKeywords,
      notes,
    };
    try {
      localStorage.setItem(`sf_topper_pipe_${doc.id}`, JSON.stringify(state));
    } catch {
      // Ignore quota
    }
  }, [doc, headlines, clusters, selectedClusterId, summaries, selectedKeywords, notes]);

  const activeCluster = clusters.find((c) => c.id === selectedClusterId) || clusters[0] || null;
  const activeSummary = activeCluster ? summaries[activeCluster.id] || null : null;

  const handleAiCluster = async () => {
    if (!doc) return;
    if (!(await onEnsureConsent(doc))) return;
    const list = headlines.length ? headlines : extractPdfHeadlines(doc);
    setHeadlines(list);
    if (!list.length) {
      setStatus('No extractable headlines found in this PDF. Try enabling OCR fallback on import.');
      return;
    }
    setBusy(true);
    setStatus(`Analyzing ${list.length} headlines across "${doc.title}" & clustering same topics with NVIDIA AI…`);
    try {
      const clustered = await aiClusterHeadlines(list, settings, creds);
      setClusters(clustered);
      setSelectedClusterId(clustered[0]?.id || '');
      setStatus(`Clustered ${list.length} headlines into ${clustered.length} unified topic clusters. Ready for Page 2.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Headline clustering failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSummarizeCluster = async (clusterToSum?: HeadlineCluster) => {
    const target = clusterToSum || activeCluster;
    if (!doc || !target) return;
    if (!(await onEnsureConsent(doc))) return;
    setBusy(true);
    setStatus(`Summarizing "${target.clusterTitle}" across ${target.headlines.length} headline(s) & extracting keywords…`);
    try {
      const sum = await aiSummarizeCluster(target, doc, settings, creds);
      setSummaries((p) => ({ ...p, [target.id]: sum }));
      setSelectedKeywords(sum.keywords.slice(0, 2));
      setStatus(`Cluster summarised! Select keywords on Page 3 for live internet research & IAS Topper notes.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Cluster summary failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleBuildTopperNotes = async () => {
    if (!doc || !activeCluster || !activeSummary) return;
    const kw = selectedKeywords.length ? selectedKeywords : activeSummary.keywords.slice(0, 2);
    if (!kw.length) {
      setStatus('Select or enter at least one keyword first.');
      return;
    }
    if (!(await onEnsureConsent(doc))) return;
    setBusy(true);
    try {
      const res = await aiBuildTopperNotesForKeyword(activeCluster, activeSummary, kw, doc, settings, creds, setStatus);
      setNotes(res);
      setStatus(`IAS Topper Notes generated from ${res.sources.length} live internet sources + PDF context.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Topper notes generation failed.');
    } finally {
      setBusy(false);
    }
  };

  const exportTopperPdf = () => {
    if (!notes) return;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    let y = 16;
    for (const line of notes.notesMarkdown.split('\n')) {
      const clean = line.replace(/₹/g, 'Rs. ').replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
      if (!clean) {
        y += 2;
        continue;
      }
      const isHead = /^#{1,3}\s/.test(line);
      pdf.setFont('helvetica', isHead ? 'bold' : 'normal');
      pdf.setFontSize(isHead ? 11 : 9.4);
      for (const wl of pdf.splitTextToSize(clean, 180)) {
        if (y > 280) {
          pdf.addPage();
          y = 16;
        }
        pdf.text(wl, 15, y);
        y += isHead ? 5 : 4.2;
      }
    }
    const bytes = new Uint8Array(pdf.output('arraybuffer'));
    triggerFileDownload(bytes, `IAS-Topper-Notes-${notes.keywordsUsed.join('-')}.pdf`, 'application/pdf');
  };

  return (
    <div className="space-y-4">
      {/* 3-Page Guided Stepper */}
      <div className="grid grid-cols-3 gap-2">
        {[
          [1, 'Page 1 · AI Cluster Headlines'],
          [2, 'Page 2 · Cluster Summary'],
          [3, 'Page 3 · Keyword Search & Topper Notes'],
        ].map(([num, lbl]) => (
          <button
            key={num}
            type="button"
            onClick={() => setStep(num as 1 | 2 | 3)}
            className={`p-2.5 rounded-xl border text-xs font-bold text-left transition ${
              step === num
                ? 'border-sky-600 bg-sky-700 text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {status && (
        <div className="rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 px-3 py-2 text-xs font-semibold text-sky-900 dark:text-sky-200">
          {status}
        </div>
      )}

      {/* PAGE 1: UPLOAD PDF -> EXTRACT HEADLINES -> AI TOPIC CLUSTERING */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">Page 1 · Headline Extraction &amp; AI Cross-Topic Clustering</h2>
              <p className="text-xs text-slate-500">
                {doc
                  ? `Active PDF: ${doc.title} (${headlines.length} headlines extracted across ${doc.totalPages} pages)`
                  : 'Upload your PDF to extract headlines and cluster same topics together.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Upload PDF
                <input
                  type="file"
                  accept="application/pdf"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && onUploadPdf(e.target.files[0])}
                />
              </label>
              {doc && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAiCluster}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {busy ? 'Clustering…' : '✦ AI Cluster Same Topics'}
                </button>
              )}
              {clusters.length > 0 && (
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold"
                >
                  Next: Page 2 <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {clusters.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2">
              {clusters.map((c, idx) => (
                <div key={c.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300 font-bold">
                      {c.subjectTag}
                    </span>
                    <span className="text-slate-500 font-semibold">{c.headlines.length} headline(s)</span>
                  </div>
                  <h3 className="text-sm font-bold">{idx + 1}. {c.clusterTitle}</h3>
                  <p className="text-[11px] text-slate-500">{c.rationale}</p>
                  <ul className="text-xs space-y-1 list-disc pl-4 text-slate-700 dark:text-slate-300">
                    {c.headlines.map((h) => (
                      <li key={h.id}>
                        <span className="text-slate-400">[p.{h.pageNumber}]</span> {h.title}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            headlines.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <h3 className="text-xs font-bold uppercase text-slate-500 mb-2">Extracted Headlines ({headlines.length}) — Click "✦ AI Cluster Same Topics"</h3>
                <ul className="text-xs space-y-1 list-disc pl-5 max-h-80 overflow-y-auto">
                  {headlines.map((h) => (
                    <li key={h.id}><strong>[p.{h.pageNumber}]</strong> {h.title}</li>
                  ))}
                </ul>
              </div>
            )
          )}
        </div>
      )}

      {/* PAGE 2: DROPDOWN OF PAGE 1 CLUSTERS -> AI SUMMARISE + EXTRACT KEYWORDS */}
      {step === 2 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <h2 className="text-base font-bold">Page 2 · Select Topic Cluster &amp; Generate AI Summary</h2>
            {!clusters.length ? (
              <p className="text-xs text-slate-500">Run AI Headline Clustering on Page 1 first.</p>
            ) : (
              <>
                <label className="block text-xs font-semibold">
                  Choose Topic Cluster from Page 1 ({clusters.length} clusters)
                  <select
                    value={activeCluster?.id || ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedClusterId(nextId);
                      const chosen = clusters.find((x) => x.id === nextId);
                      if (chosen && !summaries[nextId] && !busy) {
                        handleSummarizeCluster(chosen);
                      } else if (summaries[nextId]) {
                        setSelectedKeywords(summaries[nextId].keywords.slice(0, 2));
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {clusters.map((c, idx) => (
                      <option key={c.id} value={c.id}>
                        {idx + 1}. {c.clusterTitle} ({c.headlines.length} headlines · {c.subjectTag})
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || !activeCluster}
                    onClick={() => handleSummarizeCluster()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {busy ? 'Summarizing…' : '✦ Summarise Selected Cluster'}
                  </button>
                  {activeSummary && (
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold"
                    >
                      Proceed to Page 3: Keywords &amp; Topper Notes <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {activeSummary && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold">{activeSummary.clusterTitle}</h3>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300 font-semibold">
                  {activeSummary.subjectTag}
                </span>
              </div>
              <p className="text-sm leading-relaxed">{activeSummary.executiveSummary}</p>
              {activeSummary.mergedPoints.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase text-slate-500 mb-1">Key Points Merged Across Headlines</h4>
                  <ul className="list-disc pl-5 text-xs space-y-1">
                    {activeSummary.mergedPoints.map((pt, i) => <li key={i}>{pt}</li>)}
                  </ul>
                </div>
              )}
              <div>
                <h4 className="text-xs font-bold uppercase text-slate-500 mb-1">Extracted Keywords (Ready for Page 3 Search)</h4>
                <div className="flex flex-wrap gap-1.5">
                  {activeSummary.keywords.map((kw) => (
                    <span key={kw} className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PAGE 3: SELECT KEYWORDS -> LIVE INTERNET SEARCH -> IAS TOPPER DETAILED NOTES */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <h2 className="text-base font-bold">Page 3 · Select Keywords → Internet Search → IAS Topper Notes</h2>
            {!activeSummary ? (
              <p className="text-xs text-slate-500">Summarise a cluster on Page 2 first to unlock keyword research.</p>
            ) : (
              <>
                <p className="text-xs text-slate-500">
                  Cluster: <strong>{activeSummary.clusterTitle}</strong> — Tap keywords below to select what the AI should search deeply across the internet:
                </p>
                <div className="flex flex-wrap gap-2">
                  {activeSummary.keywords.map((kw) => {
                    const picked = selectedKeywords.includes(kw);
                    return (
                      <button
                        key={kw}
                        type="button"
                        onClick={() =>
                          setSelectedKeywords((p) =>
                            p.includes(kw) ? p.filter((x) => x !== kw) : [...p, kw],
                          )
                        }
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold border ${
                          picked
                            ? 'border-sky-600 bg-sky-700 text-white'
                            : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                        }`}
                      >
                        {picked && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {kw}
                      </button>
                    );
                  })}
                </div>

                <div className="flex gap-2">
                  <input
                    value={customKeyword}
                    onChange={(e) => setCustomKeyword(e.target.value)}
                    placeholder="Add custom keyword (e.g. Article 280 / Finance Commission)"
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const k = customKeyword.trim();
                      if (k && !selectedKeywords.includes(k)) {
                        setSelectedKeywords((p) => [...p, k]);
                        setCustomKeyword('');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                  >
                    + Add
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleBuildTopperNotes}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    {busy ? 'Searching & Writing Notes…' : '🔍 Search Internet & Build IAS Topper Notes'}
                  </button>
                  {notes && (
                    <>
                      <button
                        type="button"
                        onClick={exportTopperPdf}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" /> Export PDF
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          triggerFileDownload(notes.notesMarkdown, `IAS-Topper-Notes-${notes.keywordsUsed.join('-')}.md`, 'text/markdown')
                        }
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                      >
                        Markdown (.md)
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          {notes && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div
                className="prose-sf text-sm"
                dangerouslySetInnerHTML={{ __html: renderSafeMarkdownHtml(notes.notesMarkdown) }}
              />
              {notes.sources.length > 0 && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                  <h4 className="text-xs font-bold uppercase text-slate-500 mb-1">Retrieved Internet Sources ({notes.sources.length})</h4>
                  <ul className="list-disc pl-5 text-xs space-y-1">
                    {notes.sources.map((s) => (
                      <li key={s.url}>
                        <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-sky-600 underline">
                          {s.title}
                        </a>{' '}
                        <span className="text-slate-400">({s.publisher || s.authority})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
