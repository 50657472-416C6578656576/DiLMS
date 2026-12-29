import { locale, tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api, withKey, type Body, type Read } from '../../../shared/api/client';
import { availableData } from '../../../shared/api/queries';
import { useLibrary, type TemplateBlock } from '../../../shared/api/library';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { Form, kindName, Note, Remote } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';

export type Mistake = Read<'/api/v2/students/{student_id}/mistakes'>['items'][number];
export type Teacher = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
type Command = Body<'/api/v2/mistakes/{mistake_id}/warmups'>;
type Entry = Extract<Command, { kind: string }>;
type Question = Pick<Entry, 'kind' | 'prompt' | 'options' | 'answer_key'>;
type Block = Teacher['blocks'][number];
type Props = { item: Mistake; room: Teacher; unavailable: string };

export const categories: Record<string, string> = {
  grammar: tr('Грамматика'),
  vocabulary: tr('Лексика'),
  pronunciation: tr('Произношение'),
  style: tr('Стиль'),
  phrase: tr('Построение фразы'),
  translation: tr('Перевод'),
  other: tr('Прочее'),
};
export function categoryName(category: string) {
  return Object.hasOwn(categories, category) ? categories[category] : category || tr('Прочее');
}

export function repeatDate(day: string) {
  return new Date(day).toLocaleDateString(locale, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function checkable<T extends Block | TemplateBlock>(block: T): block is T & Question {
  return (
    ['gap', 'fix', 'choice', 'multi', 'order', 'match'].includes(block.kind) &&
    !!block.answer_key?.length
  );
}

function QuestionPreview({ question }: { question: Question }) {
  const { kind, prompt, options = [], answer_key } = question;
  const left = options.filter((option) => option.side === 'left');
  const answers = answer_key.map((answer, index) => {
    if (typeof answer === 'string') return answer;
    const label = options.find((option) => option.id === answer)?.text;
    return kind === 'match' ? left[index]?.text + ' → ' + label : label;
  });
  return (
    <div className="hint stack">
      <small>{kindName(kind)}</small>
      <strong className="phrase">{prompt}</strong>
      {!!options.length && <p>{options.map((option) => option.text).join(' · ')}</p>}
      <p>
        {tr('Ключ · ')}
        {answers.join(kind === 'order' ? ' ' : ' · ')}
      </p>
    </div>
  );
}

function normalized(text: string) {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function WarmupEditor({ item, room, unavailable, onAdded }: Props & { onAdded: () => void }) {
  const { lesson, blocks } = room;
  const templates = blocks.filter(checkable);
  const saved = item.branch_version != null ? item.warmup : null;
  const [source, setSource] = useState(saved ? 'saved' : 'new');
  const [blockId, setBlockId] = useState(0);
  const lessonBlock = source === 'lesson' ? templates.find((row) => row.id === blockId) : undefined;
  const [picked, setPicked] = useState('');
  const library = useLibrary(source === 'library');
  const bank = (source === 'library' ? (availableData(library) ?? []) : []).flatMap((template) => {
    if (template.category !== 'exercise') return [];
    return template.blocks.flatMap((block, index) => {
      if (!checkable(block)) return [];
      return [
        {
          id: template.id + '/' + index,
          version: template.version,
          title: [template.level, template.title].filter(Boolean).join(' · '),
          block,
        },
      ];
    });
  });
  const exercise = bank.find((row) => row.id === picked);
  const block = lessonBlock ?? exercise?.block;
  const [drafts, setDrafts] = useState<Record<string, { prompt?: string; answers?: string }>>({});
  const draftKey = exercise
    ? 'library/' + exercise.id + '/' + exercise.version
    : lessonBlock
      ? String(lessonBlock.id)
      : 'new';
  const draft = drafts[draftKey];
  const prompt = draft?.prompt ?? block?.prompt ?? '';
  const answers = draft?.answers ?? block?.answer_key.join('\n') ?? '';
  const [review, setReview] = useState<{ version: string; question: Question; body: Command }>();
  const [changed, setChanged] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const selector = useRef<HTMLSelectElement>(null);
  useWarnOnLeave(changed);
  useLayoutEffect(() => {
    (review ? heading.current : selector.current)?.focus();
  }, [review]);

  const version = [
    item.version,
    lesson.version,
    lesson.material_version,
    source === 'saved' ? item.branch_version : null,
    lessonBlock?.revision_id,
    lessonBlock?.version,
    exercise?.id,
    exercise?.version,
  ].join('/');
  const planned = lesson.status === 'planned';
  const stale = !!review && review.version !== version;
  const textKey = !block || block.kind === 'gap' || block.kind === 'fix';
  const entry: Question = {
    kind: block?.kind ?? 'gap',
    prompt: prompt.trim(),
    options: block?.options ?? [],
    answer_key: textKey
      ? answers
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
      : block.answer_key,
  };
  const question = source === 'saved' ? saved : source !== 'new' && !block ? null : entry;
  // Django also checks past revisions, previously used warmups and adaptation steps.
  const duplicate =
    question && blocks.some((row) => normalized(row.prompt) === normalized(question.prompt));
  const tooLong = source !== 'saved' && Array.from(prompt).length > 4000;
  const ready =
    question &&
    question.prompt.trim() &&
    question.answer_key.length &&
    question.answer_key.length <= 100 &&
    !duplicate &&
    !tooLong;
  return (
    <div className="stack" data-dirty={changed || undefined}>
      {!planned && <p role="alert">{tr('Урок больше не запланирован. Добавить разминку нельзя.')}</p>}
      {planned && unavailable && <p role="alert">{unavailable}</p>}
      {review ? (
        <Form
          key="confirm"
          label={tr('Добавить скрытый блок')}
          disabled={!planned || !!unavailable}
          replayAfterRefresh
          previewError={
            planned &&
            stale &&
            tr('Урок, источник или запись изменились. Вернитесь к заданию и проверьте его ещё раз.')
          }
          actions={
            <button type="button" className="quiet" onClick={() => setReview(undefined)}>
              {tr('Изменить задание')}
            </button>
          }
          run={async (_, key) => {
            await api.POST('/api/v2/mistakes/{mistake_id}/warmups', {
              params: { path: { mistake_id: item.id } },
              headers: withKey(key),
              body: review.body,
            });
            onAdded();
          }}
        >
          <h3 ref={heading} tabIndex={-1}>
            {tr('Предпросмотр разминки')}
          </h3>
          <QuestionPreview question={review.question} />
          {'from_adaptation' in review.body && saved?.hint && !stale && (
            <p>
              {tr('Подсказка · ')}
              {saved.hint}
            </p>
          )}
          <p>
            {tr('В уроке «')}
            {lesson.title || tr('Без темы')}
            {tr(
              '» появится скрытый блок. Ученик увидит задание, когда вы его откроете. Запись об ошибке останется в вашем журнале.',
            )}
          </p>
          {block?.hint && <small>{tr('Подсказка из исходного задания не переносится.')}</small>}
        </Form>
      ) : (
        <Form
          key="edit"
          label={tr('Предпросмотр')}
          refresh={false}
          track={false}
          disabled={!planned || !!unavailable || !ready}
          onEdit={() => setChanged(true)}
          run={async () => {
            if (!question || !ready) return;
            const target = {
              expected_version: item.version,
              lesson_id: lesson.id,
              lesson_version: lesson.version,
              material_id: lesson.material_id,
              material_version: lesson.material_version,
            };
            const body: Command =
              source === 'saved' && item.branch_version != null
                ? { ...target, from_adaptation: true, branch_version: item.branch_version }
                : { ...target, ...entry };
            setReview({ version, question, body });
          }}
        >
          <p>
            {tr('Навык · ')}
            {item.skill || categoryName(item.category)}
          </p>
          <label>
            {tr('Источник задания')}
            <select
              ref={selector}
              data-autofocus
              value={source}
              onChange={(event) => setSource(event.currentTarget.value)}
            >
              {(saved || source === 'saved') && (
                <option value="saved" disabled={!saved}>
                  {tr('Сохранённый пример')}
                </option>
              )}
              <option value="library">{tr('Банк заданий')}</option>
              <option value="lesson" disabled={!templates.length}>
                {tr('Из блоков урока')}
              </option>
              <option value="new">{tr('Новый вопрос')}</option>
            </select>
          </label>
          {source === 'saved' &&
            (saved ? (
              <p className="phrase">{saved.prompt}</p>
            ) : (
              <p role="alert">{tr('Сохранённый пример недоступен. Выберите другой источник.')}</p>
            ))}
          {source === 'library' && (
            <Remote query={library}>
              {() =>
                bank.length ? (
                  <label>
                    {tr('Упражнение из банка')}
                    <select
                      required
                      value={exercise?.id ?? ''}
                      onChange={(event) => setPicked(event.currentTarget.value)}
                    >
                      <option value="">{tr('Выберите упражнение')}</option>
                      {bank.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.title} · {kindName(row.block.kind)} · {row.block.prompt}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p>
                    {tr(
                      'В банке пока нет упражнений с автопроверкой. Создайте новый вопрос или проверьте навык устно.',
                    )}
                  </p>
                )
              }
            </Remote>
          )}
          {source === 'lesson' && (
            <label>
              {tr('Упражнение урока')}
              <select
                required
                value={lessonBlock?.id ?? ''}
                onChange={(event) => setBlockId(Number(event.currentTarget.value))}
              >
                <option value="">{tr('Выберите упражнение')}</option>
                {templates.map((row) => (
                  <option key={row.id} value={row.id}>
                    {kindName(row.kind)} · {row.prompt}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(source === 'new' || block) && (
            <>
              {block && !textKey && <QuestionPreview question={block} />}
              {lessonBlock && (
                <small>{tr('Измените вопрос для разминки. Тип задания сохранится.')}</small>
              )}
              <Note
                name="prompt"
                label={block ? tr('Новая формулировка') : tr('Новый вопрос с пропуском')}
                required
                maxLength={4000}
                value={prompt}
                onChange={(event) =>
                  setDrafts({ ...drafts, [draftKey]: { ...draft, prompt: event.currentTarget.value } })
                }
              />
              {textKey && (
                <>
                  <Note
                    name="key"
                    label={tr('Правильный ответ')}
                    required
                    value={answers}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [draftKey]: { ...draft, answers: event.currentTarget.value },
                      })
                    }
                  />
                  <small>{tr('До 100 допустимых ответов, каждый с новой строки.')}</small>
                </>
              )}
            </>
          )}
          {duplicate && (
            <small>
              {tr('Такой вопрос уже есть в уроке.')}{' '}
              {source === 'saved'
                ? tr('Выберите другой источник.')
                : tr('Используйте другую формулировку.')}
            </small>
          )}
          {tooLong && <p role="alert">{tr('Сократите вопрос до 4000 символов.')}</p>}
          {question && question.answer_key.length > 100 && (
            <p role="alert">{tr('Оставьте не более 100 ответов.')}</p>
          )}
        </Form>
      )}
    </div>
  );
}

export function WarmupItem({ item, room, unavailable, children }: Props & { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <article className="stack">
      <div>
        <h3>{item.skill || categoryName(item.category)}</h3>
        <p className="answer">
          {item.manual_answer ||
            (item.assignment_id
              ? tr('Домашняя работа · Ответ в истории')
              : tr('Исходный ответ недоступен'))}
          {item.correction && ' → ' + item.correction}
        </p>
        {item.due && (
          <small>
            {tr('К повторению · ')}
            {repeatDate(item.due)}
          </small>
        )}
      </div>
      {room.lesson.status === 'planned' &&
        (unavailable ? (
          <small>{unavailable}</small>
        ) : (
          <>
            {item.warmup && item.branch_version != null ? (
              <p>{item.warmup.prompt}</p>
            ) : (
              <small>{tr('Выберите пример из банка, напишите вопрос или проверьте навык устно.')}</small>
            )}
            <button
              ref={trigger}
              aria-haspopup="dialog"
              type="button"
              className="quiet"
              onClick={() => {
                setAdded(false);
                setOpen(true);
              }}
            >
              {item.warmup && item.branch_version != null
                ? tr('Проверить задание')
                : tr('Подготовить разминку')}
            </button>
          </>
        ))}
      {children}
      {added && (
        <p role="status">{tr('Разминка добавлена. Откройте блок в уроке, когда будете готовы.')}</p>
      )}
      {open && (
        <Dialog title={tr('Разминка по ошибке')} returnFocus={trigger} onClose={() => setOpen(false)}>
          <WarmupEditor
            item={item}
            room={room}
            unavailable={unavailable}
            onAdded={() => {
              setOpen(false);
              setAdded(true);
            }}
          />
        </Dialog>
      )}
    </article>
  );
}
