import { tr } from '../../../shared/i18n';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useSessionPortal } from '../../../shared/ui/SessionBoundary';
import { BookMarked } from 'lucide-react';
import type { Body } from '../../../shared/api/client';
import { useLibrary, type TemplateBlock } from '../../../shared/api/library';
import { Field, Note, Empty, Remote, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { TemplatePreview } from '../../../shared/ui/TemplatePreview';

type Question = NonNullable<Body<'/api/v2/assignments'>['adaptation']>['steps'][number];
type Key = 'step1' | 'step2' | 'step3' | 'warmup';

function lines(text: string) {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
function question(data: FormData, key: Key): Question {
  const choice = value(data, key + '-kind') === 'choice';
  return {
    kind: choice ? 'choice' : 'gap',
    prompt: value(data, key + '-prompt'),
    options: choice
      ? lines(value(data, key + '-options')).map((text, index) => ({ id: index + 1, text }))
      : [],
    answer_key: choice ? [Number(value(data, key + '-correct'))] : lines(value(data, key + '-correct')),
    hint: value(data, key + '-hint'),
  };
}

export function readExamples(data: FormData) {
  const filled = (key: Key) => !!value(data, key + '-prompt');
  return {
    hint: value(data, 'hint'),
    explanation: value(data, 'explanation'),
    steps: [
      question(data, 'step1'),
      question(data, 'step2'),
      ...(filled('step3') ? [question(data, 'step3')] : []),
    ],
    warmup: filled('warmup') ? question(data, 'warmup') : null,
  };
}

function ChooseExample({ pick, close }: { pick: (block: TemplateBlock) => void; close: () => void }) {
  const portal = useSessionPortal();
  const library = useLibrary();
  const [filter, setFilter] = useState('');
  return createPortal(
    <Dialog title={tr('Выберите пример')} onClose={close}>
      <Field
        name="search"
        type="search"
        label={tr('Поиск по материалам')}
        value={filter}
        onChange={(event) => setFilter(event.currentTarget.value)}
      />
      <Remote query={library}>
        {(items) => {
          const results = items.flatMap((item) =>
            item.blocks.flatMap((block, index) =>
              (block.kind === 'gap' || block.kind === 'choice') &&
              [item.title, item.folder, item.level, ...(item.tags ?? []), block.prompt]
                .join(' ')
                .toLowerCase()
                .includes(filter.trim().toLowerCase())
                ? [
                    <article className="paper stack" key={item.id + '-' + index}>
                      <strong>{item.title}</strong>
                      <TemplatePreview block={block} />
                      <button type="button" onClick={() => pick(block)}>
                        {tr('Взять пример')}
                      </button>
                    </article>,
                  ]
                : [],
            ),
          );
          return results.length ? (
            results
          ) : (
            <Empty>
              {tr('Нет подходящих заданий. Попробуйте другой запрос или введите свой пример.')}
            </Empty>
          );
        }}
      </Remote>
    </Dialog>,
    portal,
  );
}

function Example({
  id,
  title,
  optional = false,
  changed,
}: {
  id: Key;
  title: string;
  optional?: boolean;
  changed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('gap');
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState('');
  const [answer, setAnswer] = useState('');
  const [selected, setSelected] = useState('');
  const [hint, setHint] = useState('');
  const choice = kind === 'choice';
  const required = !optional || !!prompt.trim();
  const content = choice ? options || selected : answer;
  const choices = lines(options);
  return (
    <fieldset className="paper stack">
      <legend>{title}</legend>
      <button type="button" className="link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <BookMarked size={16} />
        {tr('Из библиотеки')}
      </button>
      {open && (
        <ChooseExample
          close={() => setOpen(false)}
          pick={(block) => {
            const choices = block.options ?? [];
            const key = block.answer_key?.[0];
            setPrompt(block.prompt);
            setHint(block.hint);
            setKind(block.kind);
            setOptions(choices.map((o) => o.text).join('\n'));
            setSelected(
              block.kind === 'choice' ? String(choices.findIndex((o) => o.id === key) + 1) : '',
            );
            setAnswer(block.kind === 'gap' ? (block.answer_key ?? []).join('\n') : '');
            setOpen(false);
            changed();
          }}
        />
      )}
      <label>
        {tr('Тип примера')}
        <select
          name={id + '-kind'}
          value={kind}
          onChange={(event) => setKind(event.currentTarget.value)}
        >
          <option value="gap">{tr('Пропуск')}</option>
          <option value="choice">{tr('Выбор ответа')}</option>
        </select>
      </label>
      <Note
        name={id + '-prompt'}
        label={tr('Задание')}
        required={!optional || !!(content || hint)}
        value={prompt}
        onChange={(event) => setPrompt(event.currentTarget.value)}
      />
      {choice ? (
        <>
          <Note
            name={id + '-options'}
            label={tr('Варианты по одному на строку')}
            value={options}
            required={required}
            onChange={(event) => {
              setOptions(event.currentTarget.value);
              setSelected('');
            }}
          />
          <label>
            {tr('Правильный ответ')}
            <select
              name={id + '-correct'}
              required={required}
              value={selected}
              onChange={(event) => setSelected(event.currentTarget.value)}
            >
              <option value="">{tr('Выберите вариант')}</option>
              {choices.map((text, index) => (
                <option key={index} value={index + 1}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <Note
          name={id + '-correct'}
          label={tr('Правильные ответы по одному на строку')}
          required={required}
          value={answer}
          onChange={(event) => setAnswer(event.currentTarget.value)}
        />
      )}
      <Field
        name={id + '-hint'}
        label={tr('Подсказка к примеру')}
        value={hint}
        onChange={(event) => setHint(event.currentTarget.value)}
      />
    </fieldset>
  );
}

export function Examples({ enabled, changed }: { enabled: boolean; changed: () => void }) {
  return (
    <fieldset className="stack" hidden={!enabled} disabled={!enabled}>
      <Note name="hint" label={tr('Новая подсказка после ошибки')} />
      <Note name="explanation" label={tr('Объяснение после второй ошибки')} required />
      <p>
        {tr('Добавьте два или три разных примера. Разминка останется у вас для следующего занятия.')}
      </p>
      <Example id="step1" title={tr('Пример 1')} changed={changed} />
      <Example id="step2" title={tr('Пример 2')} changed={changed} />
      <Example id="step3" title={tr('Пример 3 · необязательно')} optional changed={changed} />
      <Example id="warmup" title={tr('Разминка · необязательно')} optional changed={changed} />
    </fieldset>
  );
}
