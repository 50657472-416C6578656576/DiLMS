import type { Body, Read } from '../../../shared/api/client';

export type Attempt = Body<'/api/v2/vocabulary/review-attempts'>;
export type Mode = Attempt['mode'] | 'mixed';
type ReviewCard = Read<'/api/v2/students/{student_id}/reviews'>['items'][number];
export type Card = Omit<ReviewCard, 'stage' | 'fresh'> & { aliases?: string[] };
type Word = Pick<Card, 'term' | 'translation' | 'examples' | 'definition' | 'aliases'>;

function clean(value: string) {
  return value
    .normalize('NFC')
    .replace(/[’‘ʼ]/g, "'")
    .replace(/[‐‑]/g, '-')
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
    .trim()
    .replace(/\s+/gu, ' ');
}
const key = (value: string) => clean(value).toLowerCase();
const variants = (word: Word) => [word.term, ...(word.aliases ?? [])];

// Match the whole word or phrase so a short term cannot mask part of another word.
function pattern(term: string) {
  const escaped = clean(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?<![\\p{L}\\p{N}_-])(?<![\\p{L}\\p{N}_]')${escaped}(?![\\p{L}\\p{N}_-]|'[\\p{L}\\p{N}_])`,
    'iu',
  );
}
export function question(
  word: Word,
  mode: Attempt['mode'],
  en: boolean,
): { clue: string; example: number | null } {
  if (mode !== 'context' && mode !== 'definition') {
    return { clue: en ? word.translation : word.term, example: null };
  }
  const terms = variants(word).map(pattern);
  const revealsAnswer = (value: string) => terms.some((term) => term.test(value));
  if (mode === 'definition') {
    const clue = clean(word.definition);
    return { clue: revealsAnswer(clue) ? '' : clue, example: null };
  }
  for (const [example, raw] of word.examples.entries()) {
    const text = clean(raw);
    const clue = text.replace(terms[0]!, '___');
    if (clue !== text && !text.includes('__') && /[\p{L}\p{N}]/u.test(clue) && !revealsAnswer(clue)) {
      return { clue, example };
    }
  }
  return { clue: '', example: null };
}

export function options(card: Word, pool: Word[], en: boolean) {
  const solution = en ? card.term : card.translation;
  const answers = new Map([[key(solution), solution]]);
  const clue = key(en ? card.translation : card.term);
  const accepted = new Set((en ? variants(card) : [card.translation]).map(key));
  for (const word of pool) {
    if (en ? key(word.translation) === clue : variants(word).some((term) => key(term) === clue))
      for (const answer of en ? variants(word) : [word.translation]) accepted.add(key(answer));
  }
  for (const item of pool) {
    const other = en ? item.term : item.translation;
    if (!accepted.has(key(other))) answers.set(key(other), other);
    if (answers.size === 4) break;
  }
  return Array.from(answers.values()).sort();
}

// Free practice and teacher previews never send an attempt or reschedule a word.
export function checkLocal(card: Word, pool: Word[], mode: Attempt['mode'], en: boolean, input: string) {
  if (mode === 'cards') return { correct: input === 'yes', alternative: false };
  const answer = key(input);
  const matches = (word: Word) =>
    (en ? variants(word) : [word.translation]).some((value) => key(value) === answer);
  if (matches(card)) return { correct: true, alternative: false };
  const prompt = key(question(card, mode, en).clue);
  const alternative = pool.some(
    (item) =>
      matches(item) &&
      (en
        ? key(question(item, mode, en).clue) === prompt
        : variants(item).some((value) => key(value) === prompt)),
  );
  return { correct: alternative, alternative };
}
