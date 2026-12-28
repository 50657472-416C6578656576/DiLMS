import { useState } from 'react';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { api, withKey, multipart } from '../../../shared/api/client';
import { Field, Note, Form, value, number, files, ru, kindName } from '../../../shared/ui';
import { tableRows } from '../model/table';
import { ChoiceOptions, splitLines } from './ChoiceOptions';
import { identify, context, type Teacher, type Block } from '../api';

function lines(data: FormData, key: string) {
  return splitLines(value(data, key));
}
const types = Object.keys(ru.kinds);
function isKind(kind: string): kind is Block['kind'] {
  return types.includes(kind);
}
export function Builder({ room, block }: { room: Teacher; block?: Block }) {
  const [kind, setKind] = useState<Block['kind']>(block?.kind ?? 'gap');
  const choice = kind === 'choice' || kind === 'multi';
  const numeric = kind === 'order' || kind === 'match';
  const options = numeric || kind === 'listening';
  const upload = kind === 'listening' || kind === 'file';
  const exercise = !['text', 'file', 'table', 'link'].includes(kind);
  const key = exercise && !choice && !['open', 'voice'].includes(kind);
  const optionsText =
    block?.options.filter((item) => item.side !== 'right').map((item) => item.text) ?? [];
  const rights = block?.options.filter((item) => item.side === 'right') ?? [];
  const defaults = block?.answer_key.map((id) =>
    typeof id === 'string'
      ? id
      : (kind === 'match' ? rights : block.options).findIndex((item) => item.id === id) + 1,
  );
  const version = [
    room.lesson.id,
    room.lesson.material_id,
    room.lesson.version,
    block?.version ?? room.lesson.material_version,
    block?.assignment?.version,
  ].join('/');
  return (
    <Form
      label={block ? 'Сохранить новую редакцию' : 'Добавить блок'}
      reset={!block}
      version={version}
      run={async (data, uuid) => {
        const base = lines(data, 'options').map((text, index) => ({
          id: index + 1,
          text,
          side: kind === 'match' ? ('left' as const) : null,
        }));
        const right = lines(data, 'right').map((text, index) => ({
          id: base.length + index + 1,
          text,
          side: 'right' as const,
        }));
        const spec = {
          kind,
          prompt: value(data, 'prompt'),
          skill: value(data, 'skill'),
          hint: value(data, 'hint'),
          url: value(data, 'url'),
          warmup: data.has('warmup'),
          minutes: number(data, 'minutes'),
          options: [...base, ...right],
          answer_key: choice
            ? data.getAll('key').map(Number)
            : numeric
              ? value(data, 'key')
                  .trim()
                  .split(/[,\s]+/)
                  .map((id) => Number(id) + (kind === 'match' ? base.length : 0))
              : lines(data, 'key'),
        };
        const attachments = files(data);
        const input = {
          headers: withKey(uuid),
          ...(attachments.length
            ? {
                bodySerializer:
                  kind === 'listening' ? multipart([], attachments[0]) : multipart(attachments),
              }
            : {}),
        };
        if (block)
          await api.POST('/api/v2/blocks/{block_id}/revisions', {
            ...input,
            params: { path: { block_id: block.id } },
            body: {
              ...spec,
              ...identify(room, block),
              assignment_version: block.assignment?.version ?? null,
            },
          });
        else
          await api.POST('/api/v2/materials/{material_id}/blocks', {
            ...input,
            params: { path: { material_id: room.lesson.material_id } },
            body: { ...spec, ...context(room), visible: data.has('visible') },
          });
      }}
    >
      <label>
        Формат
        <select
          value={kind}
          onChange={(event) => {
            if (isKind(event.target.value)) setKind(event.target.value);
          }}
        >
          {types.map((kind) => (
            <option value={kind} key={kind}>
              {kindName(kind)}
            </option>
          ))}
        </select>
      </label>
      <Note
        name="prompt"
        label={kind === 'table' ? 'Строки таблицы · разделяйте ячейки знаком |' : 'Текст блока'}
        placeholder={kind === 'gap' ? 'The app doesn’t ___ after the update.' : ''}
        defaultValue={
          block?.kind === 'table' && block.options.length
            ? [block.prompt, ...tableRows(block.prompt, block.options).map((row) => row.join('|'))].join(
                '\n',
              )
            : block?.prompt
        }
        required
      />
      {kind === 'link' && (
        <Field name="url" type="url" label="Ссылка HTTPS" defaultValue={block?.url} required />
      )}
      {upload && (
        <Field
          name="attachments"
          type="file"
          label={kind === 'listening' ? 'WAV 16 кГц, моно' : 'Файл урока'}
          accept={kind === 'listening' ? 'audio/wav' : 'application/pdf,image/jpeg,image/png,image/webp'}
          required={block?.kind !== kind}
        />
      )}
      {choice && (
        <ChoiceOptions multiple={kind === 'multi'} options={optionsText} answers={defaults ?? []} />
      )}
      {options && (
        <Note
          name="options"
          label={
            kind === 'listening'
              ? 'Вопросы по одному на строку'
              : kind === 'match'
                ? 'Левая колонка по одному на строку'
                : 'Варианты по одному на строку'
          }
          defaultValue={optionsText.join('\n')}
          required
        />
      )}
      {kind === 'match' && (
        <Note
          name="right"
          label="Правая колонка по одному на строку"
          defaultValue={rights.map((item) => item.text).join('\n')}
          required
        />
      )}
      {key && (
        <Note
          name="key"
          label={
            numeric
              ? kind === 'match'
                ? 'Номера пар справа в порядке левой колонки'
                : 'Номера правильных вариантов через пробел'
              : kind === 'listening'
                ? 'Ответы по порядку вопросов'
                : 'Ответы по одному на строку'
          }
          defaultValue={defaults?.join(numeric ? ' ' : '\n')}
          required
        />
      )}
      {exercise && (
        <>
          <Note name="hint" label="Подсказка ученику" defaultValue={block?.hint} />
          <Field name="skill" label="Навык" defaultValue={block?.skill} />
        </>
      )}
      <Field name="minutes" type="number" min={0} max={120} defaultValue={block?.minutes ?? 0} />
      {exercise && (
        <label>
          <input type="checkbox" name="warmup" defaultChecked={block?.warmup} /> Разминка
        </label>
      )}
      {!block && (
        <label>
          <input type="checkbox" name="visible" />
          {room.lesson.published ? 'Открыть ученику сразу' : 'Открыть ученику после публикации'}
        </label>
      )}
    </Form>
  );
}

export function Controls({ room, block }: { room: Teacher; block: Block }) {
  const [editing, setEditing] = useState(false);
  const { lesson, blocks } = room;
  const index = blocks.findIndex((item) => item.id === block.id);
  const path = { block_id: block.id };
  const move = (delta: number) => {
    const ids = blocks.map((item) => item.id);
    ids.splice(index, 1);
    ids.splice(index + delta, 0, block.id);
    return api.PUT('/api/v2/materials/{material_id}/order', {
      params: { path: { material_id: lesson.material_id } },
      body: { ...context(room), block_ids: ids },
    });
  };
  return (
    <div className="stack">
      <div className="inline">
        <Form
          label={block.visible ? 'Скрыть' : 'Открыть ученику'}
          secondary={block.visible}
          run={() =>
            api.PATCH('/api/v2/blocks/{block_id}', {
              params: { path },
              body: { ...identify(room, block), visible: !block.visible },
            })
          }
        />
        <Form
          secondary
          label={
            <>
              <ArrowUp size={14} />
              Выше
            </>
          }
          disabled={!index}
          run={() => move(-1)}
        />
        <Form
          secondary
          label={
            <>
              <ArrowDown size={14} />
              Ниже
            </>
          }
          disabled={index === blocks.length - 1}
          run={() => move(1)}
        />
        <button className="link" onClick={() => setEditing(!editing)}>
          {editing ? 'Закрыть редактор' : 'Изменить'}
        </button>
        {!block.assignment && (
          <Form
            secondary
            label="Удалить"
            version={JSON.stringify(identify(room, block))}
            confirm="Удалить блок из урока?"
            run={() =>
              api.DELETE('/api/v2/blocks/{block_id}', {
                params: {
                  path,
                  query: {
                    ...context(room),
                    material_id: lesson.material_id,
                    expected_version: block.version,
                  },
                },
              })
            }
          />
        )}
      </div>
      {editing && <Builder room={room} block={block} />}
    </div>
  );
}
