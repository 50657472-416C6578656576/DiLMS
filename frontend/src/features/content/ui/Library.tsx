import { locale, tr } from '../../../shared/i18n';
import { useState, type ComponentProps } from 'react';
import { api, withKey } from '../../../shared/api/client';
import { useLibrary, type Template as Item } from '../../../shared/api/library';
import { useAccount } from '../../../shared/api/queries';
import { dateLabel } from '../../../shared/lib/time';
import { ContentTable } from './ContentTable';
import { TemplatePreview } from '../../../shared/ui/TemplatePreview';
import { Dialog } from '../../../shared/ui/Dialog';
import { Field, Form, Remote, Empty, kindName, value } from '../../../shared/ui';
import { context, snapshot, type Block, type Teacher } from '../api';
import './selection.css';
import './Library.css';

const categories = { lesson: tr('Урок'), exercise: tr('Упражнение') };
const emptyFilters = { category: '', level: '', folder: '', tag: '', kind: '' };

function metadata(data: FormData) {
  const category: Item['category'] = data.get('category') === 'lesson' ? 'lesson' : 'exercise';
  return {
    title: value(data, 'title').trim(),
    level: value(data, 'level').trim(),
    folder: value(data, 'folder').trim(),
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
        label={tr('Название шаблона')}
        defaultValue={item?.title}
        maxLength={250}
        pattern=".*\S.*"
        required
      />
      <label>
        {tr('Категория')}
        <select name="category" defaultValue={item?.category}>
          <option value="lesson">{tr('Урок')}</option>
          <option value="exercise">{tr('Упражнение')}</option>
        </select>
      </label>
      <Field name="level" defaultValue={item?.level} maxLength={50} />
      <Field name="folder" label={tr('Папка')} defaultValue={item?.folder} maxLength={100} />
      <Field name="tags" label={tr('Метки через запятую')} defaultValue={item?.tags?.join(', ')} />
    </>
  );
}
function BlockSelection({
  blocks,
  copy = false,
  children,
  ...props
}: Pick<ComponentProps<typeof Form>, 'label' | 'version' | 'run' | 'children' | 'commandScope'> & {
  blocks: Pick<Block, 'kind' | 'prompt' | 'minutes' | 'skill'>[];
  copy?: boolean;
}) {
  const [selected, setSelected] = useState<boolean[]>([]);
  const count = selected.filter(Boolean).length;
  const minutes = blocks.reduce((sum, block, i) => sum + (selected[i] ? block.minutes : 0), 0);
  const all = count === blocks.length;
  return (
    <Form
      {...props}
      reset
      replayAfterRefresh
      track={!copy || count > 0}
      disabled={!count || count > 100}
      onDirtyChange={(dirty) => {
        if (!dirty) setSelected([]);
      }}
    >
      {children}
      <fieldset className="content-selection">
        <legend>{tr('Выберите блоки')}</legend>
        {blocks.length > 1 && blocks.length <= 100 && (
          <label>
            <input
              type="checkbox"
              checked={all}
              ref={(input) => {
                if (input) input.indeterminate = count > 0 && !all;
              }}
              onChange={() => setSelected(blocks.map(() => !all))}
            />
            {all ? tr('Снять выбор') : tr('Выбрать всё')}
          </label>
        )}
        {blocks.map((block, index) => (
          <label key={index}>
            <input
              type="checkbox"
              name="index"
              value={index}
              checked={!!selected[index]}
              onChange={() =>
                setSelected(blocks.map((_, i) => (i === index ? !selected[i] : !!selected[i])))
              }
            />
            <span>
              <small>
                {index + 1} · {kindName(block.kind)}
                {block.minutes > 0 && ' · ' + block.minutes + tr(' мин')}
                {block.skill && ' · ' + block.skill}
              </small>
              {block.prompt}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="inline between" aria-live="polite">
        <small>
          {tr('Выбрано блоков · ')}
          {count}
          {tr(' из ')}
          {blocks.length}
        </small>
        {minutes > 0 && (
          <small>
            {tr('Всего · ')}
            {minutes}
            {tr(' мин')}
          </small>
        )}
        {count > 100 && <small>{tr('Выберите не более 100 блоков.')}</small>}
      </div>
    </Form>
  );
}

function Templates({ items, room }: { items: Item[]; room: Teacher | undefined }) {
  const { timezone } = useAccount();
  const lesson = room && tr('«{0}»', room.lesson.title) + ' · ' + dateLabel(room.lesson.start, timezone);
  const [preview, setPreview] = useState<number>();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(emptyFilters);
  const active = Object.values(filters).filter(Boolean).length;
  function filter(
    key: keyof typeof filters,
    label: string,
    all: string,
    values: string[],
    name = (value: string) => value,
  ) {
    const options = [...new Set([...values, filters[key]].filter(Boolean))].sort((a, b) =>
      name(a).localeCompare(name(b), locale),
    );
    return (
      <label>
        {label}
        <select
          value={filters[key]}
          onChange={(event) => setFilters({ ...filters, [key]: event.target.value })}
        >
          <option value="">{all}</option>
          {options.map((value) => (
            <option key={value} value={value}>
              {name(value)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const words = search.toLowerCase().trim().split(/\s+/);
  const matches = new Set(
    items.filter((item) => {
      const { category, level, folder, tag, kind } = filters;
      const text = [
        item.title,
        categories[item.category],
        item.folder,
        item.level,
        ...(item.tags ?? []),
        ...item.blocks.flatMap((block) => [kindName(block.kind), block.skill]),
      ]
        .join(' ')
        .toLowerCase();
      return (
        (!category || category === item.category) &&
        (!level || level === item.level) &&
        (!folder || folder === item.folder) &&
        (!tag || item.tags?.includes(tag)) &&
        (!kind || item.blocks.some((block) => block.kind === kind)) &&
        words.every((word) => text.includes(word))
      );
    }),
  );
  return (
    <>
      <Field
        name="library-search"
        label={tr('Поиск по библиотеке')}
        type="search"
        placeholder={tr('Название, метка, навык или тип блока')}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <details className="library-filters">
        <summary>
          {tr('Фильтры')}
          {active > 0 && ' · ' + active}
        </summary>
        <div>
          {filter(
            'category',
            tr('Раздел'),
            tr('Все материалы'),
            Object.keys(categories),
            (key) => categories[key as Item['category']],
          )}
          {filter(
            'level',
            tr('Уровень'),
            tr('Все уровни'),
            items.map((item) => item.level),
          )}
          {filter(
            'kind',
            tr('Тип блока'),
            tr('Все типы'),
            items.flatMap((item) => item.blocks.map((block) => block.kind)),
            (kind) => kindName(kind) ?? kind,
          )}
          {filter(
            'folder',
            tr('Папка'),
            tr('Все папки'),
            items.map((item) => item.folder),
          )}
          {filter(
            'tag',
            tr('Метка'),
            tr('Все метки'),
            items.flatMap((item) => item.tags ?? []),
          )}
        </div>
      </details>
      <div className="inline between">
        <small aria-live="polite">
          {tr('Найдено шаблонов · ')}
          {matches.size}
          {tr(' из ')}
          {items.length}
        </small>
        {(!!search || active > 0) && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setFilters(emptyFilters);
              setSearch('');
            }}
          >
            {tr('Сбросить фильтры')}
          </button>
        )}
      </div>
      {!matches.size && <Empty>{tr('Шаблоны не найдены. Измените запрос или фильтры.')}</Empty>}
      <div>
        {items.map((item) => {
          const minutes = item.blocks.reduce((sum, block) => sum + block.minutes, 0);
          return (
            <details className="library-template" key={item.id} hidden={!matches.has(item)}>
              <summary>
                {item.title}
                <small>
                  {[
                    categories[item.category],
                    item.level,
                    item.folder,
                    tr('Блоков · ') + item.blocks.length,
                    minutes > 0 && minutes + tr(' мин'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                {!!item.tags?.length && <small>{item.tags.join(', ')}</small>}
              </summary>
              {!item.blocks.length ? (
                <Empty>{tr('В шаблоне нет блоков.')}</Empty>
              ) : (
                <>
                  <button
                    type="button"
                    className="link"
                    aria-haspopup="dialog"
                    onClick={() => setPreview(item.id)}
                  >
                    {tr('Просмотреть материал')}
                  </button>
                  {preview === item.id && (
                    <Dialog wide title={tr('Просмотр материала')} onClose={() => setPreview(undefined)}>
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
                      copy
                      blocks={item.blocks}
                      label={tr('Добавить скрытые копии')}
                      commandScope={[room.lesson.id, room.lesson.material_id, item.id].join('/')}
                      version={[room.lesson.version, room.lesson.material_version, item.version].join(
                        '/',
                      )}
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
                        {tr('Копии появятся в конце урока ')}
                        {lesson}
                        {tr('. Ученику видны только открытые блоки опубликованного урока.')}
                      </small>
                    </BlockSelection>
                  ) : (
                    <ol>
                      {item.blocks.map((block, i) => (
                        <li key={i}>
                          <small>
                            {kindName(block.kind)}
                            {block.minutes > 0 && ' · ' + block.minutes + tr(' мин')}
                          </small>{' '}
                          {block.prompt}
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              )}
              <details>
                <summary>{tr('Параметры шаблона')}</summary>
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
                  label={tr('Удалить шаблон')}
                  version={item.version}
                  confirm={
                    tr('Удалить шаблон «') +
                    item.title +
                    tr('» из библиотеки? Копии в уроках сохранятся.')
                  }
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
          );
        })}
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
        <small>{tr('Для шаблона нужен хотя бы один блок без ссылок, файлов или аудирования.')}</small>
      )}
      {room && !!available.length && (
        <details className="library-save">
          <summary>{tr('Сохранить в библиотеку')}</summary>
          <BlockSelection
            blocks={available}
            commandScope={String(room.lesson.material_id)}
            version={room.lesson.material_version}
            label={tr('Создать шаблон')}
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
            <small>
              {tr(
                'Проверьте, что в блоках нет личных данных. Ответы учеников и заметки в шаблон не попадут.',
              )}
            </small>
            {available.length !== room.blocks.length && (
              <small>{tr('Ссылки, файлы и аудирование нельзя сохранить в шаблон.')}</small>
            )}
          </BlockSelection>
        </details>
      )}
      <Remote query={library}>
        {(items) => (
          <>
            {!items.length ? (
              <Empty>{tr('Сохранённых шаблонов пока нет')}</Empty>
            ) : (
              <Templates items={items} room={room} />
            )}
            <div className="inline">
              <button
                type="button"
                className="link"
                disabled={library.isFetching}
                onClick={() => void library.refetch()}
              >
                {library.isFetching ? tr('Обновляем список…') : tr('Обновить список')}
              </button>
            </div>
          </>
        )}
      </Remote>
    </div>
  );
}
