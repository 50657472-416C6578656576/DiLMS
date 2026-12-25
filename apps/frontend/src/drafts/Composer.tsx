import { useRef, useState } from "react";
import { ClipboardPaste, FileUp, FilePlus2 } from "lucide-react";
import { api } from "../api";
import { Message, useSubmit } from "../studio";
import { MAX_BYTES, promptFor, readPackage, sizeError } from "./import";
import { CopyButton, type Draft } from "./shared";

export function Composer({ admin }: { admin: boolean }) {
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("A2");
  const [count, setCount] = useState("5");
  const prompt = promptFor(topic, level, Number(count));
  return (
    <div className="draft-pair">
      <section className="ui-card ui-form draft-prompt">
        <div>
          <div className="ui-kicker">01 · По желанию</div>
          <h2>Подготовьте запрос</h2>
          <p className="ui-sub">
            Скопируйте промпт в свой чат. Укажите тему без имён и личных данных.
          </p>
        </div>
        <label>
          Тема подборки
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            maxLength={240}
            placeholder="Например, заказ в кафе"
          />
        </label>
        <div className="ui-pair">
          <label>
            Уровень английского
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              {["A1", "A2", "B1", "B2", "C1", "C2"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Количество блоков
            <input
              type="number"
              min={1}
              max={30}
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </label>
        </div>
        {topic.trim() && !prompt && (
          <Message error="Укажите целое число от 1 до 30." />
        )}
        {prompt && (
          <details>
            <summary>Текст промпта</summary>
            <textarea
              aria-label="Текст промпта"
              rows={6}
              readOnly
              value={prompt}
              onFocus={(e) => e.target.select()}
            />
          </details>
        )}
        <CopyButton text={prompt} label="Скопировать промпт" soft />
      </section>
      <ImportForm admin={admin} topic={topic} />
    </div>
  );
}

function ImportForm({ admin, topic }: { admin: boolean; topic: string }) {
  const [raw, setRaw] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<{ payload: string; id: string } | null>(null);
  const { submit, error, busy, clearError } = useSubmit(async () => {
    const draft = readPackage(raw, topic);
    const payload = JSON.stringify(draft);
    // Retrying a POST whose response was lost must not enqueue the same draft twice.
    if (previous.current?.payload !== payload)
      previous.current = { payload, id: crypto.randomUUID() };
    const result = await api<Draft>("drafts/create", {
      request_id: previous.current.id,
      ...draft,
    });
    location.hash = "drafts/" + result.id;
  });
  function update(value: string) {
    setRaw(value);
    setSourceError("");
    clearError();
  }
  async function read(file?: File) {
    setReading(true);
    clearError();
    try {
      if (file && file.size > MAX_BYTES) return setSourceError(sizeError);
      const text = file
        ? await file.text()
        : await navigator.clipboard.readText();
      if (!text.trim())
        return setSourceError(
          file ? "Выбранный файл пуст." : "Буфер обмена пуст.",
        );
      if (new TextEncoder().encode(text).length > MAX_BYTES)
        return setSourceError(sizeError);
      update(text);
    } catch {
      setSourceError(
        file
          ? "Не удалось прочитать файл. Выберите JSON в кодировке UTF-8."
          : "Нет доступа к буферу обмена. Вставьте JSON вручную в поле.",
      );
    } finally {
      setReading(false);
    }
  }
  return (
    <form className="ui-form ui-card draft-import" onSubmit={submit}>
      <div>
        <div className="ui-kicker">02 · Импорт JSON</div>
        <h2>Добавьте ответ из чата</h2>
        <p className="ui-sub">
          {admin
            ? "Черновик попадёт в очередь преподавателя. Назначить урок сможет только он."
            : "Подойдёт пакет, массив или одно упражнение. Ученик не увидит черновик."}
        </p>
      </div>
      <div className="ui-row draft-actions">
        <button
          className="ui-link"
          type="button"
          disabled={busy || reading}
          onClick={() => void read()}
        >
          <ClipboardPaste />
          Вставить из буфера
        </button>
        <button
          className="ui-link"
          type="button"
          disabled={busy || reading}
          onClick={() => input.current?.click()}
        >
          <FileUp />
          Загрузить файл
        </button>
        <input
          hidden
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-label="Файл JSON"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void read(file);
          }}
        />
      </div>
      <label>
        JSON из чата
        <textarea
          name="json"
          aria-label="JSON из чата"
          value={raw}
          onChange={(e) => update(e.target.value)}
          rows={5}
          spellCheck={false}
          disabled={busy || reading}
          placeholder='{"title":"В кафе","blocks":[{"kind":"open","prompt":"Order a coffee."}]}'
        />
        <small>До 30 блоков, не больше 256 КБ. Без имён и личных данных.</small>
      </label>
      <Message error={sourceError || error} />
      <button
        className="ui-btn"
        type="submit"
        disabled={busy || reading || !raw.trim() || !!sourceError}
      >
        <FilePlus2 />
        {busy ? "Сохраняем…" : "Создать черновик"}
      </button>
    </form>
  );
}
