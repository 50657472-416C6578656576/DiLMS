import type { Entry } from "./useVocabulary";

export type Mode = "write" | "choice" | "definition" | "context" | "cards";
export type Format = Mode | "mixed";
export type Direction = "en" | "ru";
export type Settings = {
  format: Format;
  direction: Direction;
  limit: number;
};
type Version = Pick<Entry, "id" | "revision">;
export type Question = Version & {
  review: number;
  mode: Mode;
  direction: Direction;
  choices?: Version[];
  firstChoice?: boolean;
  example?: number;
};
type Context = { context: string; example: number };
type Item = {
  word: Entry;
  definition: string;
  context: string;
  example?: number;
  contexts: Context[];
};

const clean = (text: string) =>
  text
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/gu, "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[’‘ʼ]/gu, "'")
    .replace(/[‐‑]/gu, "-");
export const normalize = (text: string) => clean(text).toLowerCase();
const variants = (word: Entry) => [word.term, ...(word.aliases ?? [])];

// Only blank a complete surface form. Do not mask "run" in "runner" or
// leave an answer in the same example when the word occurs twice.
const wordBefore = /[\p{L}\p{N}\p{M}-]'?$/u;
const wordAfter = /^'?[\p{L}\p{N}\p{M}-]/u;
function patternFor(term: string) {
  const escaped = clean(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped || "(?!)", "giu");
}

// Reuse the two Unicode boundary expressions across the whole dictionary.
function occurrences(text: string, pattern: RegExp) {
  const found = [];
  for (const match of text.matchAll(pattern)) {
    if (
      wordBefore.test(text.slice(0, match.index)) ||
      wordAfter.test(text.slice(match.index + match[0].length))
    )
      continue;
    found.push(match);
    if (found.length === 2) break;
  }
  return found;
}

export function prepareWord(word: Entry): Item {
  const contexts: Context[] = [];
  if (!word.examples.length && !word.definition)
    return { word, definition: "", context: "", contexts };
  const patterns = variants(word).map(patternFor);
  function leaks(text: string) {
    return (
      text && patterns.some((pattern) => occurrences(text, pattern).length > 0)
    );
  }
  const text = clean(word.definition || "");
  const definition = leaks(text) ? "" : text;
  for (const [example, raw] of word.examples.entries()) {
    const sentence = clean(raw);
    const matches = occurrences(sentence, patterns[0]);
    if (matches.length !== 1 || /_{2,}/.test(sentence)) continue;
    const [match] = matches;
    const masked =
      sentence.slice(0, match.index) +
      "___" +
      sentence.slice(match.index + match[0].length);
    if (/[\p{L}\p{N}]/u.test(masked) && !leaks(masked)) {
      contexts.push({ context: masked, example });
    }
  }
  return {
    word,
    definition,
    contexts,
    context: contexts[0]?.context ?? "",
    example: contexts[0]?.example,
  };
}

export function hintFor(text: string) {
  const chars = Array.from(text);
  let shown = false;
  return chars
    .map((char) => {
      if (!/[\p{L}\p{N}]/u.test(char)) return char;
      if (shown) return "·";
      shown = true;
      return char;
    })
    .join("");
}

export function solution(word: Entry, direction: Direction) {
  return direction === "en" ? word.term : word.translation;
}

export function promptFor(item: Item, mode: Mode, direction: Direction) {
  if (mode === "definition") return item.definition;
  if (mode === "context") return item.context;
  return direction === "en" ? item.word.translation : item.word.term;
}

const promptKey = (item: Item, mode: Mode, direction: Direction) =>
  (mode === "definition" || mode === "context" ? mode : direction) +
  ":" +
  normalize(promptFor(item, mode, direction));

// Index the whole visible vocabulary, even if a filter restricts the practice set.
// A synonym elsewhere in the pupil's dictionary must never be a wrong option.
export function makeIndex(entries: Entry[]) {
  const items = entries
    .filter((w) => w.visible_to_student && normalize(w.term))
    .map(prepareWord);
  const answers = new Map<string, Set<string>>();
  function add(key: string, values: string[]) {
    const accepted = answers.get(key) ?? new Set<string>();
    for (const value of values) accepted.add(normalize(value));
    answers.set(key, accepted);
  }
  for (const item of items) {
    const { word } = item;
    if (normalize(word.translation)) {
      add(promptKey(item, "write", "en"), variants(word));
      for (const term of variants(word))
        add("ru:" + normalize(term), [word.translation]);
    }
    if (item.definition)
      add(promptKey(item, "definition", "en"), variants(word));
    for (const { context } of item.contexts)
      add("context:" + normalize(context), variants(word));
  }
  return {
    items: new Map(items.map((item) => [item.word.id, item])),
    translated: items.filter((item) => normalize(item.word.translation)),
    answers,
  };
}
export type Index = ReturnType<typeof makeIndex>;

function accepted(index: Index, item: Item, mode: Mode, direction: Direction) {
  return (
    index.answers.get(promptKey(item, mode, direction)) ?? new Set<string>()
  );
}

function oneEdit(a: string, b: string) {
  const left = Array.from(a);
  const right = Array.from(b);
  if (Math.abs(left.length - right.length) > 1 || right.length < 5)
    return false;
  let i = 0;
  while (i < left.length && left[i] === right[i]) i++;
  if (
    left.length === right.length &&
    left[i] === right[i + 1] &&
    left[i + 1] === right[i]
  )
    return left.slice(i + 2).join("") === right.slice(i + 2).join("");
  return (
    left.slice(i + Number(left.length >= right.length)).join("") ===
    right.slice(i + Number(right.length >= left.length)).join("")
  );
}

export function grade(
  index: Index,
  item: Item,
  question: Question,
  input: string,
) {
  const answers = accepted(index, item, question.mode, question.direction);
  const answer = normalize(input);
  const correct = !!answer && answers.has(answer);
  const own =
    question.direction === "en" ? variants(item.word) : [item.word.translation];
  return {
    correct,
    alternative: correct && !own.some((value) => normalize(value) === answer),
    typo:
      !correct &&
      !!answer &&
      question.mode !== "choice" &&
      [...answers].some((value) => oneEdit(answer, value)),
  };
}

// A synonym from a different entry is valid, but doesn't demonstrate recall
// of the particular word scheduled for this prompt.
export function outcome(
  question: Question,
  record: boolean,
  extra: boolean,
  {
    correct,
    alternative,
    assisted,
  }: { correct: boolean; alternative: boolean; assisted: boolean },
) {
  const bucket = extra
    ? correct && !alternative && !assisted
      ? "fixed"
      : undefined
    : alternative
      ? "alternative"
      : !correct
        ? "wrong"
        : assisted
          ? "helped"
          : "right";
  return {
    bucket,
    repeat:
      !extra &&
      !alternative &&
      (!correct ||
        (assisted && (record || question.mode !== "choice")) ||
        (record && !!question.firstChoice)),
  } as const;
}

function shuffled<T>(values: T[], random: () => number) {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const version = ({ id, revision }: Entry): Version => ({ id, revision });
function options(index: Index, item: Item, pool: Item[], direction: Direction) {
  const blocked = new Set(accepted(index, item, "choice", direction));
  const result = [version(item.word)];
  for (const { word } of pool) {
    const answer = normalize(solution(word, direction));
    if (!answer || blocked.has(answer)) continue;
    blocked.add(answer);
    result.push(version(word));
    if (result.length === 4) break;
  }
  return result;
}

export function practicePool(index: Index, selection: Entry[]) {
  const available: Item[] = [];
  for (const word of selection) {
    const item = index.items.get(word.id);
    if (
      item &&
      (normalize(word.translation) || item.definition || item.context)
    )
      available.push(item);
  }
  const fresh = available.filter(({ word }) => !word.review);
  const due = available
    .filter(({ word }) => word.review?.due)
    .sort((a, b) => a.word.review!.due_on.localeCompare(b.word.review!.due_on));
  const later = available.filter(({ word }) => word.review && !word.review.due);
  return { available, fresh, due, later, queue: [...due, ...fresh] };
}

export function supports(
  index: Index,
  item: Item,
  format: Format,
  direction: Direction,
) {
  if (format === "definition") return !!item.definition;
  if (format === "context") return !!item.context;
  if (
    format === "mixed" &&
    direction === "en" &&
    (item.context || item.definition)
  )
    return true;
  if (!normalize(item.word.translation)) return false;
  return (
    format !== "choice" ||
    options(index, item, index.translated, direction).length > 1
  );
}

type Cue = { key: string; mode: Mode; example?: number };
type Plan = { item: Item; options: Cue[]; cue: Cue; direction: Direction };

function cuesFor(item: Item, mode: Mode, direction: Direction): Cue[] {
  if (mode === "context")
    return item.contexts.map(({ context, example }) => ({
      key: normalize(context),
      mode,
      example,
    }));
  return [{ key: normalize(promptFor(item, mode, direction)), mode }];
}

// Prefer the next format in the rotation. If the only cue for "fast" is
// already taken by "quick", try moving "quick" to its definition or example.
function place(
  plan: Plan,
  occupied: Map<string, Plan>,
  seen: Set<string>,
): boolean {
  const free = plan.options.find(({ key }) => !occupied.has(key));
  if (free) {
    plan.cue = free;
    occupied.set(free.key, plan);
    return true;
  }
  for (const cue of plan.options) {
    if (seen.has(cue.key)) continue;
    seen.add(cue.key);
    if (place(occupied.get(cue.key)!, occupied, seen)) {
      plan.cue = cue;
      occupied.set(cue.key, plan);
      return true;
    }
  }
  return false;
}

export function planQuestions(
  index: Index,
  source: Item[],
  settings: Settings,
  limit = Infinity,
) {
  const { format } = settings;
  const direction =
    format === "definition" || format === "context" ? "en" : settings.direction;
  const modes: Mode[] =
    format !== "mixed"
      ? [format]
      : direction === "en"
        ? ["choice", "write", "definition", "context"]
        : ["choice", "write"];
  const plans: Plan[] = [];
  const occupied = new Map<string, Plan>();
  const choices = new Map<string, boolean>();
  let nextMode = 0;
  for (const item of source) {
    const start =
      format === "mixed" && item.word.review && !plans.length ? 1 : nextMode;
    const order = [...modes.slice(start), ...modes.slice(0, start)];
    const options: Cue[] = [];
    for (const cue of order.flatMap((mode) => cuesFor(item, mode, direction))) {
      const { key, mode } = cue;
      if (!key || options.some((option) => option.key === key)) continue;
      if (mode === "choice") {
        if (!normalize(item.word.translation)) continue;
        if (!choices.has(key))
          choices.set(key, supports(index, item, mode, direction));
        if (!choices.get(key)) continue;
      } else if (!supports(index, item, mode, direction)) continue;
      options.push(cue);
    }
    if (!options.length) continue;
    const plan: Plan = { item, options, cue: options[0], direction };
    if (!place(plan, occupied, new Set())) continue;
    plans.push(plan);
    nextMode = (modes.indexOf(plan.cue.mode) + 1) % modes.length;
    if (plans.length >= limit) break;
  }
  return plans;
}

// A running session retains IDs and versions, never withdrawn lesson text.
export function buildDeck(
  index: Index,
  source: Item[],
  settings: Settings,
  scheduled: boolean,
  random = Math.random,
) {
  const items = scheduled ? source : shuffled(source, random);
  return planQuestions(index, items, settings, settings.limit).map(
    ({ item, cue: { mode, example }, direction }) => {
      const { word } = item;
      const question: Question = {
        ...version(word),
        review: word.review?.revision ?? 0,
        mode,
        direction,
        example,
      };
      if (mode === "choice") {
        question.firstChoice = !word.review?.stage;
        question.choices = shuffled(
          options(index, item, shuffled(index.translated, random), direction),
          random,
        );
      }
      return question;
    },
  );
}

export function resolveQuestion(
  index: Index,
  question: Question,
  scheduled: boolean,
  submitted = false,
) {
  let item = index.items.get(question.id);
  if (!item || item.word.revision !== question.revision) return;
  if (question.example !== undefined) {
    const context = item.contexts.find((c) => c.example === question.example);
    if (!context) return;
    item = { ...item, ...context };
  }
  const review = item.word.review;
  if (
    scheduled &&
    !submitted &&
    ((review?.revision ?? 0) !== question.review || (review && !review.due))
  )
    return;
  const choices: string[] = [];
  if (question.choices) {
    const correct = accepted(index, item, "choice", question.direction);
    for (const option of question.choices) {
      const candidate = index.items.get(option.id)?.word;
      if (!candidate || candidate.revision !== option.revision) {
        // A retry only needs the original target. Never echo a withdrawn choice.
        if (submitted) continue;
        return;
      }
      const value = solution(candidate, question.direction);
      if (
        !submitted &&
        candidate.id !== item.word.id &&
        correct.has(normalize(value))
      )
        return;
      choices.push(value);
    }
  }
  return { item, choices };
}

export function followUp(question: Question, item: Item): Question {
  const mode =
    question.mode === "definition" || question.mode === "context"
      ? question.mode
      : "write";
  return {
    ...version(item.word),
    mode,
    direction: "en",
    review: question.review,
  };
}

// Deduplicate the writing round too, including after English-to-Russian
// questions where different prompts may now share a single translation.
export function followUps(index: Index, questions: Question[]) {
  const occupied = new Map<string, Plan>();
  const plans: Plan[] = [];
  for (const question of questions) {
    const item = index.items.get(question.id);
    if (!item || item.word.revision !== question.revision) continue;
    const modes: Mode[] = ["write", "context", "definition"];
    const options = modes.flatMap((mode) => cuesFor(item, mode, "en"));
    const preferred = followUp(question, item).mode;
    const own = new Set(variants(item.word).map(normalize));
    const priority = ({ mode, key }: Cue) => {
      const answers = index.answers.get(
        (mode === "write" ? "en" : mode) + ":" + key,
      );
      const shared = answers && [...answers].some((answer) => !own.has(answer));
      return (shared ? 2 : 0) + Number(mode !== preferred);
    };
    const cues = options
      .filter(({ key }) => key)
      .sort((a, b) => priority(a) - priority(b));
    const plan: Plan = { item, options: cues, cue: cues[0], direction: "en" };
    if (place(plan, occupied, new Set())) plans.push(plan);
  }
  return plans.map(({ item, cue: { mode, example } }): Question => ({
    ...version(item.word),
    mode,
    direction: "en",
    example,
    review: item.word.review?.revision ?? 0,
  }));
}
