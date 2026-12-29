import { useState } from 'react';
import { api, withKey, multipart, type Read } from '../../../shared/api/client';
import { Field, statusName, value } from '../../../shared/ui';
import { editable } from '../api';
import { AnswerFiles, attachmentIssue } from './AnswerFiles';
import { Examples, readExamples } from './Examples';
import { HomeworkForm, HomeworkOptions } from './HomeworkOptions';

type TeacherRoom = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
type Props = { room: TeacherRoom; block: TeacherRoom['blocks'][number] };

export function Homework({ room, block }: Props) {
  const { lesson } = room;
  if (
    !lesson.published ||
    !['planned', 'completed'].includes(lesson.status) ||
    block.assignment?.mode === 'homework' ||
    ['file', 'text', 'table', 'link'].includes(block.kind)
  )
    return null;
  return <Issue key={[lesson.student_id, lesson.id, block.id].join('/')} room={room} block={block} />;
}

function Issue({ room, block }: Props) {
  const { lesson } = room;
  const source = block.assignment;
  const carry = source && editable(source.status);
  const canAdapt = ['gap', 'choice'].includes(block.kind);
  const [revision, setRevision] = useState(0);
  const [steps, setSteps] = useState<boolean>();
  const [added, setAdded] = useState<File[]>([]);
  const primary = room.blocks.find((item) => item.assignment?.priority);
  const previous = primary?.assignment?.id ?? null;
  const [original, setOriginal] = useState({ priority: previous, sourceVersion: source?.version });
  return (
    <HomeworkForm
      title="Дать на дом"
      version={[
        lesson.version,
        block.version,
        block.revision_id,
        block.visible,
        source?.id,
        source?.version,
        previous,
      ].join('/')}
      commandScope={String(revision)}
      replayAfterRefresh
      reset
      label="Выдать задание"
      previewError={attachmentIssue(added)}
      onDirtyChange={(dirty) => {
        if (dirty) setOriginal({ priority: previous, sourceVersion: source?.version });
        else {
          setAdded([]);
          setSteps(undefined);
        }
      }}
      compare={
        <>
          {original.priority !== previous && <p>Главное задание изменилось. Проверьте приоритет.</p>}
          {original.sourceVersion !== source?.version && (
            <p>Работа на уроке изменилась. Проверьте ответ перед выдачей.</p>
          )}
          <p>
            Блок сейчас {block.visible ? 'открыт' : 'скрыт'}.
            {source && ' Работа на уроке · ' + statusName(source.status)}
          </p>
        </>
      }
      run={(data, key) =>
        api.POST('/api/v2/assignments', {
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
            skill: value(data, 'skill').trim(),
            due: value(data, 'due') || null,
            priority: data.has('priority'),
            previous_priority: previous,
            adaptation: canAdapt && steps ? readExamples(data) : null,
          },
          ...(added.length ? { bodySerializer: multipart(added) } : {}),
        })
      }
    >
      {!block.visible && (
        <label>
          <input type="checkbox" name="confirm" required /> Открыть скрытый блок ученику
        </label>
      )}
      {carry ? (
        <>
          <label>
            Как начать
            <select name="mode">
              <option value="continue">Продолжить с сохранённого места</option>
              <option value="fresh">С чистого листа</option>
            </select>
          </label>
          <small>
            {block.kind === 'voice'
              ? 'При продолжении перенесём отметку о помощи. Голосовой ответ нужно записать заново.'
              : 'При продолжении перенесём сохранённый ответ и отметку о помощи.'}
          </small>
        </>
      ) : (
        source && <small>Ответ уже сдан. Домашнее задание начнётся с чистого листа.</small>
      )}
      <Field
        name="skill"
        label="Навык или тема"
        defaultValue={block.skill}
        placeholder="Например, Past Simple"
        maxLength={120}
      />
      <HomeworkOptions priority={previous} />
      {primary && (
        <small>
          Сейчас главное задание · Блок {room.blocks.indexOf(primary) + 1} ·{' '}
          {primary.prompt.length > 100 ? primary.prompt.slice(0, 100) + '…' : primary.prompt}
        </small>
      )}
      <AnswerFiles
        files={added}
        label="Файлы к заданию"
        attach={(files) => {
          setAdded(files);
          setRevision((n) => n + 1);
        }}
      />
      {canAdapt && (
        <label>
          <input
            type="checkbox"
            checked={!!steps}
            onChange={(event) => setSteps(event.currentTarget.checked)}
          />{' '}
          Добавить закрепление
        </label>
      )}
      {steps !== undefined && canAdapt && (
        <Examples enabled={steps} changed={() => setRevision((n) => n + 1)} />
      )}
      <small>Предыдущие попытки сохранятся. До отправки домашний ответ видит только ученик.</small>
    </HomeworkForm>
  );
}
