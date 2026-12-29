import { tr } from '../../../shared/i18n';
import { useRef, useState, type Ref } from 'react';
import { ClipboardPaste, Copy, FileUp } from 'lucide-react';
import { api, read, RequestError, withKey } from '../../../shared/api/client';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { Field, Form, Note, value } from '../../../shared/ui';
import { imported } from '../model/import';
import { CopyValue } from './CopyValue';

const maxBytes = 256 * 1024;
const tooLarge = tr('Размер пакета превышает 256 КБ. Разделите его на несколько частей.');

function promptFor(topic: string, level: string, count: number) {
  return tr(
    'Подготовь материалы по английскому языку для уровня {0}. Тема — {1}.\nКоличество блоков — {2}. Используй вымышленные ситуации без персональных данных, ссылок, разметки и угловых скобок.\nВерни только JSON без Markdown и пояснений. Формат пакета — {"title":"Короткое название","blocks":[...]}.\nПодставь свои примеры в подходящие форматы блоков.\n{"kind":"text","prompt":"Remember to use the present simple for habits."}\n{"kind":"gap","prompt":"She ___ tea every morning. (drink)","accepted":["drinks"]}\n{"kind":"choice","prompt":"Choose the past form of go.","choices":["goes","went","going"],"accepted":["went"]}\n{"kind":"open","prompt":"Describe your morning routine."}\nУ gap ровно один пропуск ___ и список верных ответов accepted. У choice от 2 до 20 разных вариантов и ровно один правильный ответ из них в accepted. Можно добавить поле hint с короткой подсказкой на русском без ответа. Не добавляй других полей.',
    level,
    JSON.stringify(topic.trim()),
    count,
  );
}

function parseDraft(text: string, topic: string) {
  if (new TextEncoder().encode(text).length > maxBytes)
    throw new RequestError(422, 'draft.size', tooLarge);
  let input: unknown;
  try {
    input = JSON.parse(text.trim());
  } catch {
    throw new RequestError(
      422,
      'draft.json',
      tr('Проверьте кавычки и запятые в JSON. Уберите пояснения и разметку Markdown.'),
    );
  }
  if (
    Array.isArray(input) ||
    (input && typeof input === 'object' && 'kind' in input && !('blocks' in input))
  ) {
    const blocks: unknown[] = Array.isArray(input) ? input : [input];
    const first = blocks[0];
    const prompt =
      first && typeof first === 'object' && 'prompt' in first && typeof first.prompt === 'string'
        ? first.prompt
        : '';
    input = {
      title:
        topic.trim() || Array.from(prompt.trim()).slice(0, 100).join('') || tr('Подборка упражнений'),
      blocks,
    };
  }
  // Apply the same allowlist to packages, arrays and single blocks.
  const result = imported(JSON.stringify(input));
  if (!result.blocks.length || result.blocks.length > 30)
    throw new RequestError(422, 'draft.blocks', tr('В подборке должно быть от 1 до 30 блоков.'));
  if (!result.title.trim() || Array.from(result.title).length > 240)
    throw new RequestError(
      422,
      'draft.title',
      tr('Укажите в title название длиной от 1 до 240 символов.'),
    );
  return result;
}

function Prompt({ topic, onTopic }: { topic: string; onTopic: (text: string) => void }) {
  const [level, setLevel] = useState('A2');
  const [count, setCount] = useState('5');
  const valid = Number.isInteger(Number(count)) && Number(count) >= 1 && Number(count) <= 30;
  const prompt = topic.trim() && valid ? promptFor(topic, level, Number(count)) : '';
  return (
    <div className="stack">
      <p>{tr('Укажите тему без имён и личных данных. Скопируйте запрос в свой чат.')}</p>
      <Field
        name="topic"
        label={tr('Тема подборки')}
        maxLength={240}
        placeholder={tr('Например, заказ в кафе')}
        value={topic}
        onChange={(event) => onTopic(event.target.value)}
      />
      <div className="draft-options">
        <label>
          {tr('Уровень английского')}
          <select value={level} onChange={(event) => setLevel(event.target.value)}>
            {['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <Field
          name="count"
          label={tr('Количество блоков')}
          type="number"
          min={1}
          max={30}
          value={count}
          onChange={(event) => setCount(event.target.value)}
        />
      </div>
      {!valid && (
        <p className="problem" role="alert">
          {tr('Укажите целое число от 1 до 30.')}
        </p>
      )}
      {prompt ? (
        <CopyValue
          key={prompt}
          text={prompt}
          label={tr('Скопировать запрос')}
          preview={tr('Текст запроса')}
        />
      ) : (
        <button type="button" className="quiet" disabled>
          <Copy size={16} />
          {tr('Скопировать запрос')}
        </button>
      )}
    </div>
  );
}

export function DraftComposer({
  lessonId,
  support,
  importRef,
  onCreated,
}: {
  lessonId: number | undefined;
  support: boolean;
  importRef: Ref<HTMLDetailsElement> | undefined;
  onCreated: (id: number) => void;
}) {
  const [topic, setTopic] = useState('');
  const [raw, setRaw] = useState('');
  const [reading, setReading] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const [sourceRevision, setSourceRevision] = useState(0);
  const pending = useRef<{ payload: string; key: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useWarnOnLeave(!!raw.trim());
  async function load(file?: File) {
    setReading(true);
    setSourceError('');
    try {
      if (file && file.size > maxBytes) return setSourceError(tooLarge);
      const text = file ? await file.text() : await navigator.clipboard.readText();
      if (!text.trim()) return setSourceError(file ? tr('Файл пуст.') : tr('Буфер обмена пуст.'));
      if (new TextEncoder().encode(text).length > maxBytes) return setSourceError(tooLarge);
      setRaw(text);
      if (text !== raw) setSourceRevision((revision) => revision + 1);
    } catch {
      setSourceError(
        file
          ? tr('Не удалось прочитать файл. Выберите JSON в кодировке UTF-8.')
          : tr('Нет доступа к буферу обмена. Вставьте JSON вручную в поле.'),
      );
    } finally {
      setReading(false);
    }
  }

  const prompt = <Prompt topic={topic} onTopic={setTopic} />;
  const form = (
    <Form
      label={tr('Добавить черновик')}
      disabled={reading || !raw.trim() || !!sourceError}
      track={false}
      commandScope={lessonId + '/' + sourceRevision + '/' + topic.trim()}
      success={
        support
          ? tr('Черновик передан преподавателю.')
          : tr('Черновик добавлен в список. Ученик его пока не видит.')
      }
      run={async (data, key) => {
        const body = { ...parseDraft(value(data, 'draft'), topic), lesson_id: lessonId ?? null };
        // Re-selecting or reformatting the same JSON can reset Form's retry snapshot.
        // Match the exact teaching data sent to the server until it acknowledges the import.
        const payload = JSON.stringify(body);
        if (pending.current?.payload !== payload) pending.current = { payload, key };
        const result = await read(
          api.POST('/api/v2/drafts', { headers: withKey(pending.current.key), body }),
        );
        pending.current = null;
        setRaw('');
        onCreated(result.id);
      }}
    >
      <p>
        {support
          ? tr('Черновик попадёт в очередь преподавателя. Только он может выдать задания ученику.')
          : tr(
              'Подойдёт пакет с title и blocks, массив или одно упражнение. Ученик не увидит черновик.',
            )}
      </p>
      <div className="inline draft-sources">
        <button className="link" type="button" disabled={reading} onClick={() => void load()}>
          <ClipboardPaste size={17} />
          {tr('Вставить из буфера')}
        </button>
        <button
          className="link"
          type="button"
          disabled={reading}
          onClick={() => fileInput.current?.click()}
        >
          <FileUp size={17} />
          {tr('Загрузить файл')}
        </button>
        <input
          hidden
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          aria-label={tr('Файл JSON')}
          onChange={(event) => {
            event.stopPropagation();
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void load(file);
          }}
        />
      </div>
      <Note
        name="draft"
        label={tr('Предложение в формате JSON')}
        placeholder={tr('{"title":"Вопрос","blocks":[{"kind":"open","prompt":"How was your day?"}]}')}
        value={raw}
        onChange={(event) => {
          setRaw(event.target.value);
          setSourceError('');
        }}
        rows={5}
        spellCheck={false}
        required
        disabled={reading}
      />
      <small>{tr('До 30 блоков, не больше 256 КБ. Без имён и личных данных.')}</small>
      {reading && <p role="status">{tr('Читаем JSON…')}</p>}
      {sourceError && (
        <p className="problem" role="alert">
          {sourceError}
        </p>
      )}
    </Form>
  );
  if (lessonId || importRef)
    return (
      <details ref={importRef}>
        <summary>{tr('Импортировать из чата')}</summary>
        <div className="stack">
          <details className="draft-prompt">
            <summary>{tr('Подготовьте запрос')}</summary>
            {prompt}
          </details>
          {form}
        </div>
      </details>
    );
  return (
    <div className="columns draft-composer">
      <section className="paper stack draft-prompt">
        <div className="eyebrow">{tr('01 · По желанию')}</div>
        <h2>{tr('Подготовьте запрос')}</h2>
        {prompt}
      </section>
      <section className="paper stack">
        <div className="eyebrow">{tr('02 · Импорт JSON')}</div>
        <h2>{tr('Импортировать из чата')}</h2>
        {form}
      </section>
    </div>
  );
}
