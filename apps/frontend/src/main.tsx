import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  CalendarDays,
  House,
  Users,
  NotebookPen,
  Settings,
  CheckCircle,
  RefreshCw,
  LockKeyhole,
} from "lucide-react";
import "./style.css";
import { api, ApiError } from "./api";
import { watchRoute } from "./navigation";
import { Illustration } from "./Illustration";
import {
  Brand,
  Message,
  Password,
  Studio,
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
import type { State } from "./types";
const Classroom = lazy(() => import("./Classroom"));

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
function SignIn({
  state,
  page,
  token,
  apply,
  logout,
}: {
  state: State;
  page: string;
  token?: string;
  apply: (s: State) => void;
  logout: () => void;
}) {
  const setup = !state.initialized && page === "setup" && !!token;
  const invite = page === "invite" && !!token && state.initialized;
  const create = setup || invite;
  const { submit, error, busy } = useSubmit(async (form) => {
    const result = await api(setup ? "setup" : invite ? "join" : "login", {
      ...Object.fromEntries(form),
      ...(create ? { token } : {}),
    });
    if (create) enterStudio();
    apply(result);
  });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return (
    <main className="ui-enter">
      <section className="ui-entry-shell">
        <aside className="ui-entry-visual">
          <Brand title={state.studio} />
          <div className="ui-welcome">
            <span lang="en">English studio</span>
            <h1 lang="en">
              One lesson
              <br />
              at a time<span>.</span>
            </h1>
          </div>
          <Illustration mascot={state.mascot} />
        </aside>
        <div className="ui-entry-form">
          <div className="ui-entry-mobile">
            <Brand title={state.studio} />
          </div>
          {!state.initialized && !setup ? (
            <div className="ui-stack">
              <LockKeyhole />
              <h2>Студия готовится к открытию</h2>
              <p>Для первичной настройки откройте личную ссылку владельца.</p>
            </div>
          ) : state.me && invite ? (
            <div className="ui-stack">
              <h2>Приглашение ученика</h2>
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
          ) : (
            <>
              <div className="ui-entry-head">
                <h2>
                  {setup
                    ? "Настройка студии"
                    : invite
                      ? "Ваше приглашение"
                      : "Вход в кабинет"}
                </h2>
                <p>
                  {setup
                    ? "Создайте аккаунт преподавателя."
                    : invite
                      ? "Задайте данные для входа в свой кабинет."
                      : "Введите логин и пароль от своей студии."}
                </p>
              </div>
              <form className="ui-form" onSubmit={submit}>
                {setup && (
                  <>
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
                {create && <Timezone value={zone} />}
                <Message error={error} />
                <button className="ui-btn" disabled={busy} type="submit">
                  {busy
                    ? "Пожалуйста, подождите…"
                    : setup
                      ? "Создать студию"
                      : invite
                        ? "Создать аккаунт"
                        : "Войти"}
                  <ArrowRight />
                </button>
                {invite && (
                  <a href="#today" className="ui-link">
                    Уже есть аккаунт? Войти
                  </a>
                )}
              </form>
              {!create && (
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
  ];
  const current =
    page === "student"
      ? "students"
      : page === "homework"
        ? "work"
        : page === "lesson"
          ? "calendar"
          : page;
  const save = async (path: string, body: object) => {
    try {
      const updated = await api(path, body);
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
        : page === "lesson" || page === "preview"
          ? "Занятие"
          : entries.find((e) => e.id === current)?.label;
    document.title = title ? title + " · " + state.studio : state.studio;
  }, [route, state.studio]);
  const today = dayKey(new Date(clock), state.me.timezone);
  function screen() {
    if (page === "settings") return <Preferences logout={logout} />;
    if (page === "students" && teacher) return <Students />;
    if (page === "student" && teacher)
      return <StudentPage key={route} id={Number(segment)} period={sub} />;
    if (page === "work") return <Work />;
    if (page === "calendar") return <Calendar />;
    if (page === "today" || !page || page === "setup") return <Today />;
    if (page === "lesson" || page === "preview" || page === "homework") {
      const hw =
        page === "homework"
          ? state.tasks.find((t) => t.id === Number(segment))
          : undefined;
      if (page === "homework" && !hw) return <Missing />;
      return (
        <Suspense fallback={<Loading />}>
          <Classroom
            key={route}
            state={state}
            lessonId={hw?.lesson ?? Number(segment)}
            homeworkId={hw?.id}
            preview={page === "preview"}
            onRefresh={refresh}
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
            <nav className="ui-nav" aria-label="Основное меню">
              {entries.map(({ id, label, Icon }) => (
                <a
                  key={id}
                  href={"#" + id}
                  aria-current={current === id ? "page" : undefined}
                >
                  <Icon />
                  <span>{label}</span>
                  {id === "work" && count > 0 && <b>{count}</b>}
                </a>
              ))}
            </nav>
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
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const data = await api("state");
      if (request === generation.current) apply(data);
    } catch (e) {
      if (request === generation.current) setError(errorText(e));
    }
  }, [apply]);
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
      if (!route.startsWith("invite/")) enterStudio();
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
  ) : !state.me || page === "invite" ? (
    <SignIn
      key={route}
      state={state}
      apply={apply}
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
