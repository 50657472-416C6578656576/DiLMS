import { useState } from "react";
import { ArrowLeft, BookOpen, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import {
  dayKey,
  dateLabel,
  Heading,
  localTime,
  Message,
  sortedLessons,
  studentOption,
  useSubmit,
  type SignedIn,
} from "../studio";
import {
  Confirmation,
  CopyButton,
  Refresh,
  stamp,
  useResource,
  type Draft,
  type DraftBlock,
} from "./shared";

type Props = { state: SignedIn; notify: (message: string) => void };
const kinds = {
  text: "Текст",
  gap: "Пропуск",
  choice: "Выбор ответа",
  open: "Открытый ответ",
};

export function exportPackage(draft: Draft) {
  const blocks = draft.blocks.map(
    ({ kind, prompt, hint, choices, accepted }) => ({
      kind,
      prompt,
      ...(hint && { hint }),
      ...(choices?.length && { choices }),
      ...(accepted?.length && { accepted }),
    }),
  );
  return JSON.stringify({
    title: draft.title,
    blocks,
    ...(draft.mode === "homework" && { mode: draft.mode }),
    ...(draft.due && { due: draft.due }),
  });
}

export function Review({ state, notify, id }: Props & { id: number }) {
  const { data, error, loading, reload } = useResource<Draft>("drafts/" + id);
  const draft =
    state.me.admin && data?.author_role !== "admin" ? undefined : data;
  return (
    <div className="ui-stack">
      <div className="ui-between">
        <a href="#drafts" className="ui-link">
          <ArrowLeft />
          {state.me.teacher ? "Все черновики" : "Материалы из чата"}
        </a>
        <Refresh loading={loading} reload={reload} label="Обновить черновик" />
      </div>
      <Message
        error={error || (data && !draft ? "Черновик недоступен." : "")}
      />
      {draft && <Inspect draft={draft} state={state} notify={notify} />}
    </div>
  );
}

function Inspect({ draft, state, notify }: Props & { draft: Draft }) {
  const [discard, setDiscard] = useState(false);
  const [mode, setMode] = useState(draft.mode);
  const [selected, setSelected] = useState(() => draft.blocks.map(() => true));
  const editable = state.me.teacher && !draft.applied;
  const homework = mode === "homework";
  const allowed = (b: DraftBlock) => !homework || b.kind !== "text";
  const indices = draft.blocks.flatMap((b, i) =>
    selected[i] && allowed(b) ? [i] : [],
  );
  const all = indices.length === draft.blocks.filter(allowed).length;
  return (
    <section>
      <Heading
        title={draft.title}
        kicker={
          (draft.author_role === "admin"
            ? "От администратора"
            : "От преподавателя") +
          " · " +
          stamp(draft.created_at)
        }
      >
        <CopyButton text={exportPackage(draft)} label="Скопировать JSON" soft />
        {!draft.applied && (
          <button
            type="button"
            className="ui-btn ui-soft"
            onClick={() => setDiscard(true)}
          >
            <Trash2 />
            Удалить черновик
          </button>
        )}
      </Heading>
      <div className="ui-split draft-review">
        <section className="ui-card">
          <div className="ui-between">
            <h2>
              {editable
                ? "Выбрано " + indices.length + " из " + draft.blocks.length
                : "Блоки · " + draft.blocks.length}
            </h2>
            {editable && (
              <button
                className="ui-link"
                type="button"
                onClick={() => setSelected(draft.blocks.map(() => !all))}
              >
                {all ? "Снять выбор" : "Выбрать всё"}
              </button>
            )}
          </div>
          <ol className="draft-list draft-blocks">
            {draft.blocks.map((block, i) => (
              <li key={i}>
                <label className="ui-row ui-check">
                  {editable && (
                    <input
                      type="checkbox"
                      aria-label={"Блок " + (i + 1)}
                      checked={selected[i] && allowed(block)}
                      disabled={!allowed(block)}
                      onChange={() =>
                        setSelected(selected.map((v, k) => (i === k ? !v : v)))
                      }
                    />
                  )}
                  <strong>
                    {i + 1}. {kinds[block.kind]}
                  </strong>
                  {editable && !allowed(block) && (
                    <span className="ui-sub">Только для урока</span>
                  )}
                </label>
                <p className="draft-body">{block.prompt}</p>
                {!!block.choices?.length && (
                  <ul>
                    {block.choices.map((choice, j) => (
                      <li key={j}>{choice}</li>
                    ))}
                  </ul>
                )}
                {!!block.accepted?.length && (
                  <p className="draft-answers">
                    Ответ · {block.accepted.join(" / ")}
                  </p>
                )}
                {block.hint && (
                  <p className="ui-sub">Подсказка · {block.hint}</p>
                )}
              </li>
            ))}
          </ol>
        </section>
        {editable ? (
          <Destination
            state={state}
            notify={notify}
            draft={draft}
            indices={indices}
            mode={mode}
            setMode={setMode}
          />
        ) : (
          <aside className="ui-card ui-stack">
            <h2>
              {draft.applied ? "Черновик применён" : "Передано преподавателю"}
            </h2>
            <p className="ui-sub">
              {draft.applied
                ? "Для повторного использования скопируйте JSON и импортируйте его как новый черновик."
                : "Преподаватель проверит материалы и выберет занятие. Ученики не видят эту подборку."}
            </p>
          </aside>
        )}
      </div>
      {discard && (
        <Confirmation
          title="Удалить черновик?"
          actionLabel="Удалить"
          onClose={() => setDiscard(false)}
          onConfirm={async () => {
            await api("drafts/discard", { id: draft.id });
            location.hash = "drafts";
            notify("Черновик удалён");
          }}
        >
          <p>
            «{draft.title}» исчезнет из очереди. Восстановить черновик будет
            нельзя.
          </p>
        </Confirmation>
      )}
    </section>
  );
}

function Destination({
  state,
  notify,
  draft,
  indices,
  mode,
  setMode,
}: Props & {
  draft: Draft;
  indices: number[];
  mode: Draft["mode"];
  setMode: (mode: Draft["mode"]) => void;
}) {
  const [lessonId, selectLesson] = useState(draft.lesson_id);
  const [materialId, selectMaterial] = useState(draft.material_id);
  const [due, setDue] = useState(draft.due);
  const [confirm, setConfirm] = useState(false);
  const homework = mode === "homework";
  const active = new Set(
    state.students.filter((s) => !s.archived).map((s) => s.id),
  );
  const available = sortedLessons(state.lessons).filter(
    (l) => active.has(l.student) && l.status !== "cancelled" && l.material_id,
  );
  const choices = available.filter((l) => !homework || l.published);
  const target = choices.find(
    (l) => l.id === lessonId && l.material_id === materialId,
  );
  const zone = state.me.timezone;
  function label(l: (typeof choices)[number]) {
    const date = dateLabel(dayKey(l.start, zone), {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return [
      studentOption(state, l.student, l.start),
      date + " " + localTime(l.start, zone),
      l.title,
    ].join(" · ");
  }
  async function send() {
    if (!target)
      throw new ApiError(409, "Занятие изменилось. Выберите его заново.");
    const result = await api<{ lesson_id: number; created: number }>(
      "drafts/apply",
      {
        id: draft.id,
        lesson_id: target.id,
        material_id: target.material_id,
        mode,
        due: homework ? due : "",
        indices,
      },
    );
    location.hash = "lesson/" + result.lesson_id;
    notify("Добавлено блоков · " + result.created);
  }
  const { submit, error, busy, clearError } = useSubmit(async () => {
    if (homework) setConfirm(true);
    else await send();
  });
  return (
    <aside className="ui-card draft-destination">
      <form className="ui-form" onSubmit={submit}>
        <h2>Куда добавить</h2>
        <label>
          Назначение
          <select
            aria-label="Назначение"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as Draft["mode"]);
              clearError();
            }}
          >
            <option value="lesson">Материалы урока</option>
            <option value="homework">Домашняя работа</option>
          </select>
        </label>
        {!available.length ? (
          <div className="ui-stack">
            <p className="ui-sub">
              {active.size
                ? "Сначала создайте занятие в календаре, затем вернитесь к черновику."
                : "Сначала добавьте ученика в разделе «Ученики». В его профиле создайте занятие, затем вернитесь сюда."}
            </p>
            <a
              className="ui-btn ui-soft"
              href={active.size ? "#calendar" : "#students"}
            >
              {active.size ? "Открыть календарь" : "Перейти к ученикам"}
            </a>
          </div>
        ) : (
          <>
            <label>
              Занятие
              <select
                aria-label="Занятие"
                value={target?.id ?? ""}
                required
                disabled={!!draft.lesson_id}
                onChange={(e) => {
                  const lesson = choices.find(
                    (l) => l.id === Number(e.target.value),
                  );
                  selectLesson(lesson?.id ?? null);
                  selectMaterial(lesson?.material_id ?? null);
                  clearError();
                }}
              >
                <option value="" disabled>
                  Выберите занятие
                </option>
                {choices.map((l) => (
                  <option key={l.id} value={l.id}>
                    {label(l)}
                  </option>
                ))}
              </select>
            </label>
            {target && <p className="ui-sub ui-help">{label(target)}</p>}
            {homework &&
            (!choices.length ||
              (lessonId &&
                available.some((l) => l.id === lessonId && !l.published))) ? (
              <p className="ui-sub">
                Для домашней работы опубликуйте занятие в{" "}
                <a className="ui-link" href="#calendar">
                  календаре
                </a>
                .
              </p>
            ) : lessonId && !target ? (
              <Message
                error={
                  draft.lesson_id
                    ? "Привязанное занятие недоступно или его тема изменилась. Скопируйте JSON, чтобы создать новый черновик."
                    : "Занятие изменилось. Выберите его заново."
                }
              />
            ) : null}
          </>
        )}
        {homework && (
          <label>
            Срок сдачи · необязательно
            <input
              type="date"
              name="due"
              min="2000-01-01"
              max="2100-12-31"
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
        )}
        <p className="draft-advice">
          {homework
            ? "Ученик сразу увидит задания. На дом можно отправить только упражнения."
            : "Блоки добавятся в конец урока. Они будут скрыты, пока вы не откроете их ученику."}
        </p>
        {!indices.length ? (
          <p className="ui-sub">Выберите хотя бы один подходящий блок.</p>
        ) : (
          indices.length !== draft.blocks.length && (
            <p className="ui-sub">
              Весь черновик уйдёт из очереди. Чтобы использовать остальные
              блоки, заранее скопируйте JSON.
            </p>
          )
        )}
        <Message error={error} />
        <button
          className="ui-btn"
          type="submit"
          disabled={!target || !indices.length || busy}
        >
          <BookOpen />
          {homework ? "Назначить домашнюю работу" : "Добавить в урок"}
        </button>
      </form>
      {confirm && (
        <Confirmation
          title="Опубликовать домашнюю работу?"
          actionLabel="Опубликовать задания"
          onClose={() => setConfirm(false)}
          onConfirm={send}
        >
          <p>{target ? label(target) : "Занятие недоступно"}</p>
          <p>
            Ученик сразу увидит задания. Количество — {indices.length}.
            {due &&
              " Срок сдачи — " +
                dateLabel(due, {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                }) +
                "."}
          </p>
        </Confirmation>
      )}
    </aside>
  );
}
