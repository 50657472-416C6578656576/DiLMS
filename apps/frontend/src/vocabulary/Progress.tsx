import { useState } from "react";
import { ChartNoAxesColumn, Check, X } from "lucide-react";
import { dateLabel, Modal } from "../studio";
import type { Entry, WordStat } from "./useVocabulary";

function Score({
  title,
  passed,
  total,
}: {
  title: string;
  passed: number;
  total: number;
}) {
  return (
    <div className="voc-score">
      <strong>{total ? Math.round((100 * passed) / total) + "%" : "—"}</strong>
      <span>{title}</span>
      <small>{total ? passed + " из " + total : "Пока нет попыток"}</small>
    </div>
  );
}

export default function Progress({
  entries,
  stats,
}: {
  entries: Entry[];
  stats: WordStat[];
}) {
  const [open, setOpen] = useState(false);
  const byId = new Map(stats.map((s) => [s.id, s]));
  const rows = entries.flatMap((entry) => {
    const stat = byId.get(entry.id);
    return stat ? [{ entry, stat }] : [];
  });
  const sum = (
    field: "choices" | "recognized" | "written" | "produced" | "assisted",
  ) => rows.reduce((total, row) => total + row.stat[field], 0);
  const needsWork = rows.filter((r) => r.stat.last !== "correct").length;
  return (
    <>
      <button type="button" className="ui-link" onClick={() => setOpen(true)}>
        <ChartNoAxesColumn aria-hidden />
        Статистика
      </button>
      {open && (
        <Modal title="Статистика слов" onClose={() => setOpen(false)}>
          <div className="voc-report ui-form">
            <p className="ui-sub">
              По словам в текущей выборке. Учитывается первая попытка по
              расписанию. Карточки с самооценкой, свободная тренировка и повторы
              в конце не влияют на результат.
            </p>
            <div className="voc-scores">
              <Score
                title="Верный выбор"
                passed={sum("recognized")}
                total={sum("choices")}
              />
              <Score
                title="Верный ввод"
                passed={sum("produced")}
                total={sum("written")}
              />
            </div>
            {rows.length ? (
              <>
                <p>
                  Проценты показывают верные ответы без помощи. С подсказкой ·{" "}
                  {sum("assisted")}
                </p>
                <div>
                  <strong>По словам · {rows.length}</strong>
                  <p className="ui-sub">
                    Сначала слова, где в последний раз была ошибка или
                    понадобилась помощь ({needsWork}). До пяти последних
                    попыток, свежая справа.
                  </p>
                </div>
                <ul className="voc-history">
                  {rows
                    .sort(
                      (a, b) =>
                        Number(a.stat.last === "correct") -
                        Number(b.stat.last === "correct"),
                    )
                    .map(({ entry, stat }) => (
                      <li key={entry.id}>
                        <div>
                          <strong lang="en">{entry.term}</strong>
                          {entry.translation && (
                            <div className="ui-sub">{entry.translation}</div>
                          )}
                          <small>
                            {stat.last === "assisted"
                              ? "С помощью"
                              : stat.last === "wrong"
                                ? "Ошибка"
                                : "Самостоятельно"}
                            {entry.review &&
                              " · повтор " +
                                (entry.review.due
                                  ? "сегодня"
                                  : dateLabel(entry.review.due_on))}
                          </small>
                        </div>
                        <span className="voc-record">
                          {stat.recent.map((ok, i) =>
                            ok ? (
                              <Check
                                key={i}
                                size={16}
                                aria-label="Верно без помощи"
                              />
                            ) : (
                              <X
                                key={i}
                                size={16}
                                aria-label="Ошибка или помощь"
                              />
                            ),
                          )}
                        </span>
                      </li>
                    ))}
                </ul>
              </>
            ) : (
              <p>
                Здесь появятся результаты после первого упражнения по расписанию
                с выбором или вводом ответа.
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
