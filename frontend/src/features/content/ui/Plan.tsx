import { tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { api } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { OutlineFields, readOutline } from '../../../shared/ui/OutlineFields';
import { Field, Form, Remote, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { toast } from '../../../shared/ui/toast';
import { context, getRoom, type Teacher } from '../api';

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
  // Edits to other blocks change the write version without changing the plan.
  const contents = JSON.stringify([latest.id, latest.material_id, latest.title, room.outline]);
  const [draft, setDraft] = useState<Teacher>();
  const plan = draft ?? room;
  const { lesson, outline } = plan;
  const swapped = lesson.id !== latest.id || lesson.material_id !== latest.material_id;
  return (
    <Form
      version={contents}
      commandScope={identity}
      onDirtyChange={(dirty) => setDraft(dirty ? room : undefined)}
      disabled={swapped}
      compare={
        swapped ? (
          <p>
            {tr('Тема встречи изменилась на «')}
            {latest.title || tr('Без темы')}
            {tr('». Загрузите её план, чтобы продолжить. Черновик текущего плана будет удалён.')}
          </p>
        ) : (
          <>
            <p>{tr('Если оставите свой вариант, при сохранении он заменит тему и весь план.')}</p>
            <details>
              <summary>
                {tr('План на сервере · ')}
                {latest.title || tr('Без темы')}
              </summary>
              <fieldset disabled className="stack" key={identity}>
                <OutlineFields outline={room.outline} prefix="server-" />
              </fieldset>
            </details>
          </>
        )
      }
      label={tr('Сохранить план')}
      run={async (data) => {
        await api.PATCH('/api/v2/materials/{material_id}', {
          params: { path: { material_id: lesson.material_id } },
          body: { ...context(room), title: value(data, 'title'), outline: readOutline(data, outline) },
        });
        if (activePlan.current === identity) {
          close();
          toast(tr('План урока сохранён'));
        }
      }}
    >
      <Field
        name="title"
        label={tr('Тема урока')}
        defaultValue={lesson.title}
        maxLength={250}
        required
      />
      <p>
        {latest.published
          ? tr('Ученик увидит тему сразу после сохранения.')
          : tr('Ученик увидит тему после публикации.')}{' '}
        {tr('План виден только вам. Задание на дом выдаётся отдельно в уроке.')}
      </p>
      <OutlineFields outline={outline} />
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
          <p role="alert">{tr('План недоступен')}</p>
        )
      }
    </Remote>
  );
}

export function PlanDialog(props: Props & ({ room: Teacher } | { lessonId: number })) {
  return (
    <Dialog title={tr('План урока')} onClose={props.close}>
      {'room' in props ? <PlanForm {...props} /> : <LoadPlan {...props} />}
    </Dialog>
  );
}
