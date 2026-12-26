import { useCallback, useRef } from "react";
import { api, ApiError } from "../api";
import { Answer, Attempts, type DraftProps } from "../classroom/Answer";
import type { Command, Load } from "../classroom/common";
import type { Block, Room } from "../types";
import type { AdaptiveRow, Step } from "./types";

export { Configure } from "./Configure";
export type { AdaptiveConfig, AdaptiveRow } from "./types";

type Props = Pick<DraftProps, "block" | "load" | "recover"> & {
  room: Room;
  zone: string;
  teacher: boolean;
  preview: boolean;
};

// Adapt one question to the existing draft editor. Its version, value and
// history are entirely separate from the original homework submission.
function asBlock(block: Block, row: AdaptiveRow, step: Step): Block {
  const done = step.step <= row.completed;
  const last = step.attempts.at(-1);
  return {
    ...block,
    ...step,
    has_hint: step.hint_shown,
    value: done ? (last?.value ?? "") : row.value,
    status: done ? "correct" : last ? "incorrect" : "draft",
    version: row.version,
    adaptive: null,
  };
}

function project(
  room: Room,
  id: number,
  index: number,
  updated?: AdaptiveRow,
): Room {
  const block = room.blocks.find((b) => b.id === id);
  const row = updated ?? block?.adaptive;
  const step = row?.steps.find((s) => s.step === index);
  return {
    ...room,
    blocks: block && row && step ? [asBlock(block, row, step)] : [],
  };
}

function Current({
  room,
  block,
  load,
  recover,
  row,
  step,
}: Props & { row: AdaptiveRow; step: Step }) {
  const latest = useRef(room);
  latest.current = room;
  const lid = room.lesson.id;
  const id = block.id;
  const index = step.step;
  const reload = useCallback<Load>(async () => {
    const remote = await load();
    return remote && project(remote, id, index);
  }, [load, id, index]);
  // Keep the command stable during room polling so a pending keystroke survives.
  const command = useCallback<Command>(
    async (action, data) => {
      try {
        const updated = await api<AdaptiveRow>(`adaptive/${lid}/${action}`, {
          ...data,
          id,
          step: index,
        });
        if (action === "submit") void load();
        return project(latest.current, id, index, updated);
      } catch (e) {
        if (
          action === "submit" ||
          (e instanceof ApiError && [401, 403, 404].includes(e.status))
        )
          void load();
        throw e;
      }
    },
    [lid, id, index, load],
  );
  return (
    <div className="cr-stack">
      <h2>
        Пример {index} из {row.total}
      </h2>
      <p className="cr-copy cr-phrase">{step.prompt}</p>
      <Answer
        block={asBlock(block, row, step)}
        command={command}
        load={reload}
        recover={recover}
      />
      {!!step.attempts.length && (
        <span className="cr-muted" role="status">
          В последней попытке была ошибка. Попробуйте ещё раз.
        </span>
      )}
    </div>
  );
}

export function Extension(props: Props) {
  const { block, teacher, preview, room, load, zone } = props;
  const row = block.adaptive;
  const first = block.attempts.find((a) => a.homework);
  if (!row) {
    return teacher &&
      !preview &&
      block.homework &&
      (block.kind === "gap" || block.kind === "choice") &&
      first?.correct === false ? (
      <small className="cr-muted">
        Для этого задания закрепление не настроено.
      </small>
    ) : null;
  }
  const edit = teacher && !preview;
  const current = row.pending ? row.steps[row.completed] : undefined;
  const completed = row.steps.slice(0, row.completed);
  const independent = completed.filter((s) => s.attempts[0]?.correct).length;
  const started = row.pending || row.completed > 0;
  if (!started && !edit && !row.explanation) return null;
  async function comment(data: object) {
    try {
      await api(`adaptive/${room.lesson.id}/comment`, data);
    } finally {
      void load();
    }
  }
  return (
    <div role="group" aria-label="Закрепление" className="cr-stack">
      {edit && (
        <details className="cr-key">
          <summary>Закрепление · {row.total} примера · Только мне</summary>
          <div className="cr-stack cr-close-stack">
            <p className="cr-copy">Объяснение · {row.explanation}</p>
            {row.steps.map((step) => (
              <div key={step.step}>
                <b>Пример {step.step}</b>
                <p className="cr-copy">{step.prompt}</p>
                {!!step.choices.length && <p>{step.choices.join(" · ")}</p>}
                <p className="cr-copy">Ключ · {step.accepted?.join(" / ")}</p>
                {step.hint && (
                  <p className="cr-copy">Подсказка · {step.hint}</p>
                )}
              </div>
            ))}
            {row.warmup && (
              <div>
                <b>На следующем уроке</b>
                <p className="cr-copy">{row.warmup.prompt}</p>
                <p className="cr-copy">
                  Ключ · {row.warmup.accepted.join(" / ")}
                </p>
              </div>
            )}
          </div>
        </details>
      )}
      {!edit && row.explanation && (
        <p className="cr-alert cr-copy">
          <b>Объяснение. </b>
          {row.explanation}
        </p>
      )}
      {started && (
        <>
          <hr className="cr-divider" />
          <div className="cr-between" role="status">
            <strong>
              {row.pending ? "Закрепление" : "Закрепление завершено"}
            </strong>
            <span className="cr-pill">
              {row.completed} из {row.total}
            </span>
          </div>
          {!!completed.length && (
            <small className="cr-muted">
              С первой попытки · {independent} из {completed.length}
            </small>
          )}
          {current && (
            <>
              {teacher || preview ? (
                <div>
                  <strong>
                    Пример {current.step} из {row.total}
                  </strong>
                  <p className="cr-copy">{current.prompt}</p>
                  {!!current.choices.length && (
                    <p>{current.choices.join(" · ")}</p>
                  )}
                  {current.hint_shown && (
                    <p className="cr-hint cr-copy">
                      Подсказка · {current.hint}
                    </p>
                  )}
                </div>
              ) : (
                <Current
                  key={current.step}
                  {...props}
                  row={row}
                  step={current}
                />
              )}
            </>
          )}
          {row.steps
            .filter((step) => step.attempts.length)
            .map((step) => (
              <div
                key={step.step}
                role="group"
                aria-label={"История примера " + step.step}
              >
                {current?.step !== step.step && (
                  <p className="cr-copy">
                    <b>Пример {step.step} · </b>
                    {step.prompt}
                  </p>
                )}
                <Attempts
                  block={asBlock(block, row, step)}
                  zone={zone}
                  recover={props.recover}
                  onComment={edit ? comment : undefined}
                />
              </div>
            ))}
        </>
      )}
    </div>
  );
}
