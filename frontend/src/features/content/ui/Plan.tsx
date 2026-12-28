import { useLayoutEffect, useRef, useState } from 'react';
import { api } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { Field, Form, Note, Remote, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { toast } from '../../../shared/ui/toast';
import { context, getRoom, type Teacher } from '../api';

// Imported V1 outlines keep their original field names. V2 also accepts free-form lines.
const fields = {
  goals: 'Цели урока',
  grammar: 'Грамматика',
  vocabulary: 'Лексика',
  skills: 'Навыки',
  materials: 'Материалы',
  outcome: 'Ожидаемый результат',
  homework: 'План домашней работы',
};
function splitOutline(lines: string[]) {
  const values = new Map<string, string>();
  const extra: string[] = [];
  for (const line of lines) {
    const key = Object.keys(fields).find((k) => line.startsWith(k + ' — '));
    if (key && !values.has(key)) values.set(key, line.slice(key.length + 3));
    else extra.push(line);
  }
  return { values, extra };
}
type Props = { close: () => void };
function PlanForm({ room, close }: Props & { room: Teacher }) {
  const latest = room.lesson;
  const identity = [latest.id, latest.version, latest.material_id, latest.material_version].join('/');
  const activePlan = useRef<string | null>(null);
  useLayoutEffect(() => {
    activePlan.current = identity;
    return () => {
      activePlan.current = null;
    };
  }, [identity]);
  // Freeze untouched fields and the PATCH target with the draft until an explicit reload.
  const [draft, setDraft] = useState<Teacher>();
  const plan = draft ?? room;
  const { lesson, outline } = plan;
  const { values, extra } = splitOutline(outline);
  const swapped = lesson.material_id !== latest.material_id;
  return (
    <Form
      version={identity}
      commandScope={identity}
      onDirtyChange={(dirty) => setDraft(dirty ? room : undefined)}
      disabled={swapped}
      compare={
        swapped && (
          <p>
            Тема встречи изменилась на «{latest.title || 'Без темы'}». Загрузите её план, чтобы
            продолжить. Черновик текущего плана будет удалён.
          </p>
        )
      }
      label="Сохранить план"
      run={async (data) => {
        const sections = Object.keys(fields).flatMap((key) => {
          const text = value(data, key);
          return text.trim() ? [key + ' — ' + text] : [];
        });
        const text = value(data, 'other');
        // Keep multi-line and duplicate custom sections intact when editing only the title.
        const rest = text === extra.join('\n') ? extra : text.split('\n').filter(Boolean);
        await api.PATCH('/api/v2/materials/{material_id}', {
          params: { path: { material_id: lesson.material_id } },
          body: { ...context(plan), title: value(data, 'title'), outline: [...sections, ...rest] },
        });
        if (activePlan.current === identity) {
          close();
          toast('План урока сохранён');
        }
      }}
    >
      <Field name="title" label="Тема урока" defaultValue={lesson.title} maxLength={250} required />
      <p>План виден только вам. Задание на дом выдаётся отдельно в уроке.</p>
      {Object.entries(fields).map(([key, label]) => (
        <Note key={key} name={key} label={label} rows={2} defaultValue={values.get(key)} />
      ))}
      <Note name="other" label="Дополнительно" defaultValue={extra.join('\n')} />
    </Form>
  );
}

function LoadPlan({ lessonId, close }: Props & { lessonId: number }) {
  const query = useRead(['lesson', lessonId, 'room'], (signal) => getRoom(lessonId, false, signal));
  return (
    <Remote query={query}>
      {(room) =>
        room.role === 'teacher' ? (
          <PlanForm room={room} close={close} />
        ) : (
          <p role="alert">План недоступен</p>
        )
      }
    </Remote>
  );
}

export function PlanDialog(props: Props & ({ room: Teacher } | { lessonId: number })) {
  return (
    <Dialog title="План урока" onClose={props.close}>
      {'room' in props ? <PlanForm {...props} /> : <LoadPlan {...props} />}
    </Dialog>
  );
}
