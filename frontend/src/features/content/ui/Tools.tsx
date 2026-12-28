import { Dialog } from '../../../shared/ui/Dialog';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSessionPortal } from '../../../shared/ui/SessionBoundary';
import { BookOpen, Eye, LibraryBig, SlidersHorizontal, X } from 'lucide-react';
import { api, withKey } from '../../../shared/api/client';
import { PlanDialog } from './Plan';
import { Note, Form, Private, value } from '../../../shared/ui';
import { context, snapshot, type Teacher } from '../api';
import { Library } from './Library';
import { Builder } from './Builder';
import { useAccount } from '../../../shared/api/queries';
import { LessonTimer } from './LessonTimer';
import './Tools.css';

export function Publish({ room }: { room: Teacher }) {
  const { lesson } = room;
  const visible = room.blocks.filter((block) => block.visible).map(snapshot);
  return (
    <Form
      label={lesson.published ? 'Снять с публикации' : 'Опубликовать'}
      version={JSON.stringify([
        lesson.id,
        lesson.version,
        lesson.material_id,
        lesson.material_version,
        lesson.published,
        visible,
      ])}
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
        <button className="link" aria-haspopup="dialog" type="button" onClick={() => setPlan(true)}>
          План урока · {room.blocks.reduce((sum, b) => sum + b.minutes, 0)} из {lesson.duration} мин
        </button>
        {plan && createPortal(<PlanDialog room={room} close={() => setPlan(false)} />, portal)}
        <details open={!room.blocks.length}>
          <summary>Добавить блок</summary>
          <Builder room={room} />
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
              <Library room={room} />
            </Dialog>,
            portal,
          )}
      </section>
      <section className="paper stack">
        <div className="eyebrow">
          <Eye size={16} aria-hidden />
          {lesson.published ? 'Видно ученику' : 'Ученику после публикации'}
        </div>
        <Notes room={room} field="summary" />
      </section>
      <Private>
        <Notes room={room} field="continuation" />
        <Notes room={room} field="revision" />
        <Notes room={room} field="private_note" />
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
      </dialog>
      <aside className="lesson-tools-sidebar" aria-label="Инструменты" ref={sidebar} />
      {createPortal(<ToolGroups room={room} />, host)}
    </>
  );
}
