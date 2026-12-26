import { ArrowLeft, ArrowLeftRight, RotateCcw } from "lucide-react";
import { useId } from "react";
import type { Block } from "../types";
import { hasQuestions, parts, questions, setAnswer } from "./formats";
import "./formats.css";

export function Selection({
  block,
  value,
  onChange,
}: {
  block: Pick<Block, "kind" | "choices">;
  value: string;
  onChange?: (value: string) => void;
}) {
  const promptId = useId();
  const selected = parts(value);
  function update(items: string[]) {
    onChange?.(items.length ? JSON.stringify(items) : "");
  }
  if (hasQuestions(block.kind)) {
    const prompts = questions(block);
    const match = block.kind === "match";
    const options = block.choices.slice(prompts.length);
    return (
      <div className="cr-questions">
        {match && (
          <>
            {onChange && (
              <small className="cr-muted">
                Подберите пару для каждой строки. Если вариант уже выбран,
                ответы поменяются местами.
              </small>
            )}
            <ol
              className="cr-pair-options"
              type="A"
              aria-label="Варианты для пар"
            >
              {options.map((option) => (
                <li key={option}>{option}</li>
              ))}
            </ol>
          </>
        )}
        {prompts.map((prompt, i) => {
          const label = `${i + 1}. ${prompt}`;
          if (!onChange)
            return (
              <p className="cr-copy" key={i}>
                {label} → <b>{selected[i] || "—"}</b>
              </p>
            );
          const field = {
            value: selected[i] ?? "",
            "aria-describedby": `${promptId}-${i}`,
            onChange: (
              e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
            ) => onChange(setAnswer(block, value, i, e.target.value)),
          };
          return (
            <label key={i}>
              <span id={`${promptId}-${i}`}>{label}</span>
              {match ? (
                <select {...field} aria-label={`Пара ${i + 1}`}>
                  <option value="">Выберите пару</option>
                  {options.map((option, j) => (
                    <option key={option} value={option}>
                      {String.fromCharCode(65 + j)} · {option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  {...field}
                  maxLength={500}
                  aria-label={`Ответ на вопрос ${i + 1}`}
                  placeholder="Ваш ответ"
                />
              )}
            </label>
          );
        })}
      </div>
    );
  }
  if (block.kind === "multi")
    return (
      <fieldset className="cr-selections" disabled={!onChange}>
        <legend className="cr-muted">Выберите все подходящие варианты</legend>
        {block.choices.map((variant) => (
          <label key={variant} className="cr-checkrow">
            <input
              type="checkbox"
              checked={selected.includes(variant)}
              onChange={(e) =>
                update(
                  e.target.checked
                    ? [...selected, variant]
                    : selected.filter((item) => item !== variant),
                )
              }
            />
            <span>{variant}</span>
          </label>
        ))}
      </fieldset>
    );
  function swap(index: number) {
    const next = [...selected];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    update(next);
  }

  // Repeated words have distinct positions in the tray.
  const available = block.choices.map((_, index) => index);
  for (const item of selected) {
    const match = available.findIndex((index) => block.choices[index] === item);
    if (match >= 0) available.splice(match, 1);
  }
  return (
    <div className="cr-stack cr-close-stack">
      {onChange && (
        <div className="cr-muted">
          Выбирайте части по порядку. Стрелки меняют соседние части местами.
          Нажмите на часть в ответе, чтобы вернуть её вниз.
        </div>
      )}
      <div
        className="cr-parts cr-row"
        role="group"
        aria-label="Составленный ответ"
        aria-live="polite"
      >
        {!selected.length && (
          <span className="cr-muted">Здесь появится ваш ответ</span>
        )}
        {selected.map((item, i) => {
          const label = `Поменять местами ${i} «${selected[i - 1]}» и ${i + 1} «${item}»`;
          return (
            <span className="cr-part" key={i}>
              {onChange && i > 0 && (
                <button
                  type="button"
                  className="cr-button cr-swap"
                  aria-label={label}
                  title={label}
                  disabled={item === selected[i - 1]}
                  onClick={() => swap(i)}
                >
                  <ArrowLeftRight size={16} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="cr-button"
                disabled={!onChange}
                aria-label={"Убрать " + item}
                onClick={() => update(selected.filter((_, idx) => idx !== i))}
              >
                {item}
              </button>
            </span>
          );
        })}
      </div>
      <div className="cr-row">
        {available.map((index) => (
          <button
            type="button"
            key={index}
            className="cr-button"
            disabled={!onChange}
            onClick={() => update([...selected, block.choices[index]])}
          >
            {block.choices[index]}
          </button>
        ))}
      </div>
      {onChange && selected.length > 0 && (
        <div className="cr-row">
          <button
            type="button"
            className="cr-button cr-quiet"
            onClick={() => update(selected.slice(0, -1))}
          >
            <ArrowLeft size={15} />
            Шаг назад
          </button>
          <button
            type="button"
            className="cr-button cr-quiet"
            onClick={() => update([])}
          >
            <RotateCcw size={15} />
            Сначала
          </button>
        </div>
      )}
    </div>
  );
}
