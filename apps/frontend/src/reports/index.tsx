import { useEffect, useState } from "react";
import { Eye, LockKeyhole } from "lucide-react";
import { api, ApiError } from "../api";
import { useUnsavedChanges } from "../navigation";
import { errorText, Message, useStudio } from "../studio";
import type { Student } from "../types";
import "./style.css";

const sections = [
  ["achievements", "Достижения", "Что уже получается самостоятельно?"],
  ["recommendations", "Рекомендации", "Что и как стоит повторить?"],
  ["goals", "Цели на следующий месяц", "Чему научимся к концу месяца?"],
] as const;
type Content = Record<(typeof sections)[number][0], string>;
type Publication = { published: Content | null };
type Editing = Publication & { draft: Content; revision: number };
const messages = {
  save: "Черновик сохранён",
  publish: "Отчёт опубликован",
  withdraw: "Отчёт отозван",
};

function Text({ content }: { content: Content }) {
  return (
    <div className="report-text">
      {sections.map(([key, title]) => (
        <div key={key}>
          <h3>{title}</h3>
          <p>{content[key].trim()}</p>
        </div>
      ))}
    </div>
  );
}

function Editor({ path, initial }: { path: string; initial: Editing }) {
  const { notify, refresh } = useStudio();
  const [report, setReport] = useState(initial);
  const [draft, setDraft] = useState(initial.draft);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const { published, revision } = report;
  const dirty = sections.some(([key]) => draft[key] !== report.draft[key]);
  const complete = sections.every(([key]) => draft[key].trim());
  const visible = sections.every(
    ([key]) => draft[key].trim() === published?.[key],
  );
  useUnsavedChanges(!denied && (dirty || busy));

  async function submit(action: keyof typeof messages) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api<Editing>(
        path + "/" + action,
        action === "withdraw" ? { revision } : { revision, draft },
      );
      setReport(saved);
      // Withdrawing the public copy must not discard unsaved typing.
      if (action !== "withdraw") setDraft(saved.draft);
      setPreview(false);
      notify(messages[action]);
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        [401, 403, 404].includes(reason.status)
      ) {
        setDenied(true);
        void refresh();
      }
      setError(
        reason instanceof ApiError && reason.status === 409
          ? "Отчёт уже изменился. Скопируйте свои правки и обновите страницу."
          : errorText(reason),
      );
    } finally {
      setBusy(false);
    }
  }

  if (denied) return <Message error={error} />;
  return (
    <div className="ui-form">
      {preview ? (
        <>
          <p className="ui-sub">Так ученик увидит отчёт после публикации.</p>
          <Text content={draft} />
          <div className="ui-row report-actions">
            <button
              type="button"
              className="ui-btn ui-soft"
              disabled={busy}
              onClick={() => setPreview(false)}
            >
              Вернуться к правкам
            </button>
            <button
              type="button"
              className="ui-btn"
              disabled={busy}
              onClick={() => submit("publish")}
            >
              Опубликовать отчёт
            </button>
          </div>
        </>
      ) : (
        <>
          {published ? (
            <div className="ui-between">
              <span className="ui-sub">
                {visible
                  ? "Ученик видит эту версию."
                  : "Ученик видит предыдущую версию."}
              </span>
              <button
                type="button"
                className="ui-link"
                disabled={busy}
                onClick={() => submit("withdraw")}
              >
                Отозвать отчёт
              </button>
            </div>
          ) : (
            <p className="ui-row ui-sub">
              <LockKeyhole aria-hidden /> Черновик виден только вам.
            </p>
          )}
          {published && !visible && (
            <details className="report-previous">
              <summary>Что сейчас видит ученик</summary>
              <Text content={published} />
            </details>
          )}
          <div className="report-fields">
            {sections.map(([key, title, hint]) => (
              <label key={key}>
                {title}
                <textarea
                  disabled={busy}
                  rows={4}
                  maxLength={3000}
                  placeholder={hint}
                  value={draft[key]}
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value })
                  }
                />
              </label>
            ))}
          </div>
          {!complete && (
            <small>Для публикации заполните все три раздела.</small>
          )}
          <div className="ui-row report-actions">
            <button
              type="button"
              className="ui-btn ui-soft"
              disabled={busy || !dirty}
              onClick={() => submit("save")}
            >
              Сохранить черновик
            </button>
            <button
              type="button"
              className="ui-btn"
              disabled={busy || !complete || visible}
              onClick={() => setPreview(true)}
            >
              <Eye aria-hidden /> Предпросмотр
            </button>
          </div>
        </>
      )}
      <Message error={error} />
    </div>
  );
}

function Report({ path }: { path: string }) {
  const { state } = useStudio();
  const [report, setReport] = useState<Publication | Editing>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  // Follow the pupil's dashboard refreshes without resetting an open teacher editor.
  const pupilState = state.me.teacher ? null : state;
  useEffect(() => {
    let active = true;
    api<Publication | Editing>(path).then(
      (data) => {
        if (!active) return;
        setReport(data);
        setError("");
      },
      (reason) => {
        if (!active) return;
        setReport(undefined);
        setError(errorText(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [path, pupilState, retry]);

  if (error)
    return (
      <div className="ui-between">
        <Message error={error} />
        <button
          type="button"
          className="ui-link"
          onClick={() => setRetry(retry + 1)}
        >
          Повторить
        </button>
      </div>
    );
  if (!report) return <p role="status">Загружаем отчёт…</p>;
  if (state.me.teacher && "draft" in report)
    return <Editor path={path} initial={report} />;
  return report.published ? (
    <Text content={report.published} />
  ) : (
    <p className="ui-sub">Отчёт за этот месяц пока не опубликован.</p>
  );
}

export function MonthlyReport({
  student,
  month,
}: {
  student: Student;
  month: string;
}) {
  const path = "reports/" + student.id + "/" + month;
  return (
    <section className="ui-card ui-stack" aria-label="Отчёт за месяц">
      <h2>Отчёт за месяц</h2>
      <Report key={path} path={path} />
    </section>
  );
}
