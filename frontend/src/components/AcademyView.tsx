import React, { useState } from 'react';
import type { Flashcard, MistakeEntry, QuizQuestion } from '../types/domain';
import { summarizeWeaknesses } from '../engines/learningEngine';

interface Props {
  mode: 'academy' | 'flashcards';
  questions: QuizQuestion[];
  flashcards: Flashcard[];
  mistakes: MistakeEntry[];
  onGenerateStudySet: () => Promise<void>;
  onAnswerQuestion: (q: QuizQuestion, chosenIdx: number) => Promise<void>;
  onRateFlashcard: (card: Flashcard, rating: 1 | 2 | 3 | 4) => Promise<void>;
  busy: boolean;
}

const UPSC_TRAPS = [
  { trap: 'Extreme Qualifiers ("Only", "Always", "All")', check: 'Verify exceptions in Constitutional Articles, Acts & RBI circulars.' },
  { trap: 'Constitutional vs Statutory Body', check: 'E.g. ECI/CAG (Constitutional) vs SEBI/NHRC/NITI Aayog (Statutory/Executive).' },
  { trap: 'Implementing Ministry Confusion', check: 'Double-check nodal Ministry for schemes (e.g. MoEFCC vs Jal Shakti vs Rural Dev).' },
  { trap: 'Incorrect Chronology', check: 'Anchor Bills/Acts/Committees by exact enactment year & sequence.' },
];

export const AcademyView: React.FC<Props> = ({
  mode,
  questions,
  flashcards,
  mistakes,
  onGenerateStudySet,
  onAnswerQuestion,
  onRateFlashcard,
  busy,
}) => {
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [flippedCard, setFlippedCard] = useState<Record<string, boolean>>({});
  const weaknesses = summarizeWeaknesses(mistakes);
  const dueCards = flashcards.filter((c) => Date.parse(c.dueAt) <= Date.now());

  if (mode === 'flashcards') {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">FSRS Spaced Repetition Deck</h2>
            <p className="text-xs text-slate-500">Due now: {dueCards.length} / Total cards: {flashcards.length}</p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onGenerateStudySet}
            className="px-4 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold disabled:opacity-50"
          >
            {busy ? 'Generating…' : '✦ Generate Cards & MCQs'}
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {flashcards.map((fc) => {
            const showBack = Boolean(flippedCard[fc.id]);
            return (
              <div key={fc.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                <div className="flex justify-between text-xs text-slate-500">
                  <span>{fc.tags.join(' · ') || 'General'}</span>
                  <span>Stability: {fc.stability.toFixed(1)}d · Reps: {fc.reps}</span>
                </div>
                <p className="font-semibold text-sm">{fc.clozeText || fc.front}</p>
                {showBack ? (
                  <p className="text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-2 rounded-lg">{fc.back}</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => setFlippedCard((p) => ({ ...p, [fc.id]: true }))}
                    className="text-xs font-semibold text-sky-700 dark:text-sky-400"
                  >
                    Reveal Answer
                  </button>
                )}
                {showBack && (
                  <div className="flex gap-2 pt-1">
                    {([
                      [1, 'Again'],
                      [2, 'Hard'],
                      [3, 'Good'],
                      [4, 'Easy'],
                    ] as const).map(([r, lbl]) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => onRateFlashcard(fc, r)}
                        className="flex-1 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">UPSC &amp; APPSC Intelligence Mode</h2>
          <p className="text-xs text-slate-500">All AI-generated questions are explicitly marked non-PYQ (never fabricated).</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onGenerateStudySet}
          className="px-4 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold disabled:opacity-50"
        >
          {busy ? 'Generating…' : '✦ Build Practice Set'}
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-x-auto">
        <h3 className="text-sm font-bold mb-2">UPSC Statement Traps &amp; Elimination Table</h3>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <th className="py-1.5 pr-3">Trap Pattern</th>
              <th className="py-1.5">Verification Check</th>
            </tr>
          </thead>
          <tbody>
            {UPSC_TRAPS.map((t) => (
              <tr key={t.trap} className="border-b border-slate-100 dark:border-slate-800/60">
                <td className="py-2 pr-3 font-semibold">{t.trap}</td>
                <td className="py-2 text-slate-600 dark:text-slate-300">{t.check}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {weaknesses.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4">
          <h3 className="text-sm font-bold mb-1">Mistake Journal &amp; Weakness Detection</h3>
          <div className="flex flex-wrap gap-2 text-xs">
            {weaknesses.map((w) => (
              <span key={w.category} className="px-2.5 py-1 rounded-full bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 font-semibold">
                {w.category}: {w.count}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-3">
        {questions.map((q, idx) => {
          const picked = selectedAnswers[q.id];
          return (
            <div key={q.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Q{idx + 1} · {q.format} · {q.difficulty}</span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">AI Practice (Non-PYQ)</span>
              </div>
              <p className="font-semibold text-sm">{q.question}</p>
              {q.options && (
                <div className="space-y-1.5">
                  {q.options.map((opt, oi) => {
                    const isPicked = picked === oi;
                    const isRight = picked !== undefined && q.answerIndex === oi;
                    return (
                      <button
                        key={oi}
                        type="button"
                        onClick={() => {
                          setSelectedAnswers((p) => ({ ...p, [q.id]: oi }));
                          onAnswerQuestion(q, oi);
                        }}
                        className={`w-full text-left text-xs p-2.5 rounded-lg border ${
                          isRight
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 font-semibold'
                            : isPicked
                              ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                              : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}
              {picked !== undefined && (
                <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 p-2.5 rounded-lg">
                  <strong>Explanation:</strong> {q.explanation}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
