import { useState } from "react";
import { createPortal } from "react-dom";
import { BookMarked } from "lucide-react";
import { Refresh, useResource } from "../drafts/shared";
import { Catalog } from "../library/Catalog";
import type { Content, Item, Summary } from "../library/shared";
import { useUnsavedChanges } from "../navigation";
import { Message, Modal } from "../studio";
import type { Block } from "../types";
import type { AdaptiveConfig, Question } from "./types";

const blank = (): Question => ({
  kind: "gap",
  prompt: "",
  accepted: [],
  choices: [],
  hint: "",
  minutes: 0,
});
const eligible = (kind: string) => kind === "gap" || kind === "choice";
const lines = (values: string[]) => values.map((s) => s.trim()).filter(Boolean);
const clean = (q: Question): Question => ({
  kind: q.kind,
  prompt: q.prompt,
  hint: q.hint,
  minutes: q.minutes,
  accepted: lines(q.accepted),
  choices: lines(q.choices),
});

type Choose = (question: Question) => void;

function Questions({ id, choose }: { id: number; choose: Choose }) {
  const { data, error, loading, reload } = useResource<Item>("library/" + id);
  const questions = data?.blocks.filter((b: Content): b is Question =>
    eligible(b.kind),
  );
  return (
    <>
      <Message error={error} />
      {!data && <Refresh loading={loading} reload={reload} label="Повторить" />}
      {questions?.length === 0 && <p>В материале нет подходящих заданий.</p>}
      {questions?.map((q, i) => (
        <div className="lib-block lib-preview" key={i}>
          <p>{q.prompt}</p>
          {!!q.choices.length && <p>{q.choices.join(" · ")}</p>}
          <p className="lib-key">Ключ · {q.accepted.join(" / ")}</p>
          {q.hint && <p>Подсказка · {q.hint}</p>}
          <button type="button" className="ui-btn" onClick={() => choose(q)}>
            Взять пример
          </button>
        </div>
      ))}
    </>
  );
}

function Bank({ choose, close }: { choose: Choose; close: () => void }) {
  const { data, ...state } = useResource<{ items: Summary[] }>("library");
  const [id, select] = useState<number>();
  const items = data?.items.filter((item) => item.kinds.some(eligible));
  return createPortal(
    <Modal title="Выберите пример" onClose={close}>
      <div className="ui-form lib-dialog">
        <p>Подойдут задания с пропуском или одним верным ответом.</p>
        {id ? (
          <>
            <button
              type="button"
              className="ui-link"
              onClick={() => select(undefined)}
            >
              К списку материалов
            </button>
            <Questions id={id} choose={choose} />
          </>
        ) : items?.length === 0 ? (
          <p>
            Подходящих заданий пока нет. Закройте окно и введите свой пример.
          </p>
        ) : (
          <Catalog {...state} items={items} choose={select} />
        )}
      </div>
    </Modal>,
    document.body,
  );
}

function Editor({
  title,
  question,
  update,
}: {
  title: string;
  question: Question;
  update: Choose;
}) {
  const [bank, open] = useState(false);
  const change = (patch: Partial<Question>) =>
    update({ ...question, ...patch });
  const { kind, prompt, accepted, choices, hint } = question;
  const variants = lines(choices);
  return (
    <div
      role="group"
      aria-label={title}
      className="cr-stack cr-close-stack cr-panel"
    >
      <div className="cr-between">
        <strong>{title}</strong>
        <button
          type="button"
          className="cr-button"
          onClick={() => open(true)}
          aria-haspopup="dialog"
        >
          <BookMarked size={16} /> Из банка
        </button>
      </div>
      {bank && (
        <Bank
          close={() => open(false)}
          choose={(q) => {
            update(q);
            open(false);
          }}
        />
      )}
      <label>
        Тип примера
        <select
          value={kind}
          onChange={(e) =>
            change({
              kind: e.target.value as Question["kind"],
              accepted: [],
              choices: [],
            })
          }
        >
          <option value="gap">Пропуск</option>
          <option value="choice">Выбор ответа</option>
        </select>
      </label>
      <label>
        Задание
        <textarea
          required
          rows={2}
          maxLength={16000}
          placeholder={
            kind === "gap"
              ? "Yesterday we ___ to the park."
              : "Выберите верное предложение"
          }
          value={prompt}
          onChange={(e) => change({ prompt: e.target.value })}
        />
      </label>
      {kind === "choice" ? (
        <>
          <label>
            Варианты ответа
            <textarea
              required
              rows={3}
              value={choices.join("\n")}
              onChange={(e) => {
                const next = e.target.value.split("\n");
                change({
                  choices: next,
                  accepted: lines(next).includes(accepted[0]) ? accepted : [],
                });
              }}
            />
            <small>От 2 до 20 разных вариантов, каждый с новой строки.</small>
          </label>
          <label>
            Правильный ответ
            <select
              required
              value={accepted[0] ?? ""}
              onChange={(e) => change({ accepted: [e.target.value] })}
            >
              <option value="">Выберите вариант</option>
              {variants.map((v, i) => (
                <option key={i}>{v}</option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <label>
          Правильные ответы
          <textarea
            required
            rows={2}
            placeholder="Каждый допустимый ответ с новой строки"
            value={accepted.join("\n")}
            onChange={(e) => change({ accepted: e.target.value.split("\n") })}
          />
        </label>
      )}
      <label>
        Подсказка
        <textarea
          rows={2}
          maxLength={3000}
          placeholder="Необязательно"
          value={hint}
          onChange={(e) => change({ hint: e.target.value })}
        />
      </label>
    </div>
  );
}

export function Configure({
  block,
  onChange,
}: {
  block: Block;
  onChange: (config: AdaptiveConfig | null) => void;
}) {
  const [enabled, enable] = useState(false);
  const [third, keepThird] = useState(blank);
  const [nextLesson, keepWarmup] = useState(blank);
  const [config, setConfig] = useState<AdaptiveConfig>(() => ({
    hint: block.hint,
    explanation: "",
    steps: [blank(), blank()],
    warmup: null,
  }));
  useUnsavedChanges(enabled);
  if (!eligible(block.kind)) return null;
  const { hint, explanation, steps, warmup } = config;
  function update(patch: Partial<AdaptiveConfig>) {
    const next = { ...config, ...patch };
    setConfig(next);
    onChange({
      ...next,
      steps: next.steps.map(clean),
      warmup: next.warmup && clean(next.warmup),
    });
  }
  const incomplete =
    !explanation.trim() ||
    [...steps, ...(warmup ? [warmup] : [])].some(
      (q) =>
        !q.prompt.trim() ||
        !lines(q.accepted).length ||
        (q.kind === "choice" && lines(q.choices).length < 2),
    );
  return (
    <div className="cr-stack cr-close-stack">
      <label className="cr-checkrow">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            enable(e.target.checked);
            if (e.target.checked) update({});
            else onChange(null);
          }}
        />
        Закрепление после ошибки
      </label>
      {enabled && (
        <>
          <small>
            Если ученик сразу ответит верно, задание завершится. После
            исправления ошибки примеры будут открываться по одному.
          </small>
          <label>
            Подсказка после первой ошибки
            <textarea
              rows={2}
              maxLength={3000}
              placeholder="Необязательно"
              value={hint}
              onChange={(e) => update({ hint: e.target.value })}
            />
          </label>
          <label>
            Объяснение после повторной ошибки
            <textarea
              rows={3}
              required
              maxLength={3000}
              value={explanation}
              onChange={(e) => update({ explanation: e.target.value })}
            />
          </label>
          <label>
            Количество примеров
            <select
              value={steps.length}
              onChange={(e) => {
                if (steps.length === 3) keepThird(steps[2]);
                update({
                  steps:
                    e.target.value === "3"
                      ? [...steps, third]
                      : steps.slice(0, 2),
                });
              }}
            >
              <option value="2">2</option>
              <option value="3">3</option>
            </select>
          </label>
          {steps.map((q, i) => (
            <Editor
              key={i}
              title={"Пример " + (i + 1)}
              question={q}
              update={(next) =>
                update({
                  steps: steps.map((step, j) => (i === j ? next : step)),
                })
              }
            />
          ))}
          <label className="cr-checkrow">
            <input
              type="checkbox"
              checked={!!warmup}
              onChange={(e) => {
                if (warmup) keepWarmup(warmup);
                update({ warmup: e.target.checked ? nextLesson : null });
              }}
            />
            Подготовить разминку на следующий урок
          </label>
          {warmup && (
            <Editor
              title="Разминка"
              question={warmup}
              update={(next) => update({ warmup: next })}
            />
          )}
          <small role="status">
            {incomplete
              ? "Заполните объяснение, задания и ключи или выключите закрепление."
              : "Проверьте примеры и ключи перед назначением. Ключи видите только вы."}
          </small>
        </>
      )}
    </div>
  );
}
