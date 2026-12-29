import { Dialog } from '../../../shared/ui/Dialog';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSessionPortal } from '../../../shared/ui/SessionBoundary';
import { BookOpen, Eye, LibraryBig, SlidersHorizontal, X } from 'lucide-react';
import { api, read, withKey } from '../../../shared/api/client';
import { PlanDialog } from './Plan';
import { Note, Form, Private, value } from '../../../shared/ui';
import { AutoNote, useAutoNote } from '../../../shared/ui/AutoNote';
import { context, snapshot, type Teacher } from '../api';
import { Library } from './Library';
import { Builder } from './Builder';
import { useAccount, useRefresh } from '../../../shared/api/queries';
import { LessonTimer } from './LessonTimer';
import './Tools.css';

export function Publish({ room }: { room: Teacher }) {
  const { lesson } = room;
  const visible = room.blocks.filter((block) => block.visible).map(snapshot);
  const version = JSON.stringify([
    lesson.id,
    lesson.version,
    lesson.material_id,
    lesson.material_version,
    lesson.published,
    visible,
    room.summary,
  ]);
  return (
    <Form
      label={lesson.published ? 'Снять с публикации' : 'Опубликовать'}
      version={version}
      commandScope={version}
      secondary={lesson.published}
      confirm={
        lesson.published
          ? 'Снять тему с публикации? Ученик перестанет видеть в календаре все занятия с этой темой. Материалы, конспект и задания станут недоступны. Все открытые классы этих занятий закроются.'
          : 'Опубликовать тему? Ученик увидит в календаре все занятия с этой темой. Будет открыто блоков · ' +
            visible.length +
            (room.summary ? '. Ученик увидит сохранённый общий конспект.' : '.')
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
    >
      {!lesson.published && <small>Черновик · материалы скрыты от ученика</small>}
    </Form>
  );
}
function Summary({ room }: { room: Teacher }) {
  const { lesson } = room;
  const [material, setMaterial] = useState<number>();
  const swapped = material !== undefined && material !== lesson.material_id;
  const version = JSON.stringify([lesson.material_id, room.summary]);
  return (
    <Form
      label="Сохранить конспект"
      showOnEdit
      secondary
      version={version}
      commandScope={version}
      disabled={swapped}
      onDirtyChange={(dirty) => setMaterial(dirty ? lesson.material_id : undefined)}
      compare={
        <>
          {swapped && (
            <p>Тема встречи изменилась. Скопируйте свой текст перед загрузкой нового конспекта.</p>
          )}
          <p className="phrase">В уроке · {room.summary || 'Пусто'}</p>
        </>
      }
      run={(form) =>
        api.PATCH('/api/v2/lessons/{lesson_id}/notes', {
          params: { path: { lesson_id: lesson.id } },
          body: {
            material_id: lesson.material_id,
            field: 'summary',
            previous: room.summary,
            value: value(form, 'summary'),
          },
        })
      }
    >
      <Note name="summary" defaultValue={room.summary} maxLength={32000} />
    </Form>
  );
}

function LessonNote({
  room,
  field,
}: {
  room: Teacher;
  field: 'continuation' | 'revision' | 'private_note';
}) {
  const { lesson } = room;
  const profile = field === 'private_note' ? null : room.profile_progress[field];
  const refresh = useRefresh();
  const editor = useAutoNote(
    {
      target: lesson.material_id,
      value: room[field],
      version: profile?.version ?? null,
      profile: profile?.value ?? null,
    },
    async (base, text, signal) => {
      const saved = await read(
        api.PATCH('/api/v2/lessons/{lesson_id}/notes', {
          signal,
          params: { path: { lesson_id: lesson.id } },
          body: {
            material_id: base.target,
            field,
            previous: base.value,
            value: text,
            ...(profile ? { expected_profile_version: base.version } : {}),
          },
        }),
      );
      return {
        target: base.target,
        value: saved.value,
        version: saved.profile_version ?? null,
        profile: saved.profile_value ?? null,
      };
    },
    () => {
      if (profile) void refresh('student', lesson.student_id);
      return refresh('lesson', lesson.id, 'room');
    },
  );
  const server = editor.server;
  return (
    <AutoNote
      name={field}
      editor={editor}
      compare={
        <>
          <p className="phrase">В уроке · {server.value || 'Пусто'}</p>
          {server.profile !== null && <p className="phrase">В карточке · {server.profile || 'Пусто'}</p>}
        </>
      }
    >
      {server.profile !== null && server.profile !== server.value && (
        <small className="phrase">В карточке · {server.profile || 'Пусто'}</small>
      )}
    </AutoNote>
  );
}
function PlanButton({ room, open }: { room: Teacher; open: () => void }) {
  const blocks = room.blocks.filter((block) => block.assignment?.mode !== 'homework');
  const planned = blocks.reduce((sum, block) => sum + block.minutes, 0);
  const unknown = blocks.filter((block) => !block.minutes).length;
  const remaining = room.lesson.duration - planned;
  return (
    <>
      <button className="link" aria-haspopup="dialog" type="button" onClick={open}>
        План урока · {planned} из {room.lesson.duration} мин
      </button>
      {!!room.blocks.length && (
        <div className="lesson-plan-time" data-over={remaining < 0 || undefined}>
          <progress
            aria-label="Запланированное время"
            value={Math.min(planned, room.lesson.duration)}
            max={room.lesson.duration}
          />
          <small>
            {remaining < 0
              ? 'Превышение на ' + -remaining + ' мин'
              : remaining > 0
                ? 'В запасе ' + remaining + ' мин'
                : 'Ровно по плану'}
            {unknown > 0 && ' · без оценки ' + unknown}
          </small>
        </div>
      )}
    </>
  );
}

// A topic can be swapped from another tab while a file, exercise or template is being edited.
// Keep that form attached to its original material until the teacher discards the draft.
function MaterialTool({ room, library = false }: { room: Teacher; library?: boolean }) {
  const [shown, setShown] = useState(room);
  const fields = useRef<HTMLFieldSetElement>(null);
  const changed = shown.lesson.material_id !== room.lesson.material_id;
  useLayoutEffect(() => {
    if (!changed || !fields.current?.querySelector('[data-dirty], [data-pending]')) setShown(room);
  }, [room, changed]);
  const source = changed ? shown : room;
  return (
    <>
      {changed && (
        <div role="alert" className="conflict stack">
          <strong>Тема занятия изменилась</strong>
          <p>
            Остался черновик для «{shown.lesson.title || 'Без темы'}». Скопируйте нужный текст перед
            переходом к новой теме.
          </p>
          <button type="button" className="quiet" onClick={() => setShown(room)}>
            Удалить черновик и открыть новую тему
          </button>
        </div>
      )}
      <fieldset ref={fields} disabled={changed} key={source.lesson.material_id}>
        {library ? <Library room={source} /> : <Builder room={source} />}
      </fieldset>
    </>
  );
}

function ToolGroups({ room }: { room: Teacher }) {
  const portal = useSessionPortal();
  const [show, setShow] = useState<boolean>();
  const [plan, setPlan] = useState(false);
  const teacher = useAccount();
  const { lesson } = room;
  return (
    <div className="lesson-tool-groups stack">
      <LessonTimer key={lesson.id} teacher={teacher.id} lesson={lesson.id} minutes={lesson.duration} />
      <section className="paper lesson-materials">
        <h3 className="eyebrow">
          <BookOpen size={16} aria-hidden /> Материалы урока
        </h3>
        <PlanButton room={room} open={() => setPlan(true)} />
        {plan && createPortal(<PlanDialog room={room} close={() => setPlan(false)} />, portal)}
        <details open={!room.blocks.length}>
          <summary>Добавить блок</summary>
          <MaterialTool room={room} />
        </details>
        <button
          className="link"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={!!show}
          onClick={() => setShow(!show)}
        >
          <LibraryBig size={17} aria-hidden /> Библиотека
        </button>
        {show !== undefined &&
          createPortal(
            <Dialog title="Библиотека" wide preserve open={show} onClose={() => setShow(false)}>
              <MaterialTool room={room} library />
            </Dialog>,
            portal,
          )}
      </section>
      <section className="paper stack">
        <div className="eyebrow">
          <Eye size={16} aria-hidden />
          {lesson.published ? 'Видно ученику' : 'Ученику после публикации'}
        </div>
        <Summary room={room} />
      </section>
      <Private>
        <LessonNote room={room} field="continuation" />
        <LessonNote room={room} field="revision" />
        <LessonNote room={room} field="private_note" />
      </Private>
    </div>
  );
}

export function Tools({ room }: { room: Teacher }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // Keep the forms (including file inputs) and the running clock mounted through layout changes.
  const [host] = useState(() => document.createElement('div'));

  useLayoutEffect(() => {
    const narrow = window.matchMedia('(max-width: 900px)');
    const button = trigger.current!;
    const aside = sidebar.current!;
    const panel = dialog.current!;
    function placeTools() {
      const active = document.activeElement;
      const editing = active instanceof HTMLElement && host.contains(active);
      if (panel.open) panel.close();
      button.hidden = !narrow.matches;
      aside.hidden = narrow.matches;
      (narrow.matches ? panel : aside).append(host);
      if (editing) {
        if (narrow.matches) panel.showModal();
        active.focus();
      }
    }
    placeTools();
    narrow.addEventListener('change', placeTools);
    return () => {
      narrow.removeEventListener('change', placeTools);
      host.remove();
    };
  }, [host]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="lesson-tools-trigger"
        aria-haspopup="dialog"
        aria-controls={id}
        onClick={() => dialog.current?.showModal()}
      >
        <SlidersHorizontal size={18} aria-hidden /> Инструменты
      </button>
      <dialog
        ref={dialog}
        id={id}
        className="lesson-tools-panel"
        aria-labelledby={id + '-title'}
        onClose={() => {
          if (!trigger.current?.hidden && !dialog.current?.open)
            trigger.current?.focus({ preventScroll: true });
        }}
      >
        <header className="inline between">
          <h2 id={id + '-title'}>Инструменты</h2>
          <button
            type="button"
            className="quiet"
            aria-label="Закрыть инструменты"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} aria-hidden />
          </button>
        </header>
        <nav className="inline between" aria-label="Записи урока">
          <button
            type="button"
            className="link"
            onClick={() => host.querySelector<HTMLTextAreaElement>('textarea[name="summary"]')?.focus()}
          >
            К конспекту
          </button>
          <button
            type="button"
            className="link"
            onClick={() =>
              host.querySelector<HTMLTextAreaElement>('textarea[name="private_note"]')?.focus()
            }
          >
            К личным заметкам
          </button>
        </nav>
      </dialog>
      <aside className="lesson-tools-sidebar" aria-label="Инструменты" ref={sidebar} />
      {createPortal(
        <ToolGroups key={room.lesson.id + '/' + room.lesson.student_id} room={room} />,
        host,
      )}
    </>
  );
}
