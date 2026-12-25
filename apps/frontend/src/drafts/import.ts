import { ApiError } from "../api";

export const MAX_BYTES = 256 * 1024;
export const sizeError =
  "Размер пакета превышает 256 КБ. Разделите его на несколько частей.";

export function promptFor(topic: string, level: string, count: number) {
  if (!topic.trim() || !Number.isInteger(count) || count < 1 || count > 30)
    return "";
  return `Подготовь материалы по английскому языку для уровня ${level}. Тема — ${JSON.stringify(topic.trim())}.
Количество блоков — ${count}. Используй вымышленные ситуации без персональных данных. Не добавляй ссылки или разметку.
Верни только JSON без Markdown и пояснений. Формат пакета — {"title":"Короткое название","blocks":[...]}.
В blocks используй форматы ниже, подставив свои примеры.
{"kind":"text","prompt":"Remember to use the present simple for habits."}
{"kind":"gap","prompt":"She ___ tea every morning. (drink)","accepted":["drinks"]}
{"kind":"choice","prompt":"Choose the past form of go.","choices":["goes","went","going"],"accepted":["went"]}
{"kind":"open","prompt":"Describe your morning routine."}
У gap ровно один пропуск ___, у choice — от 2 до 20 разных вариантов и ровно один правильный ответ из них. Можно добавить к упражнению поле hint с короткой подсказкой на русском без ответа. Не добавляй других полей.`;
}

// Never let pasted JSON set request IDs, lesson targets or publication flags.
// The API performs the full block-by-block schema and content checks.
export function readPackage(raw: string, fallback: string) {
  if (new TextEncoder().encode(raw).length > MAX_BYTES)
    throw new ApiError(400, sizeError);
  let value: unknown;
  try {
    value = JSON.parse(raw.trim());
  } catch {
    throw new ApiError(
      400,
      "Не удалось прочитать JSON. Уберите пояснения и разметку Markdown, проверьте кавычки и запятые.",
    );
  }
  if (!value || typeof value !== "object")
    throw new ApiError(
      400,
      "Вставьте пакет с title и blocks, массив или один блок.",
    );
  const item = "blocks" in value ? (value as Record<string, unknown>) : null;
  if (
    item &&
    Object.keys(item).some(
      (k) => !["title", "blocks", "mode", "due"].includes(k),
    )
  )
    throw new ApiError(
      400,
      "В пакете есть лишние поля. Допустимы только title, blocks, mode и due.",
    );
  const blocks = item ? item.blocks : Array.isArray(value) ? value : [value];
  if (!Array.isArray(blocks) || blocks.length < 1 || blocks.length > 30)
    throw new ApiError(400, "В пакете должно быть от 1 до 30 блоков.");
  const first = blocks[0]?.prompt;
  const title = item
    ? item.title
    : fallback.trim() ||
      (typeof first === "string" &&
        Array.from(first.trim()).slice(0, 100).join("")) ||
      "Подборка упражнений";
  if (typeof title !== "string" || !title.trim() || title.length > 240)
    throw new ApiError(
      400,
      "Укажите название пакета в поле title от 1 до 240 символов.",
    );
  return { title, blocks, mode: item?.mode, due: item?.due };
}
