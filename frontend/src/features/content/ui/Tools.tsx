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
          <Builder key={lesson.material_id} room={room} />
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
              <Library key={lesson.material_id} room={room} />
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
      </dialog>
      <aside className="lesson-tools-sidebar" aria-label="Инструменты" ref={sidebar} />
      {createPortal(
        <ToolGroups key={room.lesson.id + '/' + room.lesson.student_id} room={room} />,
        host,
      )}
    </>
  );
}
