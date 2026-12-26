import { useState, type ReactNode } from 'react';
import { ArrowRight, Plus, UserRound } from 'lucide-react';
import { api, read, withKey } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { go } from '../../../shared/lib/navigation';
import { Field, Zone, Form, value, Note, Private, Remote, Empty } from '../../../shared/ui';
import { Invite } from './Access';
import { fetchCard, listStudents, type Student } from '../api';

type Card = Extract<Student, { archived: boolean }>;
function person(data: FormData) {
  return {
    name: value(data, 'name'),
    timezone: value(data, 'timezone'),
    goal: value(data, 'goal'),
    level: value(data, 'level'),
    interests: value(data, 'interests'),
    preferences: value(data, 'preferences'),
    profession: value(data, 'profession'),
    call_url: value(data, 'call_url'),
  };
}
function StudentFields({ card }: { card?: Card }) {
  return (
    <>
      <Field name="name" defaultValue={card?.name} required />
      <Zone zone={card?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} />
      <Field name="level" defaultValue={card?.level} />
      <Field name="goal" defaultValue={card?.goal} />
      <Field
        name="call_url"
        type="url"
        pattern="https://.*"
        placeholder="https://"
        defaultValue={card?.call_url}
      />
      <details>
        <summary>Чем интересуется ученик</summary>
        <div className="stack">
          <Note name="profession" defaultValue={card?.profession} />
          <Note name="interests" defaultValue={card?.interests} />
          <Note name="preferences" defaultValue={card?.preferences} />
        </div>
      </details>
    </>
  );
}
export function Students() {
  const [archived, setArchived] = useState(false);
  const [term, setTerm] = useState('');
  const students = useRead(['students', archived], (signal) => listStudents(signal, archived));
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Ученики</h1>
        <button className="quiet" onClick={() => setArchived(!archived)}>
          {archived ? 'Все активные' : 'Архив'}
        </button>
      </div>
      <div className="columns">
        <section className="paper stack">
          <Field
            name="filter"
            label={archived ? 'Поиск в архиве' : 'Поиск по имени'}
            type="search"
            value={term}
            onChange={(event) => setTerm(event.currentTarget.value)}
          />
          <Remote query={students}>
            {(items) => {
              const filtered = items.filter((card) =>
                card.name.toLowerCase().includes(term.trim().toLowerCase()),
              );
              return filtered.length ? (
                filtered.map((card) => (
                  <div key={card.id} className="row">
                    <a className="student" href={'#student/' + card.id}>
                      <span className="avatar">
                        <UserRound size={20} />
                      </span>
                      <span>
                        {card.name}
                        <small>
                          {card.level || card.timezone} · {card.linked ? 'Есть доступ' : 'Нет аккаунта'}
                        </small>
                      </span>
                    </a>
                    {archived ? (
                      <Form
                        label="Восстановить"
                        secondary
                        run={() =>
                          api.POST('/api/v2/students/{student_id}/restore', {
                            params: { path: { student_id: card.id } },
                            body: { expected_version: card.version },
                          })
                        }
                      />
                    ) : (
                      <ArrowRight size={18} />
                    )}
                  </div>
                ))
              ) : (
                <Empty>
                  {term
                    ? 'Совпадений нет'
                    : archived
                      ? 'Архив пуст'
                      : 'Добавьте первого ученика и отправьте ему код приглашения.'}
                </Empty>
              );
            }}
          </Remote>
        </section>
        {!archived && (
          <section className="paper stack">
            <h2>Новый ученик</h2>
            <Form
              label={
                <>
                  <Plus size={16} />
                  Добавить ученика
                </>
              }
              reset
              run={async (data, key) => {
                const card = await read(
                  api.POST('/api/v2/students', { body: person(data), headers: withKey(key) }),
                );
                go('student/' + card.id);
              }}
            >
              <StudentFields />
            </Form>
          </section>
        )}
      </div>
    </main>
  );
}
export function StudentPage({ id, children }: { id: number; children: ReactNode }) {
  const card = useRead(['student', id], (signal) => fetchCard(id, signal));
  const params = { path: { student_id: id } };
  return (
    <main className="stack">
      <a href="#students">← Ученики</a>
      <Remote query={card}>
        {(student) => {
          if (!('archived' in student)) return null;
          return (
            <>
              <div className="inline between">
                <div>
                  <h1>{student.name}</h1>
                  <p>{[student.level, student.timezone, student.goal].filter(Boolean).join(' · ')}</p>
                </div>
                {!student.archived && !student.linked && <Invite id={id} />}
              </div>
              <div className="inline">
                <a href={'#works/' + id}>Работы ученика</a>
                <a href={'#calendar/' + id}>Календарь</a>
                <a href={'#words/' + id}>Словарь</a>
                <a href={'#progress/' + id}>Прогресс</a>
                <a href={'#billing/' + id}>Оплата</a>
              </div>
              <div className="columns">
                <div className="stack">
                  <Private>
                    {(['continuation', 'revision', 'notes'] as const).map((field) => {
                      const note = student[field];
                      return (
                        <Form
                          key={field}
                          version={note.version ?? null}
                          compare={<p>В карточке · {note.value || 'Пусто'}</p>}
                          secondary
                          run={(data) =>
                            api.PATCH('/api/v2/students/{student_id}', {
                              params,
                              body: {
                                expected_version: student.version,
                                [field]: {
                                  value: value(data, field),
                                  expected_version: note.version ?? null,
                                },
                              },
                            })
                          }
                        >
                          <Note name={field} defaultValue={note.value} />
                        </Form>
                      );
                    })}
                  </Private>
                  <details className="paper">
                    <summary>Изменить анкету</summary>
                    <Form
                      version={student.version}
                      run={(data) =>
                        api.PATCH('/api/v2/students/{student_id}', {
                          params,
                          body: { ...person(data), expected_version: student.version },
                        })
                      }
                    >
                      <StudentFields card={student} />
                    </Form>
                  </details>
                  {!student.archived && (
                    <Form
                      label="В архив"
                      confirm="Закрыть доступ и отменить будущие встречи?"
                      secondary
                      run={async () => {
                        await api.POST('/api/v2/students/{student_id}/archive', {
                          params,
                          body: { expected_version: student.version },
                        });
                        go('students');
                      }}
                    />
                  )}
                </div>
                {!student.archived && children}
              </div>
            </>
          );
        }}
      </Remote>
    </main>
  );
}
