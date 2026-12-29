import { locale, tr } from '../../../shared/i18n';
import { Trash2 } from 'lucide-react';
import { api, collect, read, withKey } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Empty, Form, Remote, statusName } from '../../../shared/ui';
import { toast } from '../../../shared/ui/toast';
import type { Lesson, People, TeacherLesson } from '../api';

export type LoadArchived = (signal: AbortSignal) => Promise<People>;

function when(lesson: Lesson, zone: string) {
  return new Intl.DateTimeFormat(locale, {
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
  const title = lesson.title.trim() || tr('Без темы');
  const zone = useAccount().timezone;
  return (
    <Form
      label={compact ? <Trash2 size={16} aria-label={tr('В корзину · ') + title} /> : tr('В корзину')}
      version={lesson.version}
      confirm={[
        tr('Переместить занятие «') + title + tr('» в корзину?'),
        [studentName, when(lesson, zone), statusName(lesson.status)].filter(Boolean).join(' · '),
        tr('Из расписания исчезнет только эта встреча. Её можно будет восстановить из корзины.'),
        lesson.published && tr('Ученик больше не увидит занятие в календаре.'),
        lesson.status === 'completed' &&
          tr('Если занятие было списано, оно вернётся на баланс ученика.'),
        dirty && tr('Несохранённые изменения встречи будут потеряны.'),
      ]
        .filter(Boolean)
        .join('\n')}
      secondary
      run={async () => {
        await api.DELETE('/api/v2/lessons/{lesson_id}', {
          params: { path: { lesson_id: lesson.id }, query: { expected_version: lesson.version } },
        });
        onDeleted?.();
        toast(tr('Занятие перемещено в корзину'));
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
  const title = item.title.trim() || tr('Без темы');
  const date = when(item, zone);
  const visibility =
    'published' in item && item.published
      ? tr('Ученик снова увидит урок.')
      : tr('Урок останется скрытым от ученика.');
  return (
    <div className="row">
      <div>
        <h3>{title}</h3>
        <small>
          {archived ?? active ?? tr('Ученик недоступен')} · {date} · {statusName(item.status)}
        </small>
        {archived ? (
          <small>
            {tr('Сначала ')}
            <a href={'#student/' + item.student_id}>{tr('восстановите профиль ученика')}</a>.
          </small>
        ) : (
          active && <small>{visibility}</small>
        )}
      </div>
      {active && !archived && 'published' in item && (
        <Form
          secondary
          label={tr('Восстановить')}
          version={item.version}
          confirm={[
            tr('Восстановить занятие «{0}»?', title),
            active + ' · ' + date,
            tr('Занятие вернётся в календарь со статусом «{0}».', statusName(item.status)),
            visibility,
            item.status === 'completed' &&
              tr('Если при удалении занятие вернулось на баланс ученика, оно снова спишется.'),
          ]
            .filter(Boolean)
            .join('\n')}
          run={async (_, key) => {
            await api.POST('/api/v2/lessons/{lesson_id}/restore', {
              params: { path: { lesson_id: item.id } },
              headers: withKey(key),
              body: { expected_version: item.version },
            });
            toast(tr('Занятие восстановлено'));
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
        if (!items.length) return <Empty>{tr('Корзина пуста')}</Empty>;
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
