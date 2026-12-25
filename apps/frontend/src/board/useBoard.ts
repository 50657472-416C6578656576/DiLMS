import { useEffect, useRef, useState } from "react";
import { api, ApiError, requestId } from "../api";

export type BoardProps = {
  lid: number;
  epoch: number;
  teacher: boolean;
  writable: boolean;
  sync: number;
};
export type Point = [number, number];
export type Ink = "ink" | "green" | "blue" | "red";
export type Mark =
  | { kind: "stroke"; payload: { color: Ink; points: Point[] } }
  | { kind: "text"; payload: { color: Ink; at: Point; text: string } };
type Undo = { kind: "undo"; payload: { target: number } };
type Action = Mark | Undo | { kind: "clear"; payload: Record<string, never> };
type Saved = { id: number; mine: boolean };
type Cursor = { revision: number; generation: number };
type Delta = Cursor & { reset: boolean; changes: (Saved & (Mark | Undo))[] };
type Scene = Cursor & { marks: (Saved & Mark)[] };
type Pending = Action & {
  request_id: string;
  expected_role: "teacher" | "student";
  epoch: number;
  generation: number;
  after: number;
  onSaved?: () => void;
};
type Job = { key: string; after: number; action?: Pending };
type Issue = { kind: "offline" | "denied" | "rejected"; message: string };
type State = { scene?: Scene; queue: Pending[]; issue?: Issue };

function merge(scene: Scene | undefined, delta: Delta): Scene {
  const { revision, generation, reset, changes } = delta;
  if (!reset && !changes.length && scene?.revision === revision) return scene;
  const marks = new Map(
    (reset ? [] : scene?.marks)?.map((item) => [item.id, item]),
  );
  for (const change of changes) {
    if (change.kind === "undo") marks.delete(change.payload.target);
    else marks.set(change.id, change);
  }
  return { revision, generation, marks: [...marks.values()] };
}

export function useBoard({ lid, sync, epoch, writable, teacher }: BoardProps) {
  const [state, setState] = useState<State>({ queue: [] });
  const [job, setJob] = useState<Job>();
  const [attempt, setAttempt] = useState(0);
  const checked = useRef<string>("");
  const key = [epoch, writable, sync, attempt].join("/");
  const { queue, scene, issue } = state;
  const first = queue[0];

  // Serialize reads and writes. Invalidations during a slow request collapse
  // into one follow-up delta without cancelling the request in flight.
  useEffect(() => {
    if (job) return;
    if (
      first &&
      (!writable ||
        first.epoch !== epoch ||
        first.generation !== scene?.generation)
    ) {
      setState((s) => ({
        ...s,
        queue: [],
        issue: {
          kind: "rejected",
          message: "Доску очистили или класс закрыт. Изменения не отправлены.",
        },
      }));
      return;
    }
    if (checked.current === key && (!first || issue?.kind === "offline"))
      return;
    const after =
      first?.kind === "clear" ? first.after : (scene?.revision ?? 0);
    setJob({ key, after, action: first });
  }, [job, key, first, scene, issue, epoch, writable]);

  useEffect(() => {
    if (!job) return;
    let active = true;
    const { after, action, key } = job;
    const path = "room/" + lid + "/board";
    const request = action
      ? api<Delta>(path + "/apply", {
          after,
          request_id: action.request_id,
          expected_role: action.expected_role,
          epoch: action.epoch,
          generation: action.generation,
          kind: action.kind,
          payload: action.payload,
        })
      : api<Delta>(after ? path + "/after/" + after : path);
    request.then(
      (delta) => {
        if (!active) return;
        if (!action) checked.current = key;
        setState((s) => ({
          scene: merge(s.scene, delta),
          queue: action ? s.queue.slice(1) : s.queue,
          issue: !action && s.issue?.kind === "rejected" ? s.issue : undefined,
        }));
        action?.onSaved?.();
        setJob(undefined);
      },
      (error: unknown) => {
        if (!active) return;
        checked.current = key;
        if (
          error instanceof ApiError &&
          [401, 403, 404].includes(error.status)
        ) {
          setState({
            queue: [],
            issue: {
              kind: "denied",
              message: "Доска недоступна. Проверьте доступ к уроку.",
            },
          });
        } else if (
          action &&
          error instanceof ApiError &&
          [400, 409, 413].includes(error.status)
        ) {
          checked.current = "";
          setState((s) => ({
            ...s,
            queue: error.status === 409 ? [] : s.queue.slice(1),
            issue: { kind: "rejected", message: error.message },
          }));
        } else {
          // Keep the original UUID in case the server committed before a disconnect.
          setState((s) => ({
            ...s,
            issue: {
              kind: "offline",
              message: "Нет связи с доской. Повторите синхронизацию.",
            },
          }));
        }
        setJob(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [lid, job]);

  function submit(action: Action, onSaved?: () => void) {
    if (!writable || !scene || issue?.kind === "offline") return;
    const entry: Pending = {
      ...action,
      epoch,
      expected_role: teacher ? "teacher" : "student",
      generation: scene.generation,
      after: scene.revision,
      request_id: requestId(),
      onSaved,
    };
    setState((s) => ({ scene: s.scene, queue: [...s.queue, entry] }));
  }

  return {
    scene,
    queue,
    issue,
    submit,
    retry: () => setAttempt((n) => n + 1),
    dismiss: () => setState((s) => ({ ...s, issue: undefined })),
  };
}
