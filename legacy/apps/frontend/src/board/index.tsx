import { Pencil, Trash2, Type, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import { ClassConfirm } from "../ClassConfirm";
import { useUnsavedChanges } from "../navigation";
import { Drawing, Surface, inks } from "./Surface";
import { useBoard, type BoardProps, type Ink, type Point } from "./useBoard";
import "./board.css";

const colors: Record<Ink, string> = {
  ink: "Чёрный",
  green: "Зелёный",
  blue: "Синий",
  red: "Красный",
};

export function Board(props: BoardProps) {
  return <LessonBoard key={[props.lid, props.teacher].join("/")} {...props} />;
}

function LessonBoard(props: BoardProps) {
  const { teacher, writable, epoch } = props;
  const { scene, queue, issue, submit, retry, dismiss } = useBoard(props);
  const [color, setColor] = useState<Ink>("ink");
  const [writing, setWriting] = useState(false);
  const [anchor, setAnchor] = useState<{
    at: Point;
    generation: number;
    epoch: number;
  }>();
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const busy = queue.length > 0;
  const connected = issue?.kind !== "offline" && issue?.kind !== "denied";
  const enabled = writable && connected && !!scene;
  const canDraw =
    enabled && queue.length < 100 && (!busy || queue[0].kind === "stroke");
  const last = scene?.marks.filter((mark) => mark.mine).at(-1);
  const stale =
    anchor &&
    (anchor.generation !== scene?.generation || anchor.epoch !== epoch);
  const at: Point = anchor?.at ?? [30, 60];
  const canWrite = enabled && !busy && !stale && !!text.trim();
  useUnsavedChanges(busy || (!!scene && !!text.trim()));

  function place(point: Point) {
    if (!scene) return;
    setAnchor({ at: point, generation: scene.generation, epoch });
    field.current?.focus({ preventScroll: true });
  }

  return (
    <section className="cr-stack lesson-board" aria-label="Доска занятия">
      {issue && (
        <div className="cr-alert cr-danger cr-between" role="alert">
          <span>{issue.message}</span>
          {issue.kind === "rejected" ? (
            <button type="button" className="cr-button" onClick={dismiss}>
              Понятно
            </button>
          ) : (
            <button type="button" className="cr-button" onClick={retry}>
              Повторить
            </button>
          )}
        </div>
      )}
      {!scene && !issue && (
        <p className="cr-muted" role="status">
          Загружаем доску…
        </p>
      )}
      {scene && (
        <>
          {writable ? (
            <div className="cr-row board-toolbar">
              <div className="cr-row">
                <button
                  type="button"
                  className="cr-button"
                  aria-pressed={!writing}
                  onClick={() => setWriting(false)}
                  disabled={busy && writing}
                >
                  <Pencil size={17} /> Карандаш
                </button>
                <button
                  type="button"
                  className="cr-button"
                  aria-pressed={writing}
                  disabled={busy && !writing}
                  onClick={() => {
                    if (!anchor) place(at);
                    setWriting(true);
                  }}
                >
                  <Type size={17} /> Текст
                </button>
              </div>
              <div className="board-colors" role="group" aria-label="Цвет">
                {(Object.keys(colors) as Ink[]).map((ink) => (
                  <button
                    type="button"
                    key={ink}
                    aria-label={colors[ink]}
                    aria-pressed={color === ink}
                    title={colors[ink]}
                    onClick={() => setColor(ink)}
                  >
                    <span style={{ backgroundColor: inks[ink] }} />
                  </button>
                ))}
              </div>
              <div className="cr-row board-actions">
                <button
                  type="button"
                  className="cr-button"
                  aria-label="Отменить моё действие"
                  title="Отменить моё действие"
                  disabled={!enabled || !last || busy}
                  onClick={() =>
                    last &&
                    submit({ kind: "undo", payload: { target: last.id } })
                  }
                >
                  <Undo2 size={17} /> <span>Отменить</span>
                </button>
                {teacher && (
                  <ClassConfirm
                    key={[epoch, scene.revision].join("/")}
                    className="cr-button cr-danger"
                    aria-label="Очистить доску"
                    title="Очистить доску"
                    question="Очистить доску для обоих участников?"
                    detail="Отменить очистку нельзя."
                    disabled={!enabled || busy || !scene.marks.length}
                    onConfirm={() => submit({ kind: "clear", payload: {} })}
                  >
                    <Trash2 size={17} /> <span>Очистить доску</span>
                  </ClassConfirm>
                )}
              </div>
            </div>
          ) : (
            <p className="cr-muted">Только чтение</p>
          )}
          {!writable && !!text.trim() && (
            <div className="cr-between">
              <span>Неотправленная надпись «{text}»</span>
              <button
                type="button"
                className="cr-button"
                onClick={() => setText("")}
              >
                Убрать черновик
              </button>
            </div>
          )}
          {writable && writing && (
            <form
              className="cr-row board-entry"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canWrite) return;
                submit(
                  { kind: "text", payload: { at, color, text: text.trim() } },
                  () => {
                    setText("");
                    setAnchor(undefined);
                    setWriting(false);
                  },
                );
              }}
            >
              <input
                ref={field}
                aria-label="Текст на доске"
                placeholder="Слово или фраза"
                maxLength={80}
                value={text}
                readOnly={busy}
                onChange={(event) => setText(event.target.value)}
              />
              <button
                type="submit"
                className="cr-button cr-primary"
                disabled={!canWrite}
              >
                Добавить текст
              </button>
              {stale && (
                <button
                  type="button"
                  className="cr-button"
                  onClick={() => place(at)}
                >
                  Подтвердить место заново
                </button>
              )}
            </form>
          )}
          <Surface
            key={[epoch, scene.generation, writable].join("/")}
            enabled={canDraw}
            color={color}
            writing={writing}
            place={place}
            draw={submit}
          >
            {scene.marks.map((mark) => (
              <Drawing key={mark.id} mark={mark} id={mark.id} />
            ))}
            <g opacity={0.55}>
              {queue.map(
                (mark) =>
                  writable &&
                  mark.epoch === epoch &&
                  mark.generation === scene.generation &&
                  mark.kind === "stroke" && (
                    <Drawing key={mark.request_id} mark={mark} />
                  ),
              )}
              {writable &&
                writing &&
                !stale &&
                (text.trim() ? (
                  <Drawing
                    mark={{
                      kind: "text",
                      payload: { at, color, text: text.trim() },
                    }}
                  />
                ) : (
                  <circle cx={at[0]} cy={at[1]} r="10" fill={inks[color]} />
                ))}
            </g>
          </Surface>
          {writable && (
            <div className="cr-between cr-muted">
              <span>
                {writing
                  ? stale
                    ? "Доска обновилась. Выберите место для текста заново."
                    : "Нажмите на доску, чтобы выбрать место для текста."
                  : "Рисуйте пальцем, мышью или пером."}
              </span>
              <span role="status">
                {busy
                  ? connected
                    ? "Сохраняем…"
                    : "Есть несохранённые изменения"
                  : !connected || issue
                    ? ""
                    : text.trim()
                      ? "Надпись ещё не добавлена"
                      : "Сохранено"}
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
