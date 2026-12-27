import { api, read, withKey, collect, type Read } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { Field, Form, Remote, Empty, value } from '../../../shared/ui';
import { context, snapshot, type Teacher } from '../api';

type Item = Read<'/api/v2/library/items'>['items'][number];
function metadata(data: FormData) {
  const category: Item['category'] = data.get('category') === 'lesson' ? 'lesson' : 'exercise';
  return {
    title: value(data, 'title'),
    level: value(data, 'level'),
    folder: value(data, 'folder'),
    tags: value(data, 'tags')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    category,
  };
}
function Metadata({ item }: { item?: Item }) {
  return (
    <>
      <Field name="title" label="Название шаблона" defaultValue={item?.title} required />
      <label>
        Категория
        <select name="category" defaultValue={item?.category}>
          <option value="lesson">Урок</option>
          <option value="exercise">Упражнение</option>
        </select>
      </label>
      <Field name="level" defaultValue={item?.level} />
      <Field name="folder" label="Папка" defaultValue={item?.folder} />
      <Field name="tags" label="Метки через запятую" defaultValue={item?.tags?.join(', ')} />
    </>
  );
}
export function Library({ room }: { room?: Teacher }) {
  const library = useRead(['library'], (signal) =>
    collect((cursor) =>
      read(api.GET('/api/v2/library/items', { signal, params: { query: cursor ? { cursor } : {} } })),
    ),
  );
  const selected =
    room?.blocks.filter((block) => !['link', 'file', 'listening'].includes(block.kind)) ?? [];
  return (
    <div className="stack">
      {room && !!selected.length && (
        <details>
          <summary>Сохранить в библиотеку</summary>
          <Form
            version={room.lesson.material_version}
            reset
            label="Создать шаблон"
            run={(data, key) =>
              api.POST('/api/v2/library/items', {
                headers: withKey(key),
                body: {
                  ...metadata(data),
                  material_id: room.lesson.material_id,
                  blocks: selected.filter((block) => data.has('block' + block.id)).map(snapshot),
                },
              })
            }
          >
            <Metadata />
            {selected.map((block) => (
              <label key={block.id}>
                <input type="checkbox" name={'block' + block.id} />
                {block.prompt.slice(0, 90)}
              </label>
            ))}
          </Form>
        </details>
      )}
      <Remote query={library}>
        {(items) =>
          !items.length ? (
            <Empty>Сохранённых шаблонов пока нет</Empty>
          ) : (
            items.map((item) => (
              <details key={item.id}>
                <summary>
                  {item.title} · {item.level} {item.folder}
                </summary>
                {room ? (
                  <Form
                    label="Добавить скрытые копии"
                    version={room.lesson.material_version + '/' + item.version}
                    run={(data, key) =>
                      api.POST('/api/v2/library/copies', {
                        headers: withKey(key),
                        body: {
                          ...context(room),
                          material_id: room.lesson.material_id,
                          item_id: item.id,
                          item_version: item.version,
                          indices: data.getAll('index').map(Number),
                        },
                      })
                    }
                  >
                    {item.blocks.map((block, i) => (
                      <label key={i}>
                        <input type="checkbox" name="index" value={i} />
                        {block.prompt}
                      </label>
                    ))}
                  </Form>
                ) : (
                  <ol>
                    {item.blocks.map((block, i) => (
                      <li key={i}>{block.prompt}</li>
                    ))}
                  </ol>
                )}
                <details>
                  <summary>Параметры шаблона</summary>
                  <Form
                    version={item.version}
                    run={(data) =>
                      api.PATCH('/api/v2/library/items/{item_id}', {
                        params: { path: { item_id: item.id } },
                        body: { expected_version: item.version, ...metadata(data) },
                      })
                    }
                  >
                    <Metadata item={item} />
                  </Form>
                  <Form
                    secondary
                    label="Удалить шаблон"
                    confirm="Удалить шаблон из библиотеки?"
                    run={() =>
                      api.DELETE('/api/v2/library/items/{item_id}', {
                        params: {
                          path: { item_id: item.id },
                          query: { expected_version: item.version },
                        },
                      })
                    }
                  />
                </details>
              </details>
            ))
          )
        }
      </Remote>
    </div>
  );
}
