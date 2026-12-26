import { api, read, collect, withKey } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { Form, Remote, Empty } from '../../../shared/ui';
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
                  {item.lesson_id ? (
                    <a href={'#lesson/' + item.lesson_id}>{item.title}</a>
                  ) : (
                    <span>{item.title}</span>
                  )}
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
  const home = useRead(['home'], (signal) => read(api.GET('/api/v2/home', { signal })), 30000);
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
                {item.lesson_id ? <a href={'#lesson/' + item.lesson_id}>{item.title}</a> : item.title}
              </div>
            ))}
        </section>
      )}
    </Remote>
  );
}
