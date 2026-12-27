import { useRef, useState } from "react";
import { Copy, Pencil } from "lucide-react";
import { ErrorBox } from "./common";

export type ExerciseDraft = {
  kind: "gap" | "choice" | "open";
  prompt: string;
  hint: string;
  choices: string[];
  accepted: string[];
};

function text(value: unknown, limit: number): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > limit ||
    /[<>\p{Cc}]|(?:https?:|javascript:|www\.)/iu.test(value)
  )
    throw new Error(
      `Ожидается непустая строка до ${limit} символов без ссылок, разметки и переносов.`,
    );
  return value.trim();
}

function list(value: unknown, min: number, max: number): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max)
    throw new Error(`В списке должно быть от ${min} до ${max} элементов.`);
  const result = value.map((item) => text(item, 200));
  if (new Set(result).size !== result.length)
    throw new Error("Проверьте повторяющиеся ответы.");
  return result;
}

export function parseExercise(raw: string): ExerciseDraft {
  let data: unknown;
  if (raw.length > 10000)
    throw new Error("Ответ слишком длинный. Вставьте одно упражнение.");
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("Вставьте только JSON, без пояснений и разметки Markdown.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error("Нужен один объект упражнения.");
  const item = data as Record<string, unknown>;
  const { kind } = item;
  if (kind !== "gap" && kind !== "choice" && kind !== "open")
    throw new Error("Допустимы только gap, choice и open.");
  const allowed = ["kind", "prompt", "hint"];
  if (kind !== "open") allowed.push("accepted");
  if (kind === "choice") allowed.push("choices");
  if (Object.keys(item).some((k) => !allowed.includes(k)))
    throw new Error(
      "Упражнение содержит лишние поля. Проверьте формат ответа.",
    );
  const prompt = text(item.prompt, 2000);
  const hint =
    item.hint === undefined || item.hint === "" ? "" : text(item.hint, 500);
  if (
    kind === "gap" &&
    (prompt.split("___").length !== 2 || prompt.includes("____"))
  )
    throw new Error(
      "Обозначьте один пропуск тремя знаками подчёркивания (___).",
    );
  const choices = kind === "choice" ? list(item.choices, 2, 8) : [];
  const accepted =
    kind === "open" ? [] : list(item.accepted, 1, kind === "gap" ? 8 : 1);
  if (kind === "choice" && !choices.includes(accepted[0]))
    throw new Error("Правильный ответ должен совпадать с одним из вариантов.");
  return { kind, prompt, hint, choices, accepted };
}

export function ChatGPTDraft({
  fill,
  disabled,
}: {
  fill: (draft: ExerciseDraft) => Promise<boolean>;
  disabled: boolean;
}) {
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("A2");
  const [raw, setRaw] = useState("");
  const [error, setError] = useState("");
  const [copy, setCopy] = useState<"idle" | "manual" | "done">("idle");
  const panel = useRef<HTMLDetailsElement>(null);
  const request = `Составь одно упражнение по английскому для уровня ${level}. Тема — ${JSON.stringify(topic.trim())}.
Верни только один JSON-объект без Markdown. Выбери один из форматов ниже и замени пример своим.
{"kind":"gap","prompt":"It ___ cold. (be)","accepted":["is"]}
{"kind":"choice","prompt":"He ___ every day.","choices":["runs","run"],"accepted":["runs"]}
{"kind":"open","prompt":"Describe your morning routine."}
Добавь поле hint с короткой подсказкой на русском без ответа. Без ссылок, разметки и переносов внутри строк.`;
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(request);
      setCopy("done");
    } catch {
      setCopy("manual");
    }
  }
  async function apply() {
    try {
      const draft = parseExercise(raw);
      setError("");
      if ((await fill(draft)) && panel.current) panel.current.open = false;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось прочитать ответ.");
    }
  }
  return (
    <details ref={panel} className="cr-alert">
      <summary>Подготовить с ChatGPT</summary>
      <div className="cr-stack">
        <p>
          Укажите тему без имён и личных данных. Вставьте запрос в свой чат и
          скопируйте ответ сюда. LMS сама ничего не отправляет.
        </p>
        <label>
          Тема упражнения
          <input
            value={topic}
            maxLength={240}
            placeholder="Present Simple, рабочая переписка"
            onChange={(e) => {
              setTopic(e.target.value);
              setCopy("idle");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
        </label>
        <label>
          Уровень английского
          <select
            value={level}
            onChange={(e) => {
              setLevel(e.target.value);
              setCopy("idle");
            }}
          >
            {["A1", "A2", "B1", "B2", "C1", "C2"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <div className="cr-row">
          <button
            type="button"
            className="cr-button"
            onClick={() => void copyPrompt()}
            disabled={!topic.trim() || disabled}
          >
            <Copy size={16} />
            Скопировать запрос
          </button>
          {copy === "done" && <span role="status">Запрос скопирован</span>}
        </div>
        {copy === "manual" && (
          <label>
            Скопируйте запрос вручную
            <textarea
              readOnly
              rows={5}
              value={request}
              onFocus={(e) => e.target.select()}
            />
          </label>
        )}
        <label>
          Ответ ChatGPT в формате JSON
          <textarea
            rows={4}
            maxLength={10001}
            spellCheck={false}
            aria-label="Ответ ChatGPT в формате JSON"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setError("");
            }}
            placeholder='{"kind":"gap","prompt":"It ___ cold. (be)","accepted":["is"]}'
          />
        </label>
        <ErrorBox message={error} />
        <div className="cr-row">
          <button
            type="button"
            className="cr-button"
            disabled={!raw.trim() || disabled}
            onClick={apply}
          >
            <Pencil size={16} />
            Заполнить редактор
          </button>
        </div>
      </div>
    </details>
  );
}
