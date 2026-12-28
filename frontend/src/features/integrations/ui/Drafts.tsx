import type { Ref } from 'react';
import { api, read, withKey, collect, type Read } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { Form, Note, Field, value, Remote, Empty, kindName } from '../../../shared/ui';
import { imported } from '../model/import';

type Teacher = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
export function Drafts({ room, importRef }: { room?: Teacher; importRef?: Ref<HTMLDetailsElement> }) {
  const drafts = useRead(['drafts'], (signal) =>
    collect((cursor) =>
      read(api.GET('/api/v2/drafts', { signal, params: { query: cursor ? { cursor } : {} } })),
    ),
  );
  const lesson = room?.lesson;
  return (
    <section className="paper stack">
      <h2>Предложения</h2>
      <p>Проверьте вопросы и ключи. Выдачу ученику подтверждает преподаватель в нужном уроке.</p>
      <details ref={importRef}>
        <summary>Импортировать из чата</summary>
        <Form
          label="Добавить черновик"
          reset
          run={(data, key) =>
            api.POST('/api/v2/drafts', {
              headers: withKey(key),
              body: { ...imported(value(data, 'draft')), lesson_id: lesson?.id ?? null },
            })
          }
        >
          <Note
            name="draft"
            label="Предложение в формате JSON"
            placeholder='{"title":"Вопрос","blocks":[{"kind":"open","prompt":"How was your day?"}]}'
            required
          />
        </Form>
      </details>
      <Remote query={drafts}>
        {(items) => {
          const available = items.filter(
            (item) => !lesson || !item.lesson_id || item.lesson_id === lesson.id,
          );
          return available.length ? (
            available.map((item) => (
              <details key={item.id}>
                <summary>
                  {item.title} · {item.blocks.length}
                </summary>
                <div className="stack">
                  {item.blocks.map((block, i) => (
                    <div className="stack" key={i}>
                      <strong>
                        {i + 1} · {kindName(block.kind)}
                      </strong>
                      <p>{block.prompt}</p>
                      {block.choices?.length ? <p>{block.choices.join(' · ')}</p> : null}
                      {block.accepted?.length ? <p>Ключ · {block.accepted.join(' · ')}</p> : null}
                      {block.hint && <p>Подсказка · {block.hint}</p>}
                    </div>
                  ))}
                  {!lesson && item.lesson_id && (
                    <a href={'#lesson/' + item.lesson_id}>Перейти к уроку</a>
                  )}
                  {lesson && (
                    <Form
                      version={item.version + '/' + lesson.material_version}
                      label="Применить выбранное"
                      confirm={'Подтвердить добавление в урок «' + lesson.title + '»?'}
                      run={(data, key) =>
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
                            mode: data.get('mode') === 'homework' ? 'homework' : 'lesson',
                            due: data.get('mode') === 'homework' ? value(data, 'due') || null : null,
                          },
                        })
                      }
                    >
                      {item.blocks.map((block, i) => (
                        <label key={i}>
                          <input type="checkbox" name="index" value={i} />
                          {i + 1}. {block.prompt.slice(0, 90)}
                        </label>
                      ))}
                      <label>
                        Назначение
                        <select name="mode" defaultValue={item.mode}>
                          <option value="lesson">Скрытые блоки урока</option>
                          <option value="homework">Выдать на дом</option>
                        </select>
                      </label>
                      <Field
                        label="Срок домашней работы"
                        name="due"
                        type="date"
                        defaultValue={item.due ?? ''}
                      />
                    </Form>
                  )}
                  <Form
                    label="Отклонить"
                    secondary
                    confirm="Удалить это предложение?"
                    run={() =>
                      api.DELETE('/api/v2/drafts/{draft_id}', {
                        params: {
                          path: { draft_id: item.id },
                          query: { expected_version: item.version },
                        },
                      })
                    }
                  />
                </div>
              </details>
            ))
          ) : (
            <Empty>Нет новых предложений</Empty>
          );
        }}
      </Remote>
    </section>
  );
}
