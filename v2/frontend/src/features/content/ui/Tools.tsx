import { useState } from 'react';
import { api, withKey } from '../../../shared/api/client';
import { Field, Note, Form, Private, value } from '../../../shared/ui';
import { context, snapshot, type Teacher } from '../api';
import { Library } from './Library';
import { Builder } from './Builder';
import { useAccount } from '../../../shared/api/queries';
import { LessonTimer } from './LessonTimer';
export function Publish({ room }: { room: Teacher }) {
  const { lesson } = room;
  const visible = room.blocks.filter((block) => block.visible).map(snapshot);
  return (
    <Form
      label={lesson.published ? 'Снять с публикации' : 'Опубликовать'}
      secondary={lesson.published}
      confirm={
        lesson.published
          ? 'Скрыть материал и задания от ученика?'
          : 'Будет открыто блоков · ' + visible.length + '. Опубликовать урок?'
      }
      run={(_, key) =>
        api.POST('/api/v2/materials/{material_id}/publications', {
          headers: withKey(key),
          params: { path: { material_id: lesson.material_id } },
          body: {
            ...context(room),
            visible_blocks: visible,
            published: !lesson.published,
          },
        })
      }
    />
  );
}
function Notes({
  room,
  field,
}: {
  room: Teacher;
  field: 'continuation' | 'revision' | 'private_note' | 'summary';
}) {
  const { lesson } = room;
  const profile = field === 'revision' || field === 'continuation' ? room.profile_progress[field] : null;
  return (
    <Form
      secondary
      version={JSON.stringify([lesson.material_id, room[field], profile?.version])}
      compare={
        <>
          <p>В уроке · {room[field] || 'Пусто'}</p>
          {profile && <p>В карточке · {profile.value || 'Пусто'}</p>}
        </>
      }
      run={(form) =>
        api.PATCH('/api/v2/lessons/{lesson_id}/notes', {
          params: { path: { lesson_id: lesson.id } },
          body: {
            material_id: lesson.material_id,
            field,
            previous: room[field],
            value: value(form, field),
            ...(profile ? { expected_profile_version: profile.version } : {}),
          },
        })
      }
    >
      <Note name={field} defaultValue={room[field]} />
      {profile && profile.value !== room[field] && (
        <small>В карточке · {profile.value || 'Пусто'}</small>
      )}
    </Form>
  );
}
export function Tools({ room }: { room: Teacher }) {
  const [show, setShow] = useState(false);
  const teacher = useAccount();
  const { lesson } = room;
  return (
    <aside className="stack">
      <LessonTimer key={lesson.id} teacher={teacher.id} lesson={lesson.id} minutes={lesson.duration} />
      <section className="paper stack">
        <details>
          <summary>
            План · {room.blocks.reduce((sum, b) => sum + b.minutes, 0)} из {lesson.duration} мин
          </summary>
          <Form
            version={lesson.material_version}
            run={(data) =>
              api.PATCH('/api/v2/materials/{material_id}', {
                params: { path: { material_id: lesson.material_id } },
                body: {
                  ...context(room),
                  title: value(data, 'title'),
                  outline: value(data, 'outline').split('\n').filter(Boolean),
                },
              })
            }
          >
            <Field name="title" defaultValue={lesson.title} required />
            <Note name="outline" label="План урока" defaultValue={room.outline.join('\n')} />
          </Form>
        </details>
        <details open={!room.blocks.length}>
          <summary>Добавить блок</summary>
          <Builder room={room} />
        </details>
        <button className="link" aria-expanded={show} onClick={() => setShow(!show)}>
          Библиотека
        </button>
        {show && <Library room={room} />}
        <Notes room={room} field="summary" />
      </section>
      <Private>
        <Notes room={room} field="continuation" />
        <Notes room={room} field="revision" />
        <Notes room={room} field="private_note" />
      </Private>
    </aside>
  );
}
