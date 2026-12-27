import { api, read, collect, withKey, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Form, Remote, Empty } from '../../../shared/ui';

type Notice = Read<'/api/v2/notifications'>['items'][number];

export function useHome() {
  return useRead(['home'], (signal) => read(api.GET('/api/v2/home', { signal })), 30000);
}

function NoticeTitle({ item }: { item: Notice }) {
  const user = useAccount();
  if (item.kind === 'report' && user.role === 'student') {
    const month = item.report_month;
    const target =
      user.student_id && month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
        ? '#progress/' + user.student_id + '/' + month
        : '#progress';
    return <a href={target}>{item.title}</a>;
  }
  if (!item.lesson_id) return <span>{item.title}</span>;
  const target = item.block_id
    ? '#work/' + item.lesson_id + '/' + item.block_id
    : '#lesson/' + item.lesson_id;
  return <a href={target}>{item.title}</a>;
}

export function Inbox() {
  const query = useRead(['notifications'], (signal) =>
    collect((cursor) =>
      read(api.GET('/api/v2/notifications', { signal, params: { query: cursor ? { cursor } : {} } })),
    ),
  );
  return (
    <main className="stack">
      <h1>Уведомления</h1>
      <section className="paper stack">
        <Remote query={query}>
          {(items) =>
            items.length ? (
              items.map((item) => (
                <div key={item.key} className="row">
                  <NoticeTitle item={item} />
                  {!item.read && (
                    <Form
                      secondary
                      label="Прочитано"
                      run={(_, key) =>
                        api.POST('/api/v2/notifications/read', {
                          headers: withKey(key),
                          body: { keys: [item.key] },
                        })
                      }
                    />
                  )}
                </div>
              ))
            ) : (
              <Empty>Новых уведомлений нет</Empty>
            )
          }
        </Remote>
      </section>
    </main>
  );
}
export function Summary() {
  const home = useHome();
  return (
    <Remote query={home}>
      {(data) => (
        <section className="paper stack">
          <div className="inline between">
            <h2>Уведомления · {data.unread}</h2>
            <a href="#inbox">Все уведомления →</a>
          </div>
          {data.notifications
            .filter((item) => !item.read)
            .slice(0, 3)
            .map((item) => (
              <div key={item.key}>
                <NoticeTitle item={item} />
              </div>
            ))}
        </section>
      )}
    </Remote>
  );
}
