import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { ProgressPage, PracticePage } from "./ProgressPage";
import { Billing } from "./billing";
import { Notices } from "./Notices";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  CalendarDays,
  House,
  Users,
  NotebookPen,
  MessageCircleMore,
  Files,
  Settings,
  CheckCircle,
  RefreshCw,
  LockKeyhole,
  ShieldCheck,
  School,
} from "lucide-react";
import "./style.css";
import { api, ApiError } from "./api";
import { watchRoute } from "./navigation";
import { Illustration } from "./Illustration";
import { Slogan } from "./Slogan";
import { Panda, type PandaHandle } from "./Panda";
import {
  Brand,
  Heading,
  Message,
  Password,
  Studio,
  StudentName,
  Timezone,
  dayKey,
  errorText,
  useSubmit,
  type DialogData,
  type SignedIn,
} from "./studio";
import {
  Calendar,
  Missing,
  StudentPage,
  Students,
  Today,
  Work,
  workItems,
} from "./Pages";
import { Panel, Settings as Preferences } from "./Forms";
import { AdminAccess, AdminPanel } from "./Admin";
import type { State } from "./types";
const Classroom = lazy(() => import("./Classroom"));
const Library = lazy(() => import("./library"));
const Drafts = lazy(() => import("./drafts"));
const Bookmarks = lazy(() =>
  import("./bookmarks").then((m) => ({ default: m.Bookmarks })),
);
const Vocabulary = lazy(() => import("./vocabulary"));

function Loading() {
  return (
    <div className="ui-center" role="status">
      <img src="/book.svg" width={42} height={42} alt="" />
      Загружаем кабинет…
    </div>
  );
}
function enterStudio() {
  history.replaceState(null, "", location.pathname + "#today");
  window.dispatchEvent(new Event("hashchange"));
}
const signInCopy = {
  setup: {
    title: "Настройка студии",
    hint: "Создайте аккаунт преподавателя.",
    submit: "Создать студию",
  },
  join: {
    title: "Ваше приглашение",
    hint: "Задайте данные для входа в свой кабинет.",
    submit: "Создать аккаунт",
  },
  "admin-setup": {
    title: "Аккаунт администратора",
    hint: "Доступ подтверждён. Задайте логин и пароль для технической панели.",
    submit: "Создать аккаунт администратора",
  },
  login: {
    title: "Вход в кабинет",
    hint: "Введите логин и пароль от своей студии.",
    submit: "Войти",
  },
};

function readToken(token: string) {
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

function SignIn({
  state,
  page,
  token,
  apply,
  refresh,
  logout,
}: {
  state: State;
  page: string;
  token?: string;
  apply: (s: State) => void;
  refresh: () => Promise<boolean>;
  logout: () => void;
}) {
  const setup = !state.initialized && page === "setup";
  const invite = page === "invite" && !!token && state.initialized;
  const admin = !state.admin_initialized && page === "admin-setup";
  const create = setup || invite || admin;
  const action = setup
    ? "setup"
    : invite
      ? "join"
      : admin
        ? "admin-setup"
        : "login";
  const copy = signInCopy[action];
  const { submit, error, busy } = useSubmit(async (form) => {
    const result = await api(action, {
      ...Object.fromEntries(form),
      ...((setup || invite) && token ? { token: readToken(token) } : {}),
    });
    if (create || page === "admin-setup" || page === "setup") enterStudio();
    apply(result);
  });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return (
    <main className="ui-enter">
      <section className="ui-entry-shell">
        <aside className="ui-entry-visual">
          <Brand title={state.studio} />
          {state.slogan && (
            <div className="ui-welcome">
              <span lang="en">English studio</span>
              <Slogan text={state.slogan} />
            </div>
          )}
          <Illustration mascot={state.mascot} />
        </aside>
        <div className="ui-entry-form">
          <div className="ui-entry-mobile">
            <div>
              <Brand title={state.studio} />
              <Slogan text={state.slogan} />
            </div>
            {state.mascot && <Illustration />}
          </div>
          {state.me && (invite || admin) ? (
            <div className="ui-stack">
              <h2>
                {admin ? "Аккаунт администратора" : "Приглашение ученика"}
              </h2>
              <p>
                Вы вошли как <strong>{state.me.name}</strong>. Для создания
                нового аккаунта выйдите или откройте приглашение в другом
                браузере.
              </p>
              <button className="ui-btn" type="button" onClick={logout}>
                Выйти и продолжить
              </button>
              <a className="ui-link" href="#today">
                Вернуться в кабинет
              </a>
            </div>
          ) : admin && !state.admin_setup?.approved ? (
            <AdminAccess
              request={state.admin_setup}
              apply={apply}
              refresh={refresh}
            />
          ) : (
            <>
              <div className="ui-entry-head">
                <h2>{copy.title}</h2>
                <p>{copy.hint}</p>
                {admin && state.admin_setup?.expires_at && (
                  <p className="ui-sub">
                    Завершите регистрацию до{" "}
                    {new Date(state.admin_setup.expires_at).toLocaleString(
                      "ru-RU",
                      {
                        dateStyle: "medium",
                        timeStyle: "short",
                      },
                    )}
                    .
                  </p>
                )}
              </div>
              <form
                className="ui-form"
                onSubmit={submit}
                key={create ? page : "login"}
              >
                {setup && (
                  <>
                    {!token && (
                      <label>
                        Код настройки
                        <input
                          name="token"
                          type="password"
                          required
                          maxLength={256}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <small>
                          Введите код владельца сервера или откройте личную
                          ссылку для преподавателя.
                        </small>
                      </label>
                    )}
                    <label>
                      Название студии
                      <input
                        name="studio"
                        required
                        defaultValue="DiLMS"
                        maxLength={80}
                      />
                    </label>
                    <label>
                      Ваше имя
                      <input
                        name="name"
                        required
                        maxLength={80}
                        autoComplete="name"
                      />
                    </label>
                  </>
                )}
                <label>
                  Логин
                  <input
                    name="username"
                    required
                    minLength={create ? 3 : 1}
                    maxLength={64}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={create ? "Например, alex.english" : ""}
                  />
                  {create && <small>От 3 символов, без пробелов</small>}
                </label>
                <Password create={create} />
                {(setup || invite) && <Timezone value={zone} />}
                <Message error={error} />
                <button className="ui-btn" disabled={busy} type="submit">
                  {busy ? "Пожалуйста, подождите…" : copy.submit}
                  <ArrowRight />
                </button>
                {create && (
                  <a href="#today" className="ui-link">
                    {invite ? "Уже есть аккаунт? Войти" : "Вернуться ко входу"}
                  </a>
                )}
              </form>
              {!create && (!state.initialized || !state.admin_initialized) && (
                <div className="ui-invite-note admin-setup-links">
                  {!state.initialized && (
                    <a className="ui-link" href="#setup">
                      <School />
                      Настроить студию
                    </a>
                  )}
                  {!state.admin_initialized && (
                    <a className="ui-link" href="#admin-setup">
                      <ShieldCheck />
                      Создать аккаунт администратора
                    </a>
                  )}
                </div>
              )}
              {!create && state.initialized && (
                <div className="ui-invite-note">
                  <LockKeyhole size={17} />
                  <span>Впервые здесь? Откройте ссылку от преподавателя.</span>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </main>
  );
}
function Shell({
  state,
  route,
  apply,
  refresh,
  logout,
  notify,
}: {
  state: SignedIn;
  route: string;
  apply: (s: State) => void;
  refresh: () => Promise<void>;
  logout: () => void;
  notify: (message: string) => void;
}) {
  const [page, segment, sub] = route.split("/");
  const [panel, open] = useState<DialogData | null>(null);
  const [clock, tick] = useState(Date.now);
  const teacher = state.me.teacher;
  const panda = useRef<PandaHandle>(null);
  const celebrate = useCallback(() => panda.current?.cheer(), []);
  const count = workItems(state).length;
  const entries = [
    { id: "today", label: "Сегодня", Icon: House },
    ...(teacher ? [{ id: "students", label: "Ученики", Icon: Users }] : []),
    {
      id: "calendar",
      label: teacher ? "Календарь" : "Уроки",
      Icon: CalendarDays,
    },
    {
      id: "work",
      label: teacher ? "Проверка" : "Мои работы",
      Icon: NotebookPen,
    },
    teacher
      ? { id: "drafts", label: "Материалы", Icon: Files }
      : { id: "vocabulary", label: "Словарь", Icon: BookMarked },
  ];
  const current =
    page === "library"
      ? "drafts"
      : page === "student" ||
          (["progress", "vocabulary", "bookmarks"].includes(page) && teacher)
        ? "students"
        : ["homework", "progress", "practice", "bookmarks"].includes(page)
          ? "work"
          : page === "lesson"
            ? "calendar"
            : page;
  // Keep snapshots in order when edits in different fields are saved in quick succession.
  const pendingWrite = useRef(Promise.resolve());
  const save = async (path: string, body: object) => {
    const request = pendingWrite.current.then(() => api(path, body));
    pendingWrite.current = request.then(
      () => {},
      () => {},
    );
    try {
      const updated = await request;
      apply(updated);
      return updated as SignedIn;
    } catch (error) {
      // Keep the open form intact, but load the current data for the next edit.
      if (error instanceof ApiError && error.status === 409) await refresh();
      throw error;
    }
  };
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
    const title =
      page === "settings"
        ? "Настройки"
        : page === "bookmarks"
          ? teacher
            ? "Обсудить"
            : "На потом"
          : page === "vocabulary"
            ? "Словарь"
            : page === "lesson" || page === "preview"
              ? "Занятие"
              : entries.find((e) => e.id === current)?.label;
    document.title = title ? title + " · " + state.studio : state.studio;
  }, [route, state.studio]);
  const today = dayKey(new Date(clock), state.me.timezone);
  function screen() {
    if (page === "settings") return <Preferences logout={logout} />;
    if ((page === "drafts" || page === "library") && teacher)
      return (
        <div className="ui-stack">
          <nav className="ui-row" aria-label="Материалы преподавателя">
            <a
              className={page === "drafts" ? "ui-btn" : "ui-link"}
              aria-current={page === "drafts" ? "page" : undefined}
              href="#drafts"
            >
              Из чата
            </a>
            <a
              className={page === "library" ? "ui-btn" : "ui-link"}
              aria-current={page === "library" ? "page" : undefined}
              href="#library"
            >
              Библиотека
            </a>
          </nav>
          <Suspense fallback={<Loading />}>
            {page === "library" ? (
              <Library />
            ) : (
              <Drafts
                key={route}
                state={state}
                segment={segment}
                notify={notify}
              />
            )}
          </Suspense>
        </div>
      );
    if (page === "progress") {
      const pupil = state.students.find(
        (s) => !s.archived && String(s.id) === segment,
      );
      return pupil ? (
        <ProgressPage key={route} student={pupil} period={sub} />
      ) : (
        <Missing />
      );
    }
    if (
      page === "practice" &&
      !teacher &&
      state.students[0] &&
      !state.students[0].archived
    )
      return <PracticePage student={state.students[0]} />;
    if (page === "billing" && teacher) return <Billing />;
    if (page === "students" && teacher) return <Students />;
    if (page === "bookmarks") {
      const student = teacher
        ? state.students.find((s) => route === "bookmarks/" + s.id)
        : route === "bookmarks"
          ? state.students[0]
          : undefined;
      if (!student || student.archived) return <Missing />;
      return (
        <>
          <a
            className="ui-link ui-back"
            href={teacher ? "#student/" + student.id : "#work"}
          >
            <ArrowLeft />
            {teacher ? <StudentName student={student} /> : "Мои работы"}
          </a>
          <Suspense fallback={<Loading />}>
            <Bookmarks key={route} studentId={student.id} teacher={teacher} />
          </Suspense>
        </>
      );
    }
    if (page === "vocabulary") {
      const quick = !teacher && route === "vocabulary/quick";
      const focusId =
        (teacher || segment === "word") && /^[1-9]\d*$/.test(sub)
          ? Number(sub)
          : undefined;
      const student = teacher
        ? state.students.find(
            (s) =>
              route === "vocabulary/" + s.id + (focusId ? "/" + focusId : ""),
          )
        : route === "vocabulary" ||
            quick ||
            (focusId && route === "vocabulary/word/" + focusId)
          ? state.students[0]
          : undefined;
      if (!student || (!teacher && student.archived)) return <Missing />;
      return (
        <>
          {teacher && (
            <a href={"#student/" + student.id} className="ui-link ui-back">
              <ArrowLeft />К профилю ученика
            </a>
          )}
          <Heading
            title="Словарь"
            kicker={teacher ? <StudentName student={student} /> : undefined}
          />
          <Suspense fallback={<p role="status">Загружаем словарь…</p>}>
            <Vocabulary
              key={route}
              focusId={focusId}
              quick={quick}
              onRequestsChange={refresh}
              studentId={student.id}
              archived={student.archived}
              teacher={teacher}
              lessons={state.lessons.filter((l) => l.student === student.id)}
            />
          </Suspense>
        </>
      );
    }
    if (page === "student" && teacher)
      return <StudentPage key={route} id={Number(segment)} period={sub} />;
    if (page === "work") return <Work />;
    if (page === "calendar") return <Calendar />;
    if (page === "today" || !page || page === "setup") return <Today />;
    if (page === "lesson" || page === "preview" || page === "homework") {
      const hw =
        page === "homework"
          ? state.tasks.find(
              (t) =>
                t.id === Number(segment) ||
                t.previous_ids?.includes(Number(segment)),
            )
          : undefined;
      return (
        <Suspense fallback={<Loading />}>
          <Classroom
            key={route}
            state={state}
            lessonId={page === "homework" ? hw?.lesson : Number(segment)}
            focusBlockId={
              page === "lesson" && /^[1-9]\d*$/.test(sub)
                ? Number(sub)
                : undefined
            }
            homeworkId={page === "homework" ? Number(segment) : undefined}
            preview={page === "preview"}
            onRefresh={refresh}
            onCorrect={
              state.mascot && page !== "preview" ? celebrate : undefined
            }
          />
        </Suspense>
      );
    }
    return <Missing />;
  }
  return (
    <Studio.Provider value={{ state, open, notify, save, refresh, today }}>
      {page !== "preview" && (
        <header className="ui-header">
          <div className="ui-container ui-top">
            <a className="ui-logo" href="#today">
              <Brand title={state.studio} />
            </a>
            <nav
              className="ui-nav"
              aria-label="Основное меню"
              data-today={current === "today" || undefined}
            >
              {entries.map(({ id, label, Icon }) => (
                <a
                  key={id}
                  href={"#" + id}
                  aria-label={id === "drafts" ? "Материалы из чата" : undefined}
                  aria-current={current === id ? "page" : undefined}
                >
                  <Icon />
                  <span>{label}</span>
                  {id === "work" && count > 0 && <b>{count}</b>}
                </a>
              ))}
              {state.mascot && (
                <Panda ref={panda} role={teacher ? "teacher" : "student"} />
              )}
            </nav>
            <div className="ui-account-actions">
              <Notices />
              {!teacher &&
                state.messenger_url &&
                /^https:\/\//i.test(state.messenger_url) && (
                  <a
                    className="ui-icon ui-contact"
                    href={state.messenger_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Написать преподавателю"
                    title="Написать преподавателю"
                  >
                    <MessageCircleMore aria-hidden="true" />
                  </a>
                )}
              <a
                className="ui-account"
                aria-label="Настройки"
                aria-current={page === "settings" ? "page" : undefined}
                href="#settings"
              >
                <span>{state.me.name}</span>
                <Settings />
              </a>
            </div>
          </div>
        </header>
      )}
      <main
        className={
          "ui-container ui-content" + (page === "preview" ? " ui-preview" : "")
        }
      >
        {screen()}
      </main>
      {panel && teacher && <Panel panel={panel} />}
    </Studio.Provider>
  );
}
function App() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [notice, notify] = useState("");
  const [route, setRoute] = useState(location.hash.slice(1) || "today");
  const generation = useRef(0);
  const apply = useCallback((data: State) => {
    generation.current++;
    setState(data);
    setError("");
  }, []);
  const checkState = useCallback(async () => {
    const request = ++generation.current;
    try {
      const data = await api("state");
      if (request !== generation.current) return false;
      apply(data);
      return true;
    } catch (e) {
      if (request === generation.current) setError(errorText(e));
      return false;
    }
  }, [apply]);
  const refresh = useCallback(async () => {
    await checkState();
  }, [checkState]);
  useEffect(() => {
    refresh();
    const stopWatching = watchRoute(() => {
      setRoute(location.hash.slice(1) || "today");
      refresh();
    });
    function focus() {
      if (!document.hidden) refresh();
    }
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    const timer = window.setInterval(focus, 30_000);
    return () => {
      stopWatching();
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
      clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 3600);
    return () => clearTimeout(timer);
  }, [notice]);
  async function logout() {
    try {
      const fresh = await api("logout", {});
      if (!["invite", "setup", "admin-setup"].includes(page)) enterStudio();
      apply(fresh);
      document.title = fresh.studio;
      notify("");
    } catch (e) {
      setError(errorText(e));
    }
  }
  const [page, token] = route.split("/");
  const screen = !state ? (
    error ? null : (
      <Loading />
    )
  ) : state.me?.admin ? (
    <AdminPanel
      key={state.me.id}
      state={state as SignedIn}
      accessLink={
        (page === "setup" && !state.initialized) ||
        (page === "invite" && !!token && state.initialized)
      }
      apply={apply}
      logout={logout}
      notify={notify}
    >
      {page === "drafts" && (
        <Suspense fallback={<Loading />}>
          <Drafts
            key={route}
            state={state as SignedIn}
            segment={token}
            notify={notify}
          />
        </Suspense>
      )}
    </AdminPanel>
  ) : !state.me ||
    (page === "invite" && !!token && state.initialized) ||
    (page === "admin-setup" && !state.admin_initialized) ? (
    <SignIn
      key={route}
      state={state}
      apply={apply}
      refresh={checkState}
      page={page}
      token={token}
      logout={logout}
    />
  ) : (
    <Shell
      key={state.me.id}
      state={state as SignedIn}
      route={route}
      refresh={refresh}
      apply={apply}
      logout={logout}
      notify={notify}
    />
  );
  return (
    <>
      {error && (
        <div className="ui-warning" role="alert">
          {error}
          <button className="ui-link" onClick={refresh}>
            <RefreshCw />
            Обновить
          </button>
        </div>
      )}
      {screen}
      {notice && (
        <div role="status" className="ui-toast">
          <CheckCircle size={18} />
          {notice}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
