import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { editorRows, rowFields, type Fields, type RowKind } from "./formats";
import { ListeningPlayer } from "./FormatMaterial";
import { voiceFileMB } from "./voice";
import "./formats.css";

export function ListeningFile({ file }: { file?: string }) {
  const [selected, setSelected] = useState<File>();
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (!selected) return;
    const url = URL.createObjectURL(selected);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [selected]);
  return (
    <>
      <label>
        {file ? "Заменить аудиозапись" : "Аудиозапись"}
        <input
          name="file"
          type="file"
          accept="audio/*,.wav,.mp3,.m4a"
          required={!file}
          onChange={(e) => setSelected(e.target.files?.[0])}
        />
        <small className="cr-muted">
          До 10 минут и {voiceFileMB} МБ. Подойдут WAV или MP3.
          {file && " Если не выбрать файл, останется текущая запись."}
        </small>
      </label>
      {(selected || file) && (
        <ListeningPlayer file={selected ? preview : file} />
      )}
    </>
  );
}

export function FormatEditor({
  kind,
  fields,
  change,
}: {
  kind: RowKind;
  fields: Fields;
  change: (fields: Fields) => void;
}) {
  const rows = editorRows(kind, fields);
  const table = kind === "table";
  const listening = kind === "listening";
  const width = rows[0].length;
  function update(next: string[][]) {
    change(rowFields(kind, next));
  }
  function edit(i: number, j: number, value: string) {
    update(
      rows.map((row, r) =>
        i === r ? row.map((cell, c) => (j === c ? value : cell)) : row,
      ),
    );
  }
  const add = table
    ? "Добавить строку"
    : listening
      ? "Добавить вопрос"
      : "Добавить пару";
  const remove = table
    ? "Удалить строку"
    : listening
      ? "Удалить вопрос"
      : "Удалить пару";
  const labels = listening ? ["Вопрос", "Ответ"] : ["Слева", "Справа"];
  return (
    <div className="cr-format-editor">
      <small>
        {table
          ? "До 6 столбцов и 19 строк под заголовками. В каждой строке заполните хотя бы одну ячейку."
          : listening
            ? "До 8 вопросов. Если подходят несколько ответов, разделите их знаком |, например bus | by bus."
            : "От 2 до 12 пар. Введите верные сочетания. Ученик увидит правый столбец в случайном порядке."}
      </small>
      <div className={table ? "cr-table-scroll" : "cr-questions"}>
        {rows.map((row, i) => (
          <div className={table ? "cr-table-row" : "cr-format-row"} key={i}>
            {row.map((cell, j) => {
              const label = table
                ? i
                  ? `Строка ${i}, столбец ${j + 1}`
                  : `Заголовок ${j + 1}`
                : `${labels[j]} ${i + 1}`;
              return (
                <div key={j} className="cr-format-cell">
                  <label>
                    {(!table || !i) && label}
                    <input
                      aria-label={label}
                      value={cell}
                      required={!table || !i}
                      maxLength={listening ? 500 : 300}
                      onChange={(e) => edit(i, j, e.target.value)}
                    />
                  </label>
                  {table && !i && width > 2 && (
                    <button
                      type="button"
                      aria-label={`Удалить столбец ${j + 1}`}
                      title="Удалить столбец"
                      onClick={() =>
                        update(rows.map((r) => r.filter((_, c) => c !== j)))
                      }
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              );
            })}
            {(!table || i > 0) && rows.length > (listening ? 1 : 2) ? (
              <button
                type="button"
                aria-label={`${remove} ${table ? i : i + 1}`}
                title={remove}
                onClick={() => update(rows.filter((_, r) => i !== r))}
              >
                <X size={16} />
              </button>
            ) : table && rows.length > 2 ? (
              <span className="cr-row-spacer" />
            ) : null}
          </div>
        ))}
      </div>
      <div className="cr-format-actions">
        <button
          type="button"
          disabled={rows.length >= (table ? 20 : listening ? 8 : 12)}
          onClick={() => update([...rows, Array(width).fill("")])}
        >
          <Plus size={16} /> {add}
        </button>
        {table && (
          <button
            type="button"
            disabled={width >= 6}
            onClick={() => update(rows.map((row) => [...row, ""]))}
          >
            <Plus size={16} /> Добавить столбец
          </button>
        )}
      </div>
    </div>
  );
}
