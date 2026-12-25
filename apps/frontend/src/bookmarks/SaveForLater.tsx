import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Highlighter } from "lucide-react";
import { api } from "../api";
import { useOperation } from "../classroom/common";
import { plainLessonText } from "../classroom/LessonText";
import { Message, Modal, useStudio } from "../studio";

type Props = { studentId: number } & (
  { blockId: number; prompt: string; formatted?: boolean } | { entryId: number }
);

function FragmentPicker({
  prompt,
  close,
  save,
  busy,
  error,
}: {
  prompt: string;
  close: () => void;
  save: (fragment: string) => void;
  busy: boolean;
  error: string;
}) {
  const words = useMemo(() => Array.from(prompt.matchAll(/\S+/gu)), [prompt]);
  const [start, setStart] = useState<number>();
  const [end, setEnd] = useState<number>();
  const [value, setValue] = useState("");
  function choose(index: number) {
    const first = start === undefined || end !== undefined;
    const anchor = first ? index : start;
    setStart(anchor);
    setEnd(first ? undefined : index);
    const left = words[Math.min(index, anchor)];
    const right = words[Math.max(index, anchor)];
    // Keep punctuation, line breaks and spaces exactly as they are in the lesson.
    setValue(prompt.slice(left.index, right.index + right[0].length));
  }
  const fragment = value.trim();
  const invalid =
    Array.from(fragment).length > 500
      ? "Выберите до 500 символов."
      : !prompt.includes(fragment)
        ? "Фрагмент должен совпадать с текстом задания."
        : "";
  return createPortal(
    <Modal title="Фрагмент задания" onClose={() => !busy && close()}>
      <div className="ui-form">
        <p>
          Нажмите на первое и последнее слово или выберите одно. Текст можно
          уточнить в поле ниже.
        </p>
        <div className="bookmark-words" role="group" aria-label="Слова задания">
          {words.map((match, index) => (
            <button
              key={match.index}
              type="button"
              disabled={busy}
              aria-pressed={
                start !== undefined &&
                index >= Math.min(start, end ?? start) &&
                index <= Math.max(start, end ?? start)
              }
              onClick={() => choose(index)}
            >
              {match[0]}
            </button>
          ))}
        </div>
        <label>
          Выбранный фрагмент
          <textarea
            value={value}
            rows={3}
            disabled={busy}
            onChange={(e) => {
              setValue(e.target.value);
              setStart(undefined);
              setEnd(undefined);
            }}
          />
        </label>
        <Message error={invalid || error} />
        <div className="ui-form-foot">
          <button
            type="button"
            className="ui-btn ui-soft"
            disabled={busy}
            onClick={close}
          >
            Отмена
          </button>
          <button
            type="button"
            className="ui-btn"
            disabled={!fragment || !!invalid || busy}
            onClick={() => save(fragment)}
          >
            Сохранить фрагмент
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}

export function SaveForLater(props: Props) {
  const { notify } = useStudio();
  const { run, busy, error } = useOperation();
  const [picking, setPicking] = useState(false);
  const word = "entryId" in props;
  function save(fragment?: string) {
    void run(async () => {
      const { created } = await api<{ created: boolean }>(
        `bookmarks/${props.studentId}/save`,
        word
          ? { entry_id: props.entryId }
          : { block_id: props.blockId, fragment },
      );
      setPicking(false);
      notify(
        created
          ? "Сохранено в «На потом». Видно только вам."
          : "Уже есть в «На потом».",
      );
    });
  }
  return (
    <div className="ui-row bookmark-tools">
      <button
        type="button"
        className={word ? "ui-link" : "ui-icon"}
        aria-label="На потом"
        title={word ? "Сохранить слово на потом" : "Сохранить задание на потом"}
        disabled={busy}
        onClick={() => save()}
      >
        <Bookmark aria-hidden />
        {word && "На потом"}
      </button>
      {!word && props.prompt.trim() && (
        <>
          <button
            type="button"
            className="ui-icon"
            aria-label="Выбрать фрагмент"
            aria-haspopup="dialog"
            title="Выбрать фрагмент"
            disabled={busy}
            onClick={() => setPicking(true)}
          >
            <Highlighter aria-hidden />
          </button>
          {picking && (
            <FragmentPicker
              key={props.blockId}
              prompt={
                props.formatted ? plainLessonText(props.prompt) : props.prompt
              }
              save={save}
              busy={busy}
              error={error}
              close={() => setPicking(false)}
            />
          )}
        </>
      )}
      {!picking && <Message error={error} />}
    </div>
  );
}
