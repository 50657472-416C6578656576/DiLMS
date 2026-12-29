import { Trash2 } from 'lucide-react';
import { api, collect, read, withKey } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Empty, Form, Remote, statusName } from '../../../shared/ui';
import { toast } from '../../../shared/ui/toast';
import type { Lesson, People, TeacherLesson } from '../api';

export type LoadArchived = (signal: AbortSignal) => Promise<People>;

function when(lesson: Lesson, zone: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(lesson.start));
}

export function MoveToTrash({
  lesson,
  compact = false,
  onDeleted,
  dirty,
  studentName,
}: {
  lesson: TeacherLesson;
  dirty?: boolean;
  compact?: boolean;
  onDeleted?: () => void;
  studentName?: string | undefined;
}) {
  const title = lesson.title.trim() || 'Без темы';
  const zone = useAccount().timezone;
  return (
    <Form
      label={compact ? <Trash2 size={16} aria-label={'В корзину · ' + title} /> : 'В корзину'}
      version={lesson.version}
      confirm={[
        'Переместить занятие «' + title + '» в корзину?',
        [studentName, when(lesson, zone), statusName(lesson.status)].filter(Boolean).join(' · '),
        'Из расписания исчезнет только эта встреча. Её можно будет восстановить из корзины.',
        lesson.published && 'Ученик больше не увидит занятие в календаре.',
        lesson.status === 'completed' && 'Если занятие было списано, оно вернётся на баланс ученика.',
        dirty && 'Несохранённые изменения встречи будут потеряны.',
      ]
        .filter(Boolean)
        .join('\n')}
      secondary
      run={async () => {
        await api.DELETE('/api/v2/lessons/{lesson_id}', {
          params: { path: { lesson_id: lesson.id }, query: { expected_version: lesson.version } },
        });
        onDeleted?.();
        toast('Занятие перемещено в корзину');
      }}
    />
  );
}

function TrashRow({
  item,
  zone,
  active,
  archived,
}: {
  item: Lesson;
  zone: string;
  active: string | undefined;
  archived: string | undefined;
}) {
  const title = item.title.trim() || 'Без темы';
  const date = when(item, zone);
  const visibility =
    'published' in item && item.published
      ? 'Ученик снова увидит урок.'
      : 'Урок останется скрытым от ученика.';
  return (
    <div className="row">
      <div>
        <h3>{title}</h3>
        <small>
          {archived ?? active ?? 'Ученик недоступен'} · {date} · {statusName(item.status)}
        </small>
        {archived ? (
          <small>
            Сначала <a href={'#student/' + item.student_id}>восстановите профиль ученика</a>.
          </small>
        ) : (
          active && <small>{visibility}</small>
        )}
      </div>
      {active && !archived && 'published' in item && (
        <Form
          secondary
          label="Восстановить"
          version={item.version}
          confirm={[
            'Восстановить занятие «' + title + '»?',
            active + ' · ' + date,
            'Занятие вернётся в календарь со статусом «' + statusName(item.status) + '».',
            visibility,
            item.status === 'completed' &&
              'Если при удалении занятие вернулось на баланс ученика, оно снова спишется.',
          ]
            .filter(Boolean)
            .join('\n')}
          run={async (_, key) => {
            await api.POST('/api/v2/lessons/{lesson_id}/restore', {
              params: { path: { lesson_id: item.id } },
              headers: withKey(key),
              body: { expected_version: item.version },
            });
            toast('Занятие восстановлено');
          }}
        />
      )}
    </div>
  );
}

export function Trash({
  zone,
  people,
  loadArchived,
}: {
  zone: string;
  people: People;
  loadArchived: LoadArchived;
}) {
  const query = useRead(['trash'], (signal) =>
    collect((cursor) =>
      read(api.GET('/api/v2/lessons/trash', { signal, params: { query: cursor ? { cursor } : {} } })),
    ),
  );
  const names = new Map(people.map(({ id, name }) => [id, name]));
  const needArchive = !!query.data?.some((item) => !names.has(item.student_id));
  const archive = useRead(['students', true], loadArchived, undefined, needArchive);
  return (
    <Remote query={query}>
      {(items) => {
        if (!items.length) return <Empty>Корзина пуста</Empty>;
        const rows = (archived: People) => {
          const oldNames = new Map(archived.map(({ id, name }) => [id, name]));
          return items.map((item) => (
            <TrashRow
              key={item.id}
              item={item}
              zone={zone}
              active={names.get(item.student_id)}
              archived={oldNames.get(item.student_id)}
            />
          ));
        };
        return needArchive ? <Remote query={archive}>{rows}</Remote> : rows([]);
      }}
    </Remote>
  );
}
