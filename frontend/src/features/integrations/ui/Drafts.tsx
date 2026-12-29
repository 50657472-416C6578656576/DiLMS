import { useEffect, useRef, useState, type Ref } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, read, withKey, collect, RequestError, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { dateLabel } from '../../../shared/lib/time';
import { Form, value, Problem, Remote, Waiting } from '../../../shared/ui';
import { CopyValue } from './CopyValue';
import { DraftComposer } from './DraftComposer';
import { DraftSelection, confirmDraft } from './DraftSelection';
import './Drafts.css';

type Teacher = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
type Draft = Read<'/api/v2/drafts'>['items'][number];

function describe(item: Draft, zone: string) {
  return [
    item.author_role === 'support'
      ? 'Администратор'
      : item.author_role === 'teacher'
        ? 'Преподаватель'
        : '',
    item.created_at && dateLabel(item.created_at, zone),
    item.mode === 'homework' ? 'Домашняя работа' : 'Урок',
    item.due && 'до ' + item.due.split('-').reverse().join('.'),
    'Блоков ' + item.blocks.length,
  ]
    .filter(Boolean)
    .join(' · ');
}

function focusDraft(row: HTMLDetailsElement | null) {
  if (!row) return;
  row.open = true;
  row.querySelector('summary')?.focus();
}

export function Drafts({
  room,
  importRef,
  draftId = 0,
}: {
  room?: Teacher;
  importRef?: Ref<HTMLDetailsElement>;
  draftId?: number;
}) {
  const { role, timezone } = useAccount();
  const support = role === 'support';
  const teacher = role === 'teacher';
  const lesson = teacher ? room?.lesson : undefined;
  const destination = lesson
    ? `Урок «${lesson.title}» · ${room?.student_name?.trim() || 'Ученик №' + lesson.student_id} · ${new Intl.DateTimeFormat(
        'ru-RU',
        {
          dateStyle: 'short',
          timeStyle: 'short',
          timeZone: timezone,
        },
      ).format(new Date(lesson.start))}`
    : '';
  const [created, setCreated] = useState<number>();
  const [notice, setNotice] = useState<{ message: string; appliedId: number | undefined }>();
  const header = useRef<HTMLHeadingElement>(null);
  const added = useRef<HTMLDetailsElement>(null);
  const drafts = useRead(
    ['drafts'],
    (signal) =>
      collect((cursor) =>
        read(api.GET('/api/v2/drafts', { signal, params: { query: cursor ? { cursor } : {} } })),
      ),
    undefined,
    teacher || support,
  );
  useEffect(() => {
    if (created && added.current) {
      focusDraft(added.current);
      setCreated(undefined);
    }
  }, [created, drafts.data]);
  if (!teacher && !support) return null;
  const compact = !!lesson || !!importRef;
  const composer = (
    <DraftComposer
      key={lesson?.id}
      lessonId={lesson?.id}
      support={support}
      importRef={importRef}
      onCreated={(id) => {
        setNotice(undefined);
        setCreated(id);
      }}
    />
  );
  function done(message: string, appliedId?: number) {
    setNotice({ message, appliedId });
    header.current?.focus();
  }
  return (
    <>
      <section className="paper stack draft-queue">
        <div className="inline between">
          <h2 tabIndex={-1} ref={header}>
            {support ? 'Мои черновики' : 'Предложения'}
          </h2>
          <button
            type="button"
            className="link"
            disabled={drafts.isFetching}
            onClick={() => void drafts.refetch()}
          >
            <RefreshCw size={16} className={drafts.isFetching ? 'spinner' : undefined} />
            Обновить список
          </button>
        </div>
        {compact && composer}
        <Remote key={draftId} query={drafts}>
          {(items) => {
            const available = items.filter(
              (item) =>
                item.state === 'pending' && (!lesson || !item.lesson_id || item.lesson_id === lesson.id),
            );
            const missing =
              draftId > 0 &&
              !drafts.isFetching &&
              !drafts.isError &&
              !available.some((item) => item.id === draftId);
            return (
              <>
                {notice && (
                  <p role="status">
                    {notice.message}
                    {notice.appliedId && (
                      <>
                        {' '}
                        · <a href={'#drafts/' + notice.appliedId}>Открыть применённый черновик</a>
                      </>
                    )}
                  </p>
                )}
                {missing &&
                  (compact ? (
                    <UnavailableDraft />
                  ) : (
                    <DraftHistory draftId={draftId} updatedAt={drafts.dataUpdatedAt} />
                  ))}
                {available.length ? (
                  available.map((item) => (
                    <details
                      key={item.id}
                      ref={item.id === created ? added : item.id === draftId ? focusDraft : undefined}
                    >
                      <summary>
                        {item.title}
                        <small>{describe(item, timezone)}</small>
                      </summary>
                      <DraftReview
                        item={item}
                        teacher={teacher}
                        lesson={lesson}
                        destination={destination}
                        disabled={drafts.isError}
                        done={done}
                      />
                    </details>
                  ))
                ) : (
                  <p>
                    {support
                      ? 'Здесь появятся ваши черновики, которые ждут проверки преподавателя.'
                      : 'Нет новых предложений. Импортируйте JSON из чата или отправьте материалы через MCP.'}
                  </p>
                )}
              </>
            );
          }}
        </Remote>
      </section>
      {!compact && composer}
    </>
  );
}

function UnavailableDraft() {
  return (
    <p role="status">
      Черновик недоступен. <a href="#drafts">К списку</a>
    </p>
  );
}

function DraftHistory({ draftId, updatedAt }: { draftId: number; updatedAt: number }) {
  const { role, timezone } = useAccount();
  const query = useRead(['draft', draftId, updatedAt], (signal) =>
    read(api.GET('/api/v2/drafts/{draft_id}', { signal, params: { path: { draft_id: draftId } } })),
  );
  if (query.isFetching || query.isPending) return <Waiting />;
  if (query.isError) {
    if (query.error instanceof RequestError && query.error.denied) return <UnavailableDraft />;
    return <Problem error={query.error} retry={() => void query.refetch()} />;
  }
  const item = query.data;
  if (
    item.id !== draftId ||
    (role === 'support' && (item.author_role !== 'support' || item.lesson_id || item.material_id))
  )
    return <UnavailableDraft />;
  if (item.state === 'pending') return <p role="status">Очередь изменилась. Обновите список.</p>;
  if (item.state !== 'applied') return <UnavailableDraft />;
  return (
    <details ref={focusDraft}>
      <summary>
        {item.title}
        <small>Черновик применён · {describe(item, timezone)}</small>
      </summary>
      <div className="stack">
        <DraftExport item={item} />
        <DraftSelection item={item} />
        <a href="#drafts">К списку</a>
      </div>
    </details>
  );
}

function DraftExport({ item }: { item: Draft }) {
  return (
    <div className="inline">
      <a href={'#drafts/' + item.id}>Ссылка на черновик</a>
      <CopyValue
        text={JSON.stringify({
          title: item.title,
          blocks: item.blocks,
          mode: item.mode,
          due: item.due,
        })}
        label="Скопировать JSON"
        preview="Показать JSON"
      />
    </div>
  );
}

function DraftReview({
  item,
  teacher,
  lesson,
  destination,
  disabled,
  done,
}: {
  item: Draft;
  teacher: boolean;
  lesson: Teacher['lesson'] | undefined;
  destination: string;
  disabled: boolean;
  done: (message: string, appliedId?: number) => void;
}) {
  return (
    <div className="stack">
      <DraftExport item={item} />
      {lesson ? (
        <Form
          version={[
            item.version,
            lesson.id,
            lesson.version,
            lesson.material_id,
            lesson.material_version,
          ].join('/')}
          label="Применить выбранное"
          disabled={disabled || lesson.status === 'cancelled'}
          confirm={(data) => confirmDraft(data, destination, item.blocks.length)}
          run={async (data, key) => {
            const homework = data.get('mode') === 'homework';
            const result = await read(
              api.POST('/api/v2/drafts/{draft_id}/applications', {
                headers: withKey(key),
                params: { path: { draft_id: item.id } },
                body: {
                  expected_version: item.version,
                  lesson_id: lesson.id,
                  lesson_version: lesson.version,
                  material_id: lesson.material_id,
                  material_version: lesson.material_version,
                  indices: data.getAll('index').map(Number),
                  mode: homework ? 'homework' : 'lesson',
                  due: homework ? value(data, 'due') || null : null,
                },
              }),
            );
            done(
              (homework ? 'Заданий выдано на дом' : 'Добавлено скрытых блоков') + ' · ' + result.created,
              item.id,
            );
          }}
        >
          <p>
            {lesson.status === 'cancelled'
              ? 'Встреча отменена. Добавить задания нельзя.'
              : `${destination}. Проверьте вопросы и ключи.`}
          </p>
          <DraftSelection item={item} published={lesson.published} />
        </Form>
      ) : (
        <>
          {teacher ? (
            <p>
              {item.lesson_id ? (
                <a href={'#lesson/' + item.lesson_id}>Перейти к уроку</a>
              ) : (
                <a href="#calendar">Выбрать урок в календаре</a>
              )}
              . В уроке откройте «Предложения», выберите задания и подтвердите добавление.
            </p>
          ) : (
            <p>Преподаватель проверит материалы и выберет урок. Ученики не видят черновик.</p>
          )}
          <DraftSelection item={item} />
        </>
      )}
      <div className="inline between">
        <button
          type="button"
          className="link"
          onClick={(event) => {
            const details = event.currentTarget.closest('details');
            if (details) {
              details.open = false;
              details.querySelector('summary')?.focus();
            }
          }}
        >
          К списку
        </button>
        <Form
          label="Отклонить"
          secondary
          disabled={disabled}
          confirm={`Удалить предложение «${item.title}»? Оно исчезнет из очереди. Восстановить его будет нельзя.`}
          run={async () => {
            await api.DELETE('/api/v2/drafts/{draft_id}', {
              params: {
                path: { draft_id: item.id },
                query: { expected_version: item.version },
              },
            });
            done('Черновик удалён.');
          }}
        />
      </div>
    </div>
  );
}
