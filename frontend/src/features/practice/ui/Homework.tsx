import { useState } from 'react';
import { api, withKey, multipart, type Read } from '../../../shared/api/client';
import { Examples, readExamples } from './Examples';
import { Form, files, value } from '../../../shared/ui';
import { Attach } from '../../../shared/ui/Assets';
import { editable } from '../api';
import { HomeworkOptions } from './HomeworkOptions';

type TeacherRoom = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
export function Homework({ room, block }: { room: TeacherRoom; block: TeacherRoom['blocks'][number] }) {
  const { lesson } = room;
  const source = block.assignment;
  const carry = source && editable(source.status);
  const [revision, setRevision] = useState(0);
  const [steps, setSteps] = useState<boolean>();
  const previous = room.blocks.find((item) => item.assignment?.priority)?.assignment?.id ?? null;
  if (
    !lesson.published ||
    source?.mode === 'homework' ||
    ['file', 'text', 'table', 'link'].includes(block.kind)
  )
    return null;
  return (
    <details>
      <summary>Дать на дом</summary>
      <Form
        version={[lesson.version, block.version, source?.version, previous].join('/')}
        commandScope={String(revision)}
        label="Выдать задание"
        run={(data, key) => {
          const added = files(data);
          const adaptation = steps ? readExamples(data) : null;
          return api.POST('/api/v2/assignments', {
            headers: withKey(key),
            body: {
              lesson_id: lesson.id,
              lesson_version: lesson.version,
              material_id: lesson.material_id,
              block_revision_id: block.revision_id,
              expected_version: block.version,
              previous_visible: block.visible,
              confirm_reveal: data.has('confirm'),
              source_assignment_id: source?.id ?? null,
              source_version: source?.version ?? null,
              mode: data.get('mode') === 'continue' ? 'continue' : 'fresh',
              due: value(data, 'due') || null,
              priority: data.has('priority'),
              previous_priority: previous,
              adaptation,
            },
            ...(added.length ? { bodySerializer: multipart(added) } : {}),
          });
        }}
      >
        {!block.visible && (
          <label>
            <input type="checkbox" name="confirm" required /> Открыть скрытый блок ученику
          </label>
        )}
        <label>
          Как начать
          <select name="mode">
            {carry && <option value="continue">Продолжить с сохранённого места</option>}
            <option value="fresh">С чистого листа</option>
          </select>
        </label>
        {carry && <small>При продолжении перенесём подтверждённый ответ и отметку о помощи.</small>}
        <HomeworkOptions priority={previous} />
        <Attach />
        {['gap', 'choice'].includes(block.kind) && (
          <label>
            <input
              type="checkbox"
              checked={!!steps}
              onChange={(event) => setSteps(event.currentTarget.checked)}
            />{' '}
            Добавить закрепление
          </label>
        )}
        {steps !== undefined && ['gap', 'choice'].includes(block.kind) && (
          <Examples enabled={steps} changed={() => setRevision((n) => n + 1)} />
        )}
      </Form>
    </details>
  );
}
