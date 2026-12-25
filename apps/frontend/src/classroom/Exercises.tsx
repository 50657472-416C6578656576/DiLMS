import { ArrowLeft, RotateCcw } from "lucide-react";
import type { Block, Kind } from "../types";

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

export function formatted(kind: Kind, value: string) {
  return kind === "multi" || kind === "order"
    ? parts(value).join(kind === "multi" ? " · " : " ")
    : value;
}

export function Selection({
  block,
  value,
  onChange,
}: {
  block: Pick<Block, "kind" | "choices">;
  value: string;
  onChange?: (value: string) => void;
}) {
  const selected = parts(value);
  function update(items: string[]) {
    onChange?.(items.length ? JSON.stringify(items) : "");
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
          Выбирайте части по порядку. Нажмите на часть в ответе, чтобы вернуть
          её вниз.
        </div>
      )}
      <div
        className="cr-parts cr-row"
        aria-label="Составленный ответ"
        aria-live="polite"
      >
        {!selected.length && (
          <span className="cr-muted">Здесь появится ваш ответ</span>
        )}
        {selected.map((item, i) => (
          <button
            type="button"
            className="cr-button"
            disabled={!onChange}
            key={i}
            aria-label={"Убрать " + item}
            onClick={() => update(selected.filter((_, idx) => idx !== i))}
          >
            {item}
          </button>
        ))}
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
