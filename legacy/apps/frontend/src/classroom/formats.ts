import type { Block, Kind } from "../types";

export type RowKind = "table" | "match" | "listening";
export type Fields = { choices: string[]; accepted: string[] };
export const usesRows = (kind: Kind): kind is RowKind =>
  kind === "table" || kind === "match" || kind === "listening";
export const hasQuestions = (kind: Kind) =>
  kind === "match" || kind === "listening";
export const hasSelection = (kind: Kind) =>
  kind === "multi" || kind === "order" || hasQuestions(kind);

export function parts(value: string): string[] {
  try {
    const list = JSON.parse(value);
    return Array.isArray(list) && list.every((x) => typeof x === "string")
      ? list
      : [];
  } catch {
    return [];
  }
}

// Only the teacher's editor can reconstruct pairs. A saved match includes
// shuffled options after the left column. Never infer a key from these.
export function editorRows(kind: RowKind, { choices, accepted }: Fields) {
  if (kind === "table" && choices.length) return choices.map(parts);
  if (accepted.length) return accepted.map((answer, i) => [choices[i], answer]);
  return kind === "listening"
    ? [["", ""]]
    : [
        ["", ""],
        ["", ""],
      ];
}

export function rowFields(kind: RowKind, rows: string[][]): Fields {
  return kind === "table"
    ? { choices: rows.map((row) => JSON.stringify(row)), accepted: [] }
    : {
        choices: rows.map(([question]) => question),
        accepted: rows.map(([, answer]) => answer),
      };
}

export function rowError(kind: RowKind, fields: Fields) {
  const rows = editorRows(kind, fields).map((row) =>
    row.map((cell) => cell.trim()),
  );
  if (kind === "table") {
    if (rows[0].some((cell) => !cell))
      return "Заполните все заголовки таблицы.";
    const empty = rows.findIndex((row) => !row.some(Boolean));
    if (empty > 0)
      return `Заполните хотя бы одну ячейку в строке ${empty} или удалите строку.`;
  } else if (kind === "match") {
    if (rows.some(([left, right]) => !left || !right))
      return "Заполните обе части каждой пары.";
    for (const column of [0, 1]) {
      if (new Set(rows.map((row) => row[column])).size !== rows.length)
        return "В каждом столбце должны быть разные значения.";
    }
  } else if (
    rows.some(
      ([question, answer]) =>
        !question || answer.split("|").some((part) => !part.trim()),
    )
  ) {
    return "Проверьте вопросы и ответы. Между разделителями | нужен текст.";
  }
  return "";
}

type Question = Pick<Block, "kind" | "choices">;
export function questions({ kind, choices }: Question) {
  return kind === "match" ? choices.slice(0, choices.length / 2) : choices;
}

export function canSubmit(block: Question, value: string) {
  if (!value.trim()) return false;
  if (block.kind === "order")
    return parts(value).length === block.choices.length;
  if (!hasQuestions(block.kind)) return true;
  const answers = parts(value);
  const count = questions(block).length;
  if (
    !count ||
    answers.length !== count ||
    !answers.every((text) => text.trim())
  )
    return false;
  if (block.kind === "listening")
    return answers.every((text) => text.length <= 500);
  const variants = block.choices.slice(count);
  return (
    new Set(answers).size === count &&
    answers.every((answer) => variants.includes(answer))
  );
}

export function setAnswer(
  block: Question,
  value: string,
  index: number,
  answer: string,
) {
  const current = parts(value);
  const next = questions(block).map((_, i) => current[i] ?? "");
  // Reusing an option exchanges the two selections, including a blank.
  const occupied = next.indexOf(answer);
  if (block.kind === "match" && answer && occupied >= 0)
    next[occupied] = next[index];
  next[index] = answer;
  return next.some(Boolean) ? JSON.stringify(next) : "";
}

export function formatted(kind: Kind, value: string, choices?: string[]) {
  if (hasQuestions(kind))
    return parts(value)
      .map(
        (answer, i) =>
          `${i + 1}. ${choices?.[i] ? choices[i] + " → " : ""}${answer || "—"}`,
      )
      .join("\n");
  return kind === "multi" || kind === "order"
    ? parts(value).join(kind === "multi" ? " · " : " ")
    : value;
}
