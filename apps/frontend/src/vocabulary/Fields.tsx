import { useLayoutEffect, useRef } from "react";
import { Plus, X } from "lucide-react";
import type { Draft } from "./useVocabulary";
import Pronounce from "./Pronounce";
import WordGuide from "./WordGuide";
import "./word-details.css";

type Props = {
  draft: Draft;
  update: (next: Draft) => void;
  focus?: boolean;
  readOnly?: boolean;
};

export function WordFields({ draft, update, focus, readOnly }: Props) {
  return (
    <>
      <div className="voc-fields">
        <div className="voc-term">
          <label>
            Слово или фраза
            <input
              required
              autoFocus={focus}
              name="term"
              readOnly={readOnly}
              lang="en"
              maxLength={160}
              placeholder="catch up"
              value={draft.term}
              onChange={(e) => update({ ...draft, term: e.target.value })}
            />
          </label>
          <Pronounce term={draft.term} />
        </div>
        <label>
          Перевод
          <input
            name="translation"
            readOnly={readOnly}
            maxLength={500}
            placeholder="наверстать"
            value={draft.translation}
            onChange={(e) => update({ ...draft, translation: e.target.value })}
          />
        </label>
        <label>
          Тема
          <input
            name="topic"
            readOnly={readOnly}
            maxLength={80}
            placeholder="Работа"
            value={draft.topic}
            onChange={(e) => update({ ...draft, topic: e.target.value })}
          />
        </label>
      </div>
      {!readOnly && (
        <WordGuide
          term={draft.term}
          editing
          onTranslation={
            draft.translation.trim()
              ? undefined
              : (translation) => update({ ...draft, translation })
          }
        />
      )}
    </>
  );
}

export function DefinitionField({
  draft,
  update,
  readOnly,
  teacher,
}: Props & { teacher: boolean }) {
  if (draft.definition === undefined)
    return readOnly ? null : (
      <button
        type="button"
        className="ui-link"
        onClick={() => update({ ...draft, definition: "" })}
      >
        <Plus aria-hidden />
        Добавить определение
      </button>
    );
  return (
    <div className="voc-definition-input">
      <label>
        Определение на английском
        <textarea
          autoFocus={!readOnly}
          name="definition"
          lang="en"
          rows={3}
          maxLength={2000}
          readOnly={readOnly}
          placeholder="Explain the meaning in English…"
          value={draft.definition}
          onChange={(e) => update({ ...draft, definition: e.target.value })}
        />
      </label>
      {!teacher && (
        <small>
          Попробуйте объяснить значение своими словами. Преподаватель тоже
          сможет изменить определение.
        </small>
      )}
    </div>
  );
}

export function AliasField({ draft, update, readOnly }: Props) {
  if (!draft.aliases?.length)
    return readOnly ? null : (
      <button
        type="button"
        className="ui-link voc-add-aliases"
        onClick={() => update({ ...draft, aliases: [""] })}
      >
        <Plus aria-hidden />
        Добавить варианты ответа
      </button>
    );
  return (
    <div className="voc-aliases-input">
      <label>
        Другие верные ответы
        <textarea
          autoFocus={
            !readOnly && draft.aliases.length === 1 && !draft.aliases[0]
          }
          name="aliases"
          lang="en"
          rows={2}
          readOnly={readOnly}
          placeholder={"get in touch\nreach out"}
          value={draft.aliases.join("\n")}
          onChange={(e) =>
            update({ ...draft, aliases: e.target.value.split("\n") })
          }
        />
      </label>
      <small>
        Тренировка примет и эти варианты на английском. До 10 вариантов по 160
        символов, каждый с новой строки.
      </small>
    </div>
  );
}

export function ExampleFields({
  draft,
  update,
  focus,
  readOnly,
  teacher,
}: Props & { teacher: boolean }) {
  const { examples } = draft;
  const addButton = useRef<HTMLButtonElement>(null);
  const fields = useRef<HTMLFieldSetElement>(null);
  const focusAt = useRef<number | null>(focus ? 0 : null);
  useLayoutEffect(() => {
    if (focusAt.current === null) return;
    const field = fields.current?.querySelectorAll("textarea")[focusAt.current];
    (field ?? addButton.current)?.focus();
    focusAt.current = null;
  }, [examples.length]);
  return (
    <fieldset className="voc-examples-form" ref={fields}>
      {examples.length > 0 && (
        <legend>
          Примеры{" "}
          <small>
            {teacher
              ? "Ученик видит их вместе со словом"
              : "Видны преподавателю"}
          </small>
        </legend>
      )}
      {examples.map((value, i) => (
        <div className="voc-example-input" key={i}>
          <textarea
            aria-label={`Пример ${i + 1}`}
            placeholder={`Пример ${i + 1}`}
            lang="en"
            rows={2}
            maxLength={1000}
            readOnly={readOnly}
            value={value}
            onChange={(e) => {
              const next = [...examples];
              next[i] = e.target.value;
              update({ ...draft, examples: next });
            }}
          />
          <button
            className="ui-icon"
            type="button"
            disabled={readOnly}
            aria-label={`Удалить пример ${i + 1}`}
            onClick={() => {
              focusAt.current = Math.min(i, examples.length - 2);
              update({
                ...draft,
                examples: examples.filter((_, n) => n !== i),
              });
            }}
          >
            <X aria-hidden />
          </button>
        </div>
      ))}
      {examples.length < 20 ? (
        <button
          ref={addButton}
          disabled={readOnly}
          className="ui-link"
          type="button"
          onClick={() => {
            focusAt.current = examples.length;
            update({ ...draft, examples: [...examples, ""] });
          }}
        >
          <Plus aria-hidden />
          {examples.length ? "Ещё пример" : "Добавить пример"}
        </button>
      ) : (
        <small>Можно сохранить до 20 примеров.</small>
      )}
    </fieldset>
  );
}

export function wordData({ term, translation, topic, aliases = [] }: Draft) {
  return {
    term: term.trim(),
    translation: translation.trim(),
    topic: topic.trim(),
    aliases: aliases.map((value) => value.trim()).filter(Boolean),
  };
}

export function examplesData({ examples }: Draft) {
  return examples.map((value) => value.trim()).filter(Boolean);
}
