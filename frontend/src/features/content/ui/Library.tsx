import { useState, type ComponentProps } from 'react';
import { api, withKey } from '../../../shared/api/client';
import { useLibrary, type Template as Item } from '../../../shared/api/library';
import { ContentTable } from './ContentTable';
import { TemplatePreview } from '../../../shared/ui/TemplatePreview';
import { Dialog } from '../../../shared/ui/Dialog';
import { Field, Form, Remote, Empty, kindName, value } from '../../../shared/ui';
import { context, snapshot, type Block, type Teacher } from '../api';
import './selection.css';

function metadata(data: FormData) {
  const category: Item['category'] = data.get('category') === 'lesson' ? 'lesson' : 'exercise';
  return {
    title: value(data, 'title').trim(),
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
      <Field
        name="title"
        label="Название шаблона"
        defaultValue={item?.title}
        pattern=".*\S.*"
        required
      />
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
function BlockSelection({
  blocks,
  children,
  ...props
}: Pick<ComponentProps<typeof Form>, 'label' | 'version' | 'run' | 'children'> & {
  blocks: Pick<Block, 'kind' | 'prompt'>[];
}) {
  const [count, setCount] = useState(0);
  return (
    <Form
      {...props}
      reset
      disabled={!count || count > 100}
      onDirtyChange={(dirty) => {
        if (!dirty) setCount(0);
      }}
    >
      {children}
      <fieldset className="content-selection">
        <legend>Выберите блоки</legend>
        {blocks.map((block, index) => (
          <label key={index}>
            <input
              type="checkbox"
              name="index"
              value={index}
              onChange={(event) =>
                setCount(new FormData(event.currentTarget.form!).getAll('index').length)
              }
            />
            <span>
              <small>
                {index + 1} · {kindName(block.kind)}
              </small>
              {block.prompt}
            </span>
          </label>
        ))}
      </fieldset>
      <small aria-live="polite">
        Выбрано блоков · {count} из {blocks.length}
        {count > 100 && '. Выберите не более 100 блоков.'}
      </small>
    </Form>
  );
}

function Templates({ items, room }: { items: Item[]; room: Teacher | undefined }) {
  const [preview, setPreview] = useState<number>();
  const [search, setSearch] = useState('');
  const words = search.toLowerCase().trim().split(/\s+/);
  const matches = new Set(
    items.filter((item) => {
      const text = [item.title, item.folder, item.level, ...(item.tags ?? [])].join(' ').toLowerCase();
      return words.every((word) => text.includes(word));
    }),
  );
  return (
    <>
      <Field
        name="library-search"
        label="Поиск по библиотеке"
        type="search"
        placeholder="Название, папка, метка или уровень"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {!matches.size && <Empty>Шаблоны не найдены. Измените запрос.</Empty>}
      <div>
        {items.map((item) => (
          <details className="library-template" key={item.id} hidden={!matches.has(item)}>
            <summary>
              {item.title}
              <small>
                {[
                  item.category === 'lesson' ? 'Урок' : 'Упражнение',
                  item.level,
                  item.folder,
                  'Блоков · ' + item.blocks.length,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              {!!item.tags?.length && <small>{item.tags.join(', ')}</small>}
            </summary>
            <button
              type="button"
              className="link"
              aria-haspopup="dialog"
              onClick={() => setPreview(item.id)}
            >
              Просмотреть материал
            </button>
            {preview === item.id && (
              <Dialog title="Просмотр материала" onClose={() => setPreview(undefined)}>
                <strong>{item.title}</strong>
                {item.blocks.map((block, i) => (
                  <section className="paper" key={i}>
                    {block.kind === 'table' ? (
                      <ContentTable prompt={block.prompt} options={block.options ?? []} />
                    ) : (
                      <TemplatePreview block={block} />
                    )}
                  </section>
                ))}
              </Dialog>
            )}
            {room ? (
              <BlockSelection
                blocks={item.blocks}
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
                <small>
                  Копии появятся в этом уроке скрытыми. Ученику видны только открытые блоки
                  опубликованного урока.
                </small>
              </BlockSelection>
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
                showOnEdit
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
        ))}
      </div>
    </>
  );
}

export function Library({ room }: { room?: Teacher }) {
  const library = useLibrary();
  const available =
    room?.blocks.filter((block) => !['link', 'file', 'listening'].includes(block.kind)) ?? [];
  return (
    <div className="stack">
      {room && !!room.blocks.length && !available.length && (
        <small>Для шаблона нужен хотя бы один блок без ссылок, файлов или аудирования.</small>
      )}
      {room && !!available.length && (
        <details>
          <summary>Сохранить в библиотеку</summary>
          <BlockSelection
            blocks={available}
            version={room.lesson.material_version}
            label="Создать шаблон"
            run={(data, key) => {
              const indices = data.getAll('index').map(Number);
              return api.POST('/api/v2/library/items', {
                headers: withKey(key),
                body: {
                  ...metadata(data),
                  material_id: room.lesson.material_id,
                  blocks: available.filter((_, index) => indices.includes(index)).map(snapshot),
                },
              });
            }}
          >
            <Metadata />
            {available.length !== room.blocks.length && (
              <small>Ссылки, файлы и аудирование нельзя сохранить в шаблон.</small>
            )}
          </BlockSelection>
        </details>
      )}
      <Remote query={library}>
        {(items) =>
          !items.length ? (
            <Empty>Сохранённых шаблонов пока нет</Empty>
          ) : (
            <Templates items={items} room={room} />
          )
        }
      </Remote>
    </div>
  );
}
