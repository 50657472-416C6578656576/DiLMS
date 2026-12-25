import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  LockKeyhole,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import { api, ApiError } from "../api";
import { ClassConfirm } from "../ClassConfirm";
import { errorText, Message, useStudio } from "../studio";
import "./style.css";

export { SaveForLater } from "./SaveForLater";

type Bookmark = {
  id: number;
  revision?: number;
  key?: string;
  shared?: boolean;
};
type Item = Bookmark & { text: string } & (
    | { kind: "word"; entry_id: number; translation: string }
    | {
        kind: "block" | "fragment";
        block_id: number;
        lesson_id: number;
        title: string;
      }
  );

type Props = { studentId: number; teacher: boolean };
type Result = {
  teacher: boolean;
  bookmarks: Item[];
  unavailable?: { id: number; revision: number }[];
};
const labels = { word: "Слово", block: "Задание", fragment: "Фрагмент" };

export function Bookmarks({ studentId, teacher }: Props) {
  const { notify } = useStudio();
  const path = "bookmarks/" + studentId;
  const [list, setList] = useState<Result>();
  const items = list?.bookmarks;
  const unavailable = teacher ? [] : (list?.unavailable ?? []);
  const [error, setError] = useState("");
  const [changeError, setChangeError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((v) => v + 1);
  useEffect(() => {
    if (busy) return;
    let active = true;
    let pending = false;
    async function read() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const result = await api<Result>(path);
        if (!active) return;
        if (result.teacher !== teacher)
          throw new ApiError(409, "Аккаунт изменился. Обновите страницу.");
        setList(result);
        setError("");
      } catch (e) {
        if (!active) return;
        setList(undefined);
        setError(errorText(e));
      } finally {
        pending = false;
      }
    }
    void read();
    const timer = window.setInterval(read, 5000);
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [path, teacher, busy, version]);

  async function change(row: Bookmark, action: "share" | "remove") {
    if (busy || teacher) return;
    setBusy(true);
    setChangeError("");
    try {
      await api(path + "/" + action, {
        id: row.id,
        revision: row.revision,
        ...(action === "share" && { shared: !row.shared }),
        ...(action === "share" && !row.shared && { key: row.key }),
      });
      notify(
        action === "remove"
          ? "Закладка убрана."
          : row.shared
            ? "Доступ преподавателя отозван."
            : "Преподаватель видит закладку в разделе «На потом».",
      );
    } catch (e) {
      setChangeError(errorText(e));
    } finally {
      setBusy(false);
      refresh();
    }
  }

  function actions(row: Bookmark) {
    return (
      <div className="ui-row">
        <button
          type="button"
          className="ui-btn ui-soft"
          disabled={busy}
          onClick={() => void change(row, "share")}
        >
          {row.shared ? "Отозвать доступ" : "Обсудить с преподавателем"}
        </button>
        <ClassConfirm
          key={row.key + "/" + row.revision}
          className="ui-link"
          question="Убрать закладку?"
          detail="Исходный материал сохранится."
          disabled={busy}
          onConfirm={() => void change(row, "remove")}
        >
          Убрать
        </ClassConfirm>
      </div>
    );
  }

  return (
    <>
      <div className="ui-heading ui-between">
        <div>
          <h1>На потом</h1>
          <p className="ui-sub">
            {teacher
              ? "Здесь только те закладки, которые ученик предложил обсудить."
              : "Закладки видите только вы, пока не предложите обсудить их с преподавателем."}
          </p>
        </div>
        <button
          type="button"
          className="ui-icon"
          aria-label="Обновить закладки"
          title="Обновить закладки"
          disabled={busy}
          onClick={() => {
            setChangeError("");
            refresh();
          }}
        >
          <RefreshCw />
        </button>
      </div>
      <Message error={error || changeError} />
      {!items && !error && <p role="status">Загружаем закладки…</p>}
      {items?.length === 0 && unavailable.length === 0 && (
        <section className="ui-card">
          <h2>
            {teacher ? "Пока нет закладок для обсуждения" : "Пока нет закладок"}
          </h2>
          {!teacher && (
            <p className="ui-sub">
              Нажмите на значок закладки в задании или «На потом» в словаре.
              Чтобы сохранить часть задания, нажмите на маркер рядом с
              закладкой.
            </p>
          )}
        </section>
      )}
      <div className="ui-stack">
        {items?.map((row) => {
          const word = row.kind === "word";
          const href = word
            ? `#vocabulary/${teacher ? studentId : "word"}/${row.entry_id}`
            : `#lesson/${row.lesson_id}/${row.block_id}`;
          return (
            <article className="ui-card bookmark-item" key={row.id}>
              <div className="ui-between">
                <span className="ui-kicker">
                  {labels[row.kind]}
                  {!word && " · " + row.title}
                </span>
                {!teacher && (
                  <span className="ui-row ui-detail">
                    {row.shared ? <MessageCircle /> : <LockKeyhole />}
                    {row.shared ? "Видно преподавателю" : "Только мне"}
                  </span>
                )}
              </div>
              <p className="bookmark-text">
                {row.text}
                {word && row.translation && <span> — {row.translation}</span>}
              </p>
              <div className="ui-between">
                <a className="ui-link" href={href}>
                  {word ? "К слову" : "К заданию"}
                  <ArrowUpRight aria-hidden />
                </a>
                {!teacher && actions(row)}
              </div>
            </article>
          );
        })}
        {unavailable.map((row) => (
          <article className="ui-card bookmark-unavailable" key={row.id}>
            <div className="ui-stack">
              <div>
                <h2>Материал недоступен</h2>
                <p className="ui-sub">
                  Вы предложили обсудить эту закладку. Если материал вернётся в
                  прежнем виде, преподаватель снова увидит её.
                </p>
              </div>
              {actions({ ...row, shared: true })}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
