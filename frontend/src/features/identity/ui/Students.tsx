import { useId, useState, type ReactNode } from 'react';
import {
  BookMarked,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  Pencil,
  Plus,
  Search,
  UserPlus,
} from 'lucide-react';
import './students.css';
import { api, read, withKey } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { go } from '../../../shared/lib/navigation';
import { Field, Zone, Form, fieldName, value, Note, Private, Remote, Empty } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { toast } from '../../../shared/ui/toast';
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
  const zone = useAccount().timezone;
  const levels = useId();
  return (
    <>
      <div className="student-fields">
        <Field
          name="name"
          defaultValue={card?.name}
          autoComplete="off"
          maxLength={150}
          required
          data-autofocus
        />
        <Field name="level" defaultValue={card?.level} list={levels} maxLength={80} />
        <datalist id={levels}>
          {['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((level) => (
            <option key={level} value={level} />
          ))}
        </datalist>
      </div>
      <Zone zone={card?.timezone ?? zone} />
      <Note name="goal" label="Цель обучения" defaultValue={card?.goal} rows={2} maxLength={4000} />
      <details className="private">
        <summary>Профессия, интересы и пожелания · только мне</summary>
        <div className="stack">
          <Note name="profession" defaultValue={card?.profession} rows={2} maxLength={4000} />
          <Note name="interests" defaultValue={card?.interests} rows={2} maxLength={4000} />
          <Note name="preferences" defaultValue={card?.preferences} rows={2} maxLength={4000} />
        </div>
      </details>
      <Field
        name="call_url"
        type="url"
        pattern="https://.+"
        maxLength={2048}
        placeholder="https://"
        defaultValue={card?.call_url}
      />
      <small>Эта ссылка появится в занятиях, для которых не указана другая ссылка.</small>
    </>
  );
}
function NewStudent({ close }: { close: () => void }) {
  return (
    <Form
      label={
        <>
          <Plus size={16} /> Добавить ученика
        </>
      }
      actions={
        <button type="button" className="quiet" onClick={close}>
          Свернуть анкету
        </button>
      }
      reset
      run={async (data, key) => {
        const card = await read(
          api.POST('/api/v2/students', { body: person(data), headers: withKey(key) }),
        );
        close();
        go('student/' + card.id);
        history.replaceState({ ...history.state, inviteStudent: card.id }, '');
      }}
    >
      <StudentFields />
    </Form>
  );
}

function EditStudent({ card }: { card: Card }) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setEditing(true)}>
        <Pencil size={16} /> Изменить анкету
      </button>
      {editing && (
        <Dialog title="Профиль ученика" onClose={() => setEditing(false)} wide>
          <Form
            version={card.version}
            run={async (data) => {
              await api.PATCH('/api/v2/students/{student_id}', {
                params: { path: { student_id: card.id } },
                body: { ...person(data), expected_version: card.version },
              });
              setEditing(false);
              toast('Профиль обновлён');
            }}
          >
            <StudentFields card={card} />
          </Form>
        </Dialog>
      )}
    </>
  );
}

function RestoreStudent({ card }: { card: Card }) {
  return (
    <Form
      label="Восстановить"
      confirm={
        'Восстановить профиль «' + card.name + '»? Отменённые занятия нужно будет запланировать заново.'
      }
      secondary
      run={() =>
        api.POST('/api/v2/students/{student_id}/restore', {
          params: { path: { student_id: card.id } },
          body: { expected_version: card.version },
        })
      }
    />
  );
}

const notes = ['continuation', 'revision', 'notes'] as const;
function ArchivedStudent({ card }: { card: Card }) {
  return (
    <>
      <div className="inline between">
        <h1>{card.name}</h1>
        <RestoreStudent card={card} />
      </div>
      <p>Ученик в архиве. Чтобы изменить анкету или заметки, восстановите ученика.</p>
      <div className="columns">
        <section className="paper stack">
          <h2>Анкета</h2>
          {(
            ['level', 'timezone', 'goal', 'call_url', 'profession', 'interests', 'preferences'] as const
          ).map((field) => (
            <div key={field}>
              <small>{fieldName(field)}</small>
              <p className="phrase">{card[field] || '—'}</p>
            </div>
          ))}
        </section>
        <Private>
          {notes.map((field) => (
            <div key={field}>
              <small>{fieldName(field)}</small>
              <p className="phrase">{card[field].value || '—'}</p>
            </div>
          ))}
        </Private>
      </div>
    </>
  );
}

function StudentRow({
  card,
  nextLessons,
}: {
  card: Card;
  nextLessons: ReadonlyMap<number, string> | null;
}) {
  const initials = card.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('');
  return (
    <div className="row">
      <a className="student" href={'#student/' + card.id}>
        <span className="avatar" aria-hidden="true">
          {initials.toUpperCase()}
        </span>
        <span className="student-summary">
          <span>
            <strong>{card.name}</strong>
            {card.level && <span className="badge">{card.level}</span>}
            <small>
              {card.timezone} · {card.linked ? 'Есть доступ' : 'Нет аккаунта'}
            </small>
          </span>
          {!card.archived && nextLessons && (
            <small className="student-meeting">{nextLessons.get(card.id) ?? 'Нет занятий'}</small>
          )}
        </span>
        <ChevronRight size={17} />
      </a>
      {card.archived && <RestoreStudent card={card} />}
    </div>
  );
}

export function Students({
  nextLessons = null,
  scheduleNotice,
}: {
  nextLessons?: ReadonlyMap<number, string> | null;
  scheduleNotice?: ReactNode;
}) {
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState<boolean>();
  const [term, setTerm] = useState('');
  const students = useRead(['students', archived], (signal) => listStudents(signal, archived));
  const first = !archived && students.isSuccess && !students.data.length;
  const open = !archived && (creating ?? first);
  const search = archived ? 'Поиск в архиве' : 'Поиск по имени';
  function selectArchive(archive: boolean) {
    setArchived(archive);
    setTerm('');
  }
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Ученики</h1>
        {!archived && students.isSuccess && (
          <button type="button" aria-haspopup="dialog" onClick={() => setCreating(true)}>
            <UserPlus size={17} /> Добавить ученика
          </button>
        )}
      </div>
      <Dialog title="Новый ученик" open={open} preserve wide onClose={() => setCreating(false)}>
        {first && <p>Добавьте первого ученика и отправьте ему код приглашения из его карточки.</p>}
        <NewStudent close={() => setCreating(false)} />
      </Dialog>
      <section className="paper stack student-directory">
        <div className="inline between">
          <div className="segments">
            <button
              className={!archived ? 'selected' : ''}
              aria-pressed={!archived}
              onClick={() => selectArchive(false)}
            >
              Активные{!archived && students.isSuccess && ' · ' + students.data.length}
            </button>
            <button
              className={archived ? 'selected' : ''}
              aria-pressed={archived}
              onClick={() => selectArchive(true)}
            >
              Архив
            </button>
          </div>
          <label className="student-search">
            <Search size={17} />
            <input
              aria-label={search}
              placeholder={search}
              type="search"
              value={term}
              onChange={(event) => setTerm(event.currentTarget.value)}
            />
          </label>
        </div>
        {!archived && scheduleNotice}
        <Remote query={students}>
          {(items) => {
            const filtered = items.filter((card) =>
              card.name.toLowerCase().includes(term.trim().toLowerCase()),
            );
            return filtered.length ? (
              filtered.map((card) => <StudentRow key={card.id} card={card} nextLessons={nextLessons} />)
            ) : (
              <Empty>
                {term.trim() ? 'Совпадений нет' : archived ? 'Архив пуст' : 'Пока нет учеников'}
              </Empty>
            );
          }}
        </Remote>
      </section>
    </main>
  );
}
export function StudentPage({
  id,
  children,
  month,
}: {
  id: number;
  children: ReactNode;
  month?: string;
}) {
  const card = useRead(['student', id], (signal) => fetchCard(id, signal));
  const params = { path: { student_id: id } };
  return (
    <main className="stack">
      <a href="#students">← Ученики</a>
      <Remote query={card}>
        {(student) => {
          if (!('archived' in student)) return null;
          if (student.archived) return <ArchivedStudent card={student} />;
          return (
            <>
              <div className="inline between">
                <div>
                  <h1>{student.name}</h1>
                  <p>{[student.level, student.timezone, student.goal].filter(Boolean).join(' · ')}</p>
                </div>
                <EditStudent card={student} />
              </div>
              {!student.linked && (
                <section className="paper inline between">
                  <div>
                    <h2>Приглашение в студию</h2>
                    <p>У ученика ещё нет аккаунта.</p>
                  </div>
                  <Invite key={id} id={id} name={student.name} />
                </section>
              )}
              <div className="inline student-actions">
                <a className="button quiet" href={'#works/' + id}>
                  <ClipboardCheck size={17} /> Работы ученика
                </a>
                <a className="button quiet" href={'#calendar/' + id + (month ? '/0/' + month : '')}>
                  <CalendarDays size={17} /> Календарь
                </a>
                <a className="button quiet" href={'#words/' + id}>
                  <BookMarked size={17} /> Словарь
                </a>
                <a className="button quiet" href={'#progress/' + id}>
                  <ChartNoAxesCombined size={17} /> Прогресс
                </a>
                <a className="button quiet" href={'#billing/' + id}>
                  <CreditCard size={17} /> Оплата
                </a>
              </div>
              <div className="columns">
                {children}
                <div className="stack">
                  <Private>
                    {notes.map((field) => {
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
                  <Form
                    label="В архив"
                    confirm={
                      'Перенести профиль «' +
                      student.name +
                      '» в архив? Ученик потеряет доступ к студии. Все будущие запланированные занятия будут отменены и не восстановятся автоматически. История, работы и сохранённые заметки останутся. Несохранённые изменения пропадут.'
                    }
                    secondary
                    run={async () => {
                      await api.POST('/api/v2/students/{student_id}/archive', {
                        params,
                        body: { expected_version: student.version },
                      });
                      go('students');
                    }}
                  />
                </div>
              </div>
            </>
          );
        }}
      </Remote>
    </main>
  );
}
