import { useState } from "react";
import { Check, Layers, RotateCcw } from "lucide-react";
import { errorText, Message, Modal } from "../studio";
import { Definition, Examples } from "./EntryCard";
import type { Entry, useVocabulary } from "./useVocabulary";
import "./review.css";

type Props = {
  entries: Entry[];
  canPractice: boolean;
  busy: boolean;
  save: ReturnType<typeof useVocabulary>["save"];
};

function cardVersion(entry: Entry) {
  return {
    id: entry.id,
    revision: entry.revision,
    review: entry.review?.revision ?? 0,
  };
}

type Session = {
  scheduled: boolean;
  cards: ReturnType<typeof cardVersion>[];
  position: number;
  completed: number;
  recalled: number;
};

function dayLabel(day: string) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

export default function ReviewCards({
  entries,
  canPractice,
  busy,
  save,
}: Props) {
  const [session, setSession] = useState<Session>();
  const [revealed, reveal] = useState(false);
  const [error, setError] = useState("");
  const translated = entries.filter(
    (e) => e.visible_to_student && e.translation.trim(),
  );
  const reviewed = translated.filter((e) => e.review);
  const due = reviewed
    .filter((e) => e.review?.due)
    .sort((a, b) => a.review!.due_on.localeCompare(b.review!.due_on));
  const fresh = translated.filter((e) => !e.review);
  const queue = [...due, ...fresh];
  const next = reviewed
    .map((e) => e.review!)
    .filter((r) => !r.due)
    .map((r) => r.due_on)
    .sort()[0];

  function start(scheduled: boolean) {
    // Freeze the order, never the text. A withdrawal or edit must invalidate a card.
    const cards = (scheduled ? queue : translated).map(cardVersion);
    setSession({ scheduled, cards, position: 0, completed: 0, recalled: 0 });
    reveal(false);
    setError("");
  }
  const current = session?.cards[session.position];
  const card =
    current &&
    (session.scheduled ? queue : translated).find(
      (e) =>
        e.id === current.id &&
        e.revision === current.revision &&
        (!session?.scheduled || (e.review?.revision ?? 0) === current.review),
    );

  async function advance(remembered?: boolean) {
    if (!session || busy) return;
    if (card && session.scheduled) {
      try {
        await save("review", {
          id: card.id,
          revision: card.revision,
          review_revision: card.review?.revision ?? 0,
          remembered,
        });
      } catch (e) {
        setError(errorText(e));
        return;
      }
    }
    setSession({
      ...session,
      position: session.position + 1,
      completed: session.completed + Number(!!card),
      recalled: session.recalled + Number(!!remembered),
    });
    reveal(false);
    setError("");
  }

  if (!session && !translated.length) return null;
  return (
    <section className="voc-review" aria-label="Повторение слов">
      <div>
        <strong>
          <Layers aria-hidden size={17} /> Карточки · {translated.length}
        </strong>
        <div className="ui-sub">
          Новых · {fresh.length}　К повторению · {due.length}　Позже ·{" "}
          {reviewed.length - due.length}
        </div>
        {!queue.length && next && (
          <div className="ui-sub">Следующее повторение — {dayLabel(next)}</div>
        )}
      </div>
      {canPractice && (
        <div className="ui-row">
          {queue.length > 0 && (
            <button
              className="ui-btn"
              type="button"
              disabled={busy}
              onClick={() => start(true)}
            >
              Повторить карточки
            </button>
          )}
          <button
            type="button"
            className="ui-link"
            disabled={busy}
            onClick={() => start(false)}
          >
            Свободная тренировка
          </button>
        </div>
      )}
      {session && canPractice && (
        <Modal
          title="Повторение слов"
          onClose={() => {
            if (!busy) setSession(undefined);
          }}
        >
          <div className="voc-practice ui-form" aria-live="polite">
            {!current ? (
              <>
                <h3>Тренировка завершена</h3>
                <p>
                  Пройдено · {session.completed} из {session.cards.length}
                </p>
                {session.scheduled ? (
                  <>
                    <p>
                      Вспомнили · {session.recalled}　Пока нет ·{" "}
                      {session.completed - session.recalled}
                    </p>
                    {next && (
                      <p className="ui-sub">
                        Следующее повторение — {dayLabel(next)}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="ui-sub">Расписание осталось прежним.</p>
                )}
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => setSession(undefined)}
                >
                  Готово
                </button>
              </>
            ) : (
              <>
                <div className="ui-between ui-sub">
                  <span>
                    {session.scheduled
                      ? "По расписанию"
                      : "Без изменения расписания"}
                  </span>
                  <span>
                    {session.position + 1} из {session.cards.length}
                  </span>
                </div>
                {!card ? (
                  <>
                    <p>
                      Карточка изменилась или больше недоступна. Пропустим её.
                    </p>
                    <button
                      className="ui-btn"
                      type="button"
                      disabled={busy}
                      onClick={() => void advance()}
                    >
                      Дальше
                    </button>
                  </>
                ) : (
                  <>
                    <div className="voc-face">
                      <span className="ui-sub">Как сказать по-английски?</span>
                      <h3>{card.translation}</h3>
                      {revealed && (
                        <div lang="en">
                          <strong>{card.term}</strong>
                          {card.definition && (
                            <Definition value={card.definition} />
                          )}
                          {!!card.examples.length && (
                            <Examples key={card.id} values={card.examples} />
                          )}
                        </div>
                      )}
                    </div>
                    {!revealed ? (
                      <button
                        type="button"
                        className="ui-btn"
                        onClick={() => reveal(true)}
                      >
                        Показать ответ
                      </button>
                    ) : session.scheduled ? (
                      <>
                        <div className="voc-rating">
                          <button
                            type="button"
                            className="ui-btn ui-soft"
                            disabled={busy}
                            onClick={() => void advance(false)}
                          >
                            <RotateCcw />
                            Пока нет
                          </button>
                          <button
                            type="button"
                            className="ui-btn"
                            disabled={busy}
                            onClick={() => void advance(true)}
                          >
                            <Check />
                            Вспомнил
                          </button>
                        </div>
                        <span className="ui-sub">
                          Если не вспомнили, карточка вернётся завтра. При
                          верных ответах интервал постепенно растёт.
                        </span>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ui-btn"
                        onClick={() => void advance()}
                      >
                        Дальше
                      </button>
                    )}
                  </>
                )}
                <Message error={error} />
              </>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
