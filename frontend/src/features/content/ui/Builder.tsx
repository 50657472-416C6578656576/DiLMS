import { tr } from '../../../shared/i18n';
import { useEffect, useState } from 'react';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { api, withKey, multipart, RequestError } from '../../../shared/api/client';
import { toVoice } from '../../../shared/lib/wave';
import { Field, Note, Form, value, number, files, uiText, kindName } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { TableEditor } from './ContentTable';
import { ChoiceOptions, splitLines } from './ChoiceOptions';
import { identify, context, type Teacher, type Block } from '../api';

const types = Object.keys(uiText.kinds);
function isKind(kind: string): kind is Block['kind'] {
  return types.includes(kind);
}
function exercise(kind: string) {
  return !['text', 'file', 'table', 'link'].includes(kind);
}
function invalid(field: string, message: string): never {
  throw new RequestError(422, 'block.invalid', message, 0, [field]);
}

function ordered(data: FormData, parts: string[]) {
  const key = value(data, 'key').trim();
  // Preserve the saved solution when the teacher clears the field to reshuffle.
  const source = key || value(data, 'saved_order');
  const ids = source ? source.split(/[,\s]+/).map(Number) : parts.map((_, i) => i + 1);
  if (
    new Set(ids).size !== parts.length ||
    ids.length !== parts.length ||
    ids.some((id) => !Number.isInteger(id) || id < 1 || id > parts.length)
  )
    invalid('key', tr('Укажите каждый номер от 1 до {0} ровно один раз.', parts.length));
  if (key) return ids;
  const solution = ids.map((id) => id - 1);
  // Form reuses this FormData on a network retry. Keep the permutation with the request.
  let indices = data.getAll('permutation').map(Number);
  if (!indices.length) {
    indices = parts.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j]!, indices[i]!];
    }
    const unchanged = () => indices.every((id, i) => parts[id] === parts[i]);
    const solved = () => indices.every((id, i) => parts[id] === parts[solution[i]!]);
    // With only two choices the previous display may be the only unsolved one.
    for (let shift = 1; shift < parts.length && (unchanged() || solved()); shift++) {
      indices = [...solution.slice(shift), ...solution.slice(0, shift)];
    }
    indices.forEach((id) => data.append('permutation', String(id)));
  }
  const original = [...parts];
  indices.forEach((id, i) => {
    parts[i] = original[id]!;
  });
  return solution.map((id) => indices.indexOf(id) + 1);
}

function answers(data: FormData, kind: Block['kind']) {
  const base = kind === 'table' ? data.getAll('row').map(String) : splitLines(value(data, 'options'));
  const right = splitLines(value(data, 'right'));
  let key: (number | string)[] = splitLines(value(data, 'key'));
  if (kind === 'choice' || kind === 'multi') key = data.getAll('key').map(Number);
  if (kind === 'match') {
    if (base.length < 2 || base.length > 50 || base.length !== right.length)
      invalid('right', tr('Введите от 2 до 50 пар. В обеих колонках должно быть поровну строк.'));
    key = ordered(data, right).map((id) => id + base.length);
  }
  if (kind === 'order') {
    if (base.length > 100 || new Set(base).size < 2)
      invalid('options', tr('Введите от 2 до 100 частей. Хотя бы две должны различаться.'));
    key = ordered(data, base);
  }
  if (
    kind === 'listening' &&
    (base.length !== key.length ||
      !base.length ||
      key.some((answer) =>
        String(answer)
          .split('|')
          .some((part) => !part.trim()),
      ))
  )
    invalid(
      'key',
      tr(
        'Для каждого вопроса укажите ответ на отдельной строке. Проверьте варианты по обе стороны знака |.',
      ),
    );
  return {
    options: [
      ...base.map((text, index) => ({
        id: index + 1,
        text,
        side: kind === 'match' ? ('left' as const) : null,
      })),
      ...right.map((text, index) => ({ id: base.length + index + 1, text, side: 'right' as const })),
    ],
    answer_key: key,
  };
}

async function listeningFile(data: FormData, file: File) {
  const prepared = data.get('prepared');
  if (prepared instanceof File) return prepared;
  if (typeof OfflineAudioContext === 'undefined') {
    if (/\.wav$/i.test(file.name) || /audio\/(x-)?wav/.test(file.type)) return file;
    invalid(
      'attachments',
      tr('Этот браузер не может преобразовать запись. Выберите WAV PCM16, моно, 16 кГц.'),
    );
  }
  try {
    const wav = await toVoice(file, 10, false);
    data.set('prepared', wav);
    return wav;
  } catch (error) {
    if (error instanceof Error && error.message === 'voice.size')
      invalid('attachments', tr('Выберите аудиофайл до 32 МБ.'));
    if (error instanceof Error && error.message === 'voice.length')
      invalid('attachments', tr('Выберите запись до 10 минут.'));
    invalid('attachments', tr('Не удалось прочитать запись. Попробуйте WAV или MP3.'));
  }
}

function Attachment({
  listening,
  current,
}: {
  listening: boolean;
  current: Block['assets'][number] | undefined;
}) {
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!listening || !file || !URL.createObjectURL) return;
    const source = URL.createObjectURL(file);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file, listening]);
  const source = file ? url : current && '/api/v2/assets/' + current.id;
  return (
    <>
      <Field
        name="attachments"
        type="file"
        label={listening ? tr('Аудиозапись') : tr('Файл урока')}
        accept={listening ? 'audio/*,.wav,.mp3,.m4a' : 'application/pdf,image/jpeg,image/png,image/webp'}
        onChange={(event) => setFile(event.currentTarget.files?.[0])}
        required={!current}
      />
      <small className="builder-file">
        {listening
          ? typeof OfflineAudioContext === 'undefined'
            ? tr('В этом браузере нужен WAV PCM16, моно, 16 кГц, до 10 минут.')
            : tr('До 10 минут и 32 МБ. Подойдут WAV или MP3.')
          : tr('PDF, JPG, PNG или WebP до 10 МБ. Изображения до 25 Мп.')}
        {current && tr(' Если не выбрать новый файл, останется «{0}».', current.filename)}
      </small>
      {listening && source && (
        <audio controls preload="none" src={source} aria-label={tr('Запись для аудирования')} />
      )}
    </>
  );
}

export function Builder({ room, block }: { room: Teacher; block?: Block }) {
  const [lastKind, setLastKind] = useState<Block['kind']>('gap');
  const version = [
    room.lesson.id,
    room.lesson.material_id,
    room.lesson.version,
    block?.version ?? room.lesson.material_version,
    block?.assignment?.id,
    block?.assignment?.version,
    room.lesson.published,
  ].join('/');
  return (
    <Form
      label={block ? tr('Сохранить новую редакцию') : tr('Добавить блок')}
      reset={!block}
      showOnEdit={!!block}
      version={version}
      commandScope={[room.lesson.id, room.lesson.material_id, block?.id].join('/')}
      replayAfterRefresh
      run={async (data, uuid) => {
        const kind = value(data, 'kind');
        if (!isKind(kind)) invalid('kind', tr('Выберите формат блока.'));
        const spec = {
          kind,
          prompt: value(data, 'prompt'),
          skill: value(data, 'skill'),
          hint: value(data, 'hint'),
          url: value(data, 'url'),
          warmup: data.has('warmup'),
          minutes: number(data, 'minutes'),
          ...answers(data, kind),
        };
        const picked = data.get('attachments');
        if (picked instanceof File && picked.name && !picked.size)
          invalid('attachments', tr('Выбран пустой файл. Выберите другой.'));
        const attachments = files(data);
        const audio =
          kind === 'listening' && attachments[0] ? await listeningFile(data, attachments[0]) : undefined;
        if (!block) setLastKind(kind);
        const input = {
          headers: withKey(uuid),
          ...(attachments.length
            ? {
                bodySerializer: kind === 'listening' ? multipart([], audio) : multipart(attachments),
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
      <BuilderFields room={room} block={block} initial={block?.kind ?? lastKind} />
    </Form>
  );
}

// Form remounts these fields together on reset or when the teacher loads a newer version.
function BuilderFields({
  room,
  block: source,
  initial,
}: {
  room: Teacher;
  block: Block | undefined;
  initial: Block['kind'];
}) {
  const [block] = useState(source);
  const [kind, setKind] = useState(initial);
  const choice = kind === 'choice' || kind === 'multi';
  const numeric = kind === 'order' || kind === 'match';
  const same = kind === block?.kind || (choice && (block?.kind === 'choice' || block?.kind === 'multi'));
  const options = same ? (block?.options ?? []) : [];
  const left = options.filter((item) => item.side !== 'right').map((item) => item.text);
  const rights = options.filter((item) => item.side === 'right');
  const defaults = same
    ? block?.answer_key.map((id) =>
        typeof id === 'string'
          ? id
          : (kind === 'match' ? rights : options).findIndex((item) => item.id === id) + 1,
      )
    : [];
  const [rawTable, setRawTable] = useState(block?.kind === 'table' && !block.options.length);
  const formats = block?.adaptation
    ? ['gap', 'choice']
    : block?.assignment
      ? types.filter(exercise)
      : types;
  return (
    <>
      {block?.assignment && (
        <p className="builder-revision">
          {tr('Ученик начнёт задание заново. Предыдущие ответы и комментарии останутся в истории.')}
          {block.assignment.mode === 'homework' && tr(' Срок и приоритет домашней работы сохранятся.')}
          {block.adaptation && tr(' Примеры для закрепления останутся прежними.')}
        </p>
      )}
      <label>
        {tr('Формат')}
        <select
          name="kind"
          value={kind}
          onChange={(event) => {
            if (isKind(event.target.value)) setKind(event.target.value);
          }}
        >
          {formats.map((item) => (
            <option value={item} key={item}>
              {kindName(item)}
            </option>
          ))}
        </select>
      </label>
      {kind === 'table' && block?.kind !== 'table' && (
        <label>
          <input
            type="checkbox"
            checked={rawTable}
            onChange={(event) => setRawTable(event.target.checked)}
          />
          {tr('Вставить строки через |')}
        </label>
      )}
      <Note
        name="prompt"
        label={
          kind === 'table'
            ? rawTable
              ? tr('Строки таблицы · разделяйте ячейки знаком |')
              : tr('Название таблицы')
            : tr('Текст блока')
        }
        placeholder={kind === 'gap' ? 'The app doesn’t ___ after the update.' : ''}
        defaultValue={block?.prompt}
        maxLength={16000}
        required
      />
      {kind === 'table' && (block?.kind !== 'table' || !rawTable) && (
        <fieldset className="stack" hidden={rawTable} disabled={rawTable}>
          <TableEditor options={options} />
        </fieldset>
      )}
      {kind === 'gap' && <small>{tr('Обозначьте пропуск тремя знаками подчёркивания ___.')}</small>}
      {kind === 'link' && (
        <Field
          name="url"
          type="url"
          label={tr('Ссылка HTTPS')}
          defaultValue={block?.url}
          maxLength={2048}
          required
        />
      )}
      {(kind === 'listening' || kind === 'file') && (
        <Attachment
          key={kind + '-file'}
          listening={kind === 'listening'}
          current={same ? block?.assets[0] : undefined}
        />
      )}
      {choice && <ChoiceOptions multiple={kind === 'multi'} options={left} answers={defaults ?? []} />}
      {numeric && !defaults?.length && (
        <small>
          {kind === 'match'
            ? tr(
                'Введите пары на одинаковых строках двух колонок. Для ученика правая колонка перемешается.',
              )
            : tr('Введите части в правильном порядке. Для ученика они перемешаются.')}
        </small>
      )}
      {(numeric || kind === 'listening') && (
        <Note
          key={kind}
          name="options"
          label={
            kind === 'listening'
              ? tr('Вопросы по одному на строку')
              : kind === 'match'
                ? tr('Левая колонка по одному на строку')
                : tr('Варианты по одному на строку')
          }
          defaultValue={left.join('\n')}
          required
        />
      )}
      {kind === 'match' && (
        <Note
          name="right"
          label={tr('Правая колонка по одному на строку')}
          defaultValue={rights.map((item) => item.text).join('\n')}
          required
        />
      )}
      {numeric && (
        <details key={kind + '-manual'} open={!!defaults?.length}>
          <summary>{tr('Задать порядок вручную')}</summary>
          <input type="hidden" name="saved_order" value={defaults?.join(' ') ?? ''} />
          <Note
            name="key"
            label={
              kind === 'match'
                ? tr('Номера пар справа в порядке левой колонки')
                : tr('Номера правильных вариантов через пробел')
            }
            defaultValue={defaults?.join(' ')}
          />
          <small>
            {defaults?.length
              ? tr(
                  'Очистите поле, чтобы перемешать варианты и сохранить прежний ответ. Если изменили число строк, укажите новые номера.',
                )
              : tr(
                  'С номерами варианты останутся в указанном порядке. Для перемешивания очистите поле.',
                )}
          </small>
        </details>
      )}
      {(kind === 'gap' || kind === 'fix' || kind === 'listening') && (
        <>
          <Note
            key={kind + '-answers'}
            name="key"
            label={
              kind === 'listening' ? tr('Ответы по порядку вопросов') : tr('Ответы по одному на строку')
            }
            defaultValue={defaults?.join('\n')}
            required
          />
          {kind === 'listening' && (
            <small>
              {tr('По одному ответу на вопрос. Варианты разделите знаком |, например bus | by bus.')}
            </small>
          )}
        </>
      )}
      {exercise(kind) && (
        <>
          <Note
            name="hint"
            label={tr('Подсказка ученику')}
            defaultValue={block?.hint}
            maxLength={4000}
          />
          <Field name="skill" label={tr('Навык')} defaultValue={block?.skill} maxLength={120} />
        </>
      )}
      <Field
        name="minutes"
        label={tr('Минут на блок')}
        type="number"
        min={0}
        max={120}
        defaultValue={block?.minutes ?? 0}
      />
      {exercise(kind) && (
        <label>
          <input type="checkbox" name="warmup" defaultChecked={block?.warmup} />
          {tr(' Разминка')}
        </label>
      )}
      {!block && (
        <label>
          <input type="checkbox" name="visible" />
          {room.lesson.published ? tr('Открыть ученику сразу') : tr('Открыть ученику после публикации')}
        </label>
      )}
    </>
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
          label={
            block.visible
              ? tr('Скрыть')
              : lesson.published
                ? tr('Открыть ученику')
                : tr('Открыть после публикации')
          }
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
              {tr('Выше')}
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
              {tr('Ниже')}
            </>
          }
          disabled={index === blocks.length - 1}
          run={() => move(1)}
        />
        <button type="button" className="link" aria-haspopup="dialog" onClick={() => setEditing(true)}>
          {tr('Изменить')}
        </button>
        {!block.assignment && (
          <Form
            secondary
            label={tr('Удалить')}
            version={JSON.stringify(identify(room, block))}
            confirm={tr('Удалить блок из урока?')}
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
      {editing && (
        <Dialog title={tr('Редактирование блока')} variant="sheet" onClose={() => setEditing(false)}>
          <Builder room={room} block={block} />
        </Dialog>
      )}
    </div>
  );
}
