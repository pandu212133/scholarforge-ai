import { callNvidiaChat } from '../services/gatewayClient';
import { wrapUntrustedDocumentData } from '../security/vault';
import { parseResilientJson } from '../utils/jsonRepair';
import type { AppSettings, Flashcard, MistakeEntry, QuizQuestion, ScholarDocument, TopicNode } from '../types/domain';

/**
 * FSRS-inspired spaced repetition scheduler.
 * Ratings: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy.
 */
export function scheduleFsrsCard(card: Flashcard, rating: 1 | 2 | 3 | 4): Flashcard {
  const now = Date.now();
  let stability = card.stability || 1;
  let difficulty = card.difficulty || 5;
  let reps = card.reps || 0;
  let lapses = card.lapses || 0;

  if (rating === 1) {
    lapses += 1;
    reps = 0;
    stability = Math.max(0.5, stability * 0.45);
    difficulty = Math.min(10, difficulty + 0.8);
  } else {
    reps += 1;
    const factor = rating === 2 ? 1.2 : rating === 3 ? 2.1 : 3.0;
    stability = Math.min(365, Math.max(1, stability * factor));
    difficulty = Math.max(1, Math.min(10, difficulty + (3 - rating) * 0.35));
  }

  const intervalDays = rating === 1 ? 0.25 : Math.round(stability * 10) / 10;
  const dueAt = new Date(now + intervalDays * 24 * 3600 * 1000).toISOString();

  return {
    ...card,
    stability,
    difficulty,
    reps,
    lapses,
    dueAt,
    lastReviewedAt: new Date(now).toISOString(),
  };
}

export async function generateFlashcardsAndQuizzes(
  doc: ScholarDocument,
  topic: TopicNode,
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string },
): Promise<{ flashcards: Flashcard[]; questions: QuizQuestion[] }> {
  const excerpts = topic.pageRefs
    .map((pn) => doc.pages.find((p) => p.pageNumber === pn)?.text || '')
    .join('\n')
    .slice(0, 3500);

  const res = await callNvidiaChat(settings, creds, {
    model: settings.fastModel,
    temperature: 0.2,
    max_tokens: 2800,
    messages: [
      {
        role: 'system',
        content:
          `You are Agent 10 & 11 (Educational Expert & UPSC/APPSC Specialist).\n` +
          `Generate high-yield flashcards (with clozeText) and UPSC-style questions grounded strictly in the topic.\n` +
          `NEVER claim generated questions are verified PYQs.\n` +
          `Return ONLY valid JSON:\n` +
          `{"flashcards":[{"front":"...","back":"...","clozeText":"... {{c1::answer}} ..."}],"questions":[{"format":"statement_mcq","difficulty":"upsc_level","question":"...","options":["A","B","C","D"],"answerIndex":0,"explanation":"..."}]}`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          topic: topic.title,
          examRelevance: topic.examRelevance,
          content: wrapUntrustedDocumentData(topic.title, excerpts || topic.summary, 3000),
        }),
      },
    ],
  });

  const parsed = parseResilientJson<{
    flashcards?: Array<{ front: string; back: string; clozeText?: string }>;
    questions?: Array<{
      format?: QuizQuestion['format'];
      difficulty?: QuizQuestion['difficulty'];
      question: string;
      options?: string[];
      answerIndex?: number;
      explanation: string;
    }>;
  }>(res.content);

  const now = new Date().toISOString();
  const flashcards: Flashcard[] = (parsed.flashcards || []).map((f, idx) => ({
    id: `fc-${topic.id}-${Date.now()}-${idx}`,
    docId: doc.id,
    topicId: topic.id,
    front: f.front,
    back: f.back,
    clozeText: f.clozeText,
    tags: topic.examRelevance,
    stability: 1,
    difficulty: 5,
    reps: 0,
    lapses: 0,
    dueAt: now,
  }));

  const questions: QuizQuestion[] = (parsed.questions || []).map((q, idx) => ({
    id: `qq-${topic.id}-${Date.now()}-${idx}`,
    docId: doc.id,
    topicId: topic.id,
    format: q.format || 'statement_mcq',
    difficulty: q.difficulty || 'upsc_level',
    question: q.question,
    options: q.options,
    answerIndex: q.answerIndex,
    explanation: q.explanation,
    isVerifiedPyq: false,
  }));

  return { flashcards, questions };
}

export function summarizeWeaknesses(mistakes: MistakeEntry[]): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  for (const m of mistakes) {
    counts.set(m.mistakeCategory, (counts.get(m.mistakeCategory) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}
