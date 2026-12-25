import type { HistoricalBlock } from "../types";
import { Attempts } from "./Answer";
import { formatted } from "./Exercises";
import { kinds, statusText, dueLabel } from "./common";

export function PreviousVersions({
  history,
  zone,
}: {
  history: HistoricalBlock[];
  zone: string;
}) {
  return (
    <details className="cr-versions">
      <summary>Предыдущие версии · {history.length}</summary>
      <div className="cr-stack">
        {history.map((item, index) => (
          <section className="cr-history cr-stack" key={item.id}>
            <strong>
              Версия {history.length - index} · {kinds[item.kind]}
            </strong>
            <div className="cr-muted">
              {item.homework ? "Домашняя работа" : "В классе"} ·{" "}
              {statusText[item.status]}
              {item.due && " · До " + dueLabel(item.due)}
              {!item.visible && " · Скрыто"}
            </div>
            <p className="cr-copy">{item.prompt}</p>
            {!!item.choices.length && (
              <p className="cr-muted cr-copy">{item.choices.join(" · ")}</p>
            )}
            {item.hint_shown && item.hint && (
              <p className="cr-hint cr-copy">{item.hint}</p>
            )}
            {item.class_answer && (
              <p className="cr-copy">
                Ответ в классе · {formatted(item.kind, item.class_answer)}
              </p>
            )}
            {item.value && item.value !== item.attempts.at(-1)?.value && (
              <p className="cr-copy">
                Сохранённый ответ · {formatted(item.kind, item.value)}
              </p>
            )}
            {item.comment && (
              <p className="cr-copy">Комментарий · {item.comment}</p>
            )}
            <Attempts block={item} zone={zone} />
            {item.adaptive?.explanation && (
              <p className="cr-hint cr-copy">{item.adaptive.explanation}</p>
            )}
            {item.adaptive?.steps.map((step) => (
              <div key={step.step}>
                <p className="cr-copy">
                  Закрепление {step.step} · {step.prompt}
                </p>
                {!!step.choices.length && (
                  <p className="cr-muted cr-copy">{step.choices.join(" · ")}</p>
                )}
                {step.hint_shown && step.hint && (
                  <p className="cr-hint cr-copy">{step.hint}</p>
                )}
                <Attempts
                  block={{
                    id: item.id,
                    kind: step.kind,
                    attempts: step.attempts,
                  }}
                  zone={zone}
                />
              </div>
            ))}
            {item.adaptive?.value && (
              <p className="cr-copy">
                Черновик закрепления · {item.adaptive.value}
              </p>
            )}
          </section>
        ))}
      </div>
    </details>
  );
}
