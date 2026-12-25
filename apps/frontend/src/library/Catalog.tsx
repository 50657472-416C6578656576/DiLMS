import { useState } from "react";
import { BookOpen, ChevronRight, Shapes } from "lucide-react";
import { kinds } from "../classroom/common";
import { Refresh } from "../drafts/shared";
import { Blank, Message } from "../studio";
import { categories, levels, types, type Summary } from "./shared";

type Props = {
  items?: Summary[];
  error: string;
  loading: boolean;
  reload: () => void;
  choose: (id: number) => void;
};

function options(values: string[]) {
  return [...new Set(values.filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ru"))
    .map((value) => <option key={value}>{value}</option>);
}

export function Catalog({ items, error, loading, reload, choose }: Props) {
  const [query, search] = useState("");
  const [category, selectCategory] = useState("");
  const [level, selectLevel] = useState("");
  const [folder, selectFolder] = useState("");
  const [tag, selectTag] = useState("");
  const [kind, selectKind] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/);
  const matches = items?.filter((item) => {
    const text = [
      item.title,
      item.folder,
      item.level,
      ...item.tags,
      ...item.kinds.map((k) => kinds[k]),
    ]
      .join(" ")
      .toLowerCase();
    return (
      (!category || category === item.category) &&
      (!level || item.level === level) &&
      (!folder || item.folder === folder) &&
      (!tag || item.tags.includes(tag)) &&
      (!kind || item.kinds.some((k) => k === kind)) &&
      words.every((word) => text.includes(word))
    );
  });
  const reset = () => {
    search("");
    selectCategory("");
    selectLevel("");
    selectFolder("");
    selectTag("");
    selectKind("");
  };
  return (
    <>
      <div className="ui-between">
        <h2>Материалы{matches ? " · " + matches.length : ""}</h2>
        <Refresh loading={loading} reload={reload} label="Обновить список" />
      </div>
      <Message error={error} />
      {!!items?.length && (
        <>
          <div className="lib-filter">
            <label>
              Поиск
              <input
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="Название, тема или навык"
              />
            </label>
            <label>
              Раздел
              <select
                value={category}
                onChange={(e) => selectCategory(e.target.value)}
              >
                <option value="">Все материалы</option>
                {Object.entries(categories).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Уровень
              <select
                value={level}
                onChange={(e) => selectLevel(e.target.value)}
              >
                <option value="">Все уровни</option>
                {options(levels)}
              </select>
            </label>
            <label>
              Тип блока
              <select value={kind} onChange={(e) => selectKind(e.target.value)}>
                <option value="">Все типы</option>
                {types.map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Папка
              <select
                value={folder}
                onChange={(e) => selectFolder(e.target.value)}
              >
                <option value="">Все папки</option>
                {options(items.map((i) => i.folder).concat(folder))}
              </select>
            </label>
            <label>
              Тег
              <select value={tag} onChange={(e) => selectTag(e.target.value)}>
                <option value="">Все теги</option>
                {options(items.flatMap((i) => i.tags).concat(tag))}
              </select>
            </label>
          </div>
          {(category || level || folder || tag || kind || query) && (
            <div>
              <button className="ui-link" type="button" onClick={reset}>
                Сбросить фильтры
              </button>
            </div>
          )}
          {!matches?.length && (
            <Blank
              title="Таких материалов нет"
              body="Попробуйте другие фильтры или измените запрос."
            />
          )}
        </>
      )}
      {items && !items.length && (
        <Blank
          title="Библиотека пока пуста"
          body="Создайте задание здесь или выберите блоки в уроке. Сохранённые материалы можно использовать с разными учениками."
        />
      )}
      {!!matches?.length && (
        <ul className="lib-catalog">
          {matches.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => choose(item.id)}>
                {item.category === "lesson" ? <BookOpen /> : <Shapes />}
                <span className="ui-row-body">
                  <strong>{item.title}</strong>
                  <span className="ui-detail">
                    {[
                      item.category === "lesson"
                        ? "Шаблон урока"
                        : "Банк заданий",
                      item.level,
                      item.folder,
                      "Блоков " + item.kinds.length,
                      item.minutes ? item.minutes + " мин" : "",
                      ...item.tags.map((t) => "#" + t),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <ChevronRight />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
