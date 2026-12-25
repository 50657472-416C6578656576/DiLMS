import { ChevronRight, Files } from "lucide-react";
import { Heading, Message, type SignedIn } from "../studio";
import { Composer } from "./Composer";
import { Connections } from "./Connections";
import { Review } from "./Review";
import { Refresh, stamp, type Summary, useResource } from "./shared";
import "./style.css";

type DraftProps = {
  state: SignedIn;
  segment?: string;
  notify: (message: string) => void;
};

export default function Drafts({ state, segment, notify }: DraftProps) {
  const { teacher, admin } = state.me;
  if (!teacher && !admin) return null;
  if (segment) {
    if (!/^[1-9]\d*$/.test(segment) || !Number.isSafeInteger(Number(segment)))
      return (
        <a className="ui-link" href="#drafts">
          Неверная ссылка. Вернуться к черновикам
        </a>
      );
    return <Review state={state} id={Number(segment)} notify={notify} />;
  }
  return (
    <>
      <Heading title="Материалы из чата" />
      <div className="ui-stack">
        <Queue admin={admin} />
        <Composer admin={admin} />
        <Connections teacher={teacher} />
      </div>
    </>
  );
}

function Queue({ admin }: { admin: boolean }) {
  const { data, loading, error, reload } = useResource<{ drafts: Summary[] }>(
    "drafts",
  );
  const items = data?.drafts.filter((d) => !admin || d.author_role === "admin");
  return (
    <section className="ui-card ui-stack draft-queue">
      <div className="ui-between">
        <h2>
          {admin ? "Мои черновики" : "Черновики"}
          {items?.length ? " · " + items.length : ""}
        </h2>
        <Refresh loading={loading} reload={reload} label="Обновить список" />
      </div>
      <Message error={error} />
      {items &&
        (items.length ? (
          <ul className="draft-list">
            {items.map((d) => (
              <li key={d.id}>
                <a href={"#drafts/" + d.id}>
                  <Files size={21} />
                  <div className="ui-row-body">
                    <strong>{d.title}</strong>
                    <span className="ui-detail">
                      {d.author_role === "admin"
                        ? "Администратор"
                        : "Преподаватель"}{" "}
                      · {stamp(d.created_at)} ·{" "}
                      {d.mode === "homework" ? "Домашняя работа" : "Урок"} ·
                      Блоков {d.count}
                    </span>
                  </div>
                  <ChevronRight size={18} />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ui-sub draft-empty">
            {admin
              ? "Здесь появятся ваши подборки, которые ждут проверки преподавателя."
              : "Импортируйте JSON ниже или отправьте материалы через MCP. После проверки их можно добавить в занятие."}
          </p>
        ))}
    </section>
  );
}
