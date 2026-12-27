import { useRef } from "react";
import { api, requestId } from "../api";
import { kinds } from "../classroom/common";
import type { Block, Kind, Lesson, Room } from "../types";

export type Content = Pick<Block, "prompt" | "hint" | "choices" | "skill"> & {
  kind: Exclude<Kind, "file" | "link" | "listening">;
  minutes: number;
  accepted: string[];
};

export type Summary = {
  id: number;
  revision: number;
  title: string;
  category: "lesson" | "exercise";
  folder: string;
  level: string;
  tags: string[];
  minutes: number;
  kinds: Content["kind"][];
};
export type Item = Summary & { blocks: Content[] };
export const levels = ["A1", "A2", "B1", "B2", "C1", "C2"];
export const types = Object.entries(kinds).filter(
  ([id]) => !["link", "file", "listening"].includes(id),
);
export const categories = {
  lesson: "Шаблоны уроков",
  exercise: "Банк заданий",
};

export function lessonRef(lesson: Lesson) {
  return {
    lesson_id: lesson.id,
    material_id: lesson.material_id,
    lesson_revision: lesson.revision,
  };
}

export function itemRef({ id, revision }: Item) {
  return { id, revision };
}
export type Selection = {
  source: (ReturnType<typeof lessonRef> | ReturnType<typeof itemRef>) & {
    indices: number[];
  };
  blocks: Content[];
};

export function fromRoom(room: Room, blockId?: number): Selection {
  const blocks: Content[] = [];
  const indices: number[] = [];
  for (const {
    kind,
    id,
    prompt,
    hint,
    minutes,
    skill,
    accepted,
    choices,
  } of room.blocks) {
    if (
      kind === "link" ||
      kind === "file" ||
      kind === "listening" ||
      (blockId !== undefined && blockId !== id)
    )
      continue;
    blocks.push({
      kind,
      prompt,
      hint,
      minutes: minutes ?? 0,
      ...(skill ? { skill } : {}),
      accepted: accepted ?? [],
      choices,
    });
    indices.push(id);
  }
  return { source: { ...lessonRef(room.lesson), indices }, blocks };
}

export function useWrite() {
  const last = useRef<{ key: string; id: string } | null>(null);
  return async (action: "save" | "apply" | "delete", payload: object) => {
    const key = JSON.stringify([action, payload]);
    // A response can get lost after the server commits the change.
    if (last.current?.key !== key) last.current = { key, id: requestId() };
    await api("library/" + action, { ...payload, request_id: last.current.id });
  };
}
