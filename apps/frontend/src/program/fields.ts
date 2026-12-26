import type { Lesson } from "../types";

export const fields = {
  goals: "Цели урока",
  grammar: "Грамматика",
  vocabulary: "Лексика",
  skills: "Навыки",
  materials: "Материалы",
  outcome: "Ожидаемый результат",
  homework: "План домашней работы",
};

export function snapshot(lesson: Lesson) {
  return {
    id: lesson.id,
    material_id: lesson.material_id,
    revision: lesson.revision,
    outline_version: lesson.outline_version,
    source_title: lesson.title,
  };
}

export function readOutline(form: FormData, suffix = "") {
  return Object.fromEntries(
    Object.keys(fields).flatMap((key) => {
      const value = form.get(key + suffix);
      return typeof value === "string" && value.trim()
        ? [[key, value.trim()]]
        : [];
    }),
  );
}

// Preserve the day number in the studio calendar, clamping short months.
// Two dates can then collide. The server checks all slots before confirmation.
export function copyDate(day: string, month: string) {
  const last = lastDate(month);
  if (!last) return "";
  const proposed = month + "-" + day.slice(-2);
  return proposed > last ? last : proposed;
}

export function lastDate(month: string) {
  if (!/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/.test(month)) return "";
  const [year, part] = month.split("-").map(Number);
  return new Date(Date.UTC(year, part, 0)).toISOString().slice(0, 10);
}
