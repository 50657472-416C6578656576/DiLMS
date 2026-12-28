import { useLayoutEffect, useRef, useState } from 'react';
import { api, withKey, type Body, type Read } from '../../../shared/api/client';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { Form, kindName, Note } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';

export type Mistake = Read<'/api/v2/students/{student_id}/mistakes'>['items'][number];
export type Teacher = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
type Command = Body<'/api/v2/mistakes/{mistake_id}/warmups'>;
type Entry = Extract<Command, { kind: string }>;
type Question = Pick<Entry, 'kind' | 'prompt' | 'options' | 'answer_key'>;
type Block = Teacher['blocks'][number];
type Props = { item: Mistake; room: Teacher };

function checkable(block: Block): block is Block & { kind: Entry['kind'] } {
  return (
    ['gap', 'fix', 'choice', 'multi', 'order', 'match'].includes(block.kind) &&
    block.answer_key.length > 0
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
      <p>Ключ · {answers.join(kind === 'order' ? ' ' : ' · ')}</p>
    </div>
  );
}

function normalized(text: string) {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function WarmupEditor({ item, room, onAdded }: Props & { onAdded: () => void }) {
  const { lesson, blocks } = room;
  const templates = blocks.filter(checkable);
  const saved = item.branch_version != null ? item.warmup : null;
  const [source, setSource] = useState(saved ? 'saved' : 'new');
  const [blockId, setBlockId] = useState(0);
  const block = source === 'lesson' ? templates.find((row) => row.id === blockId) : undefined;
  const [drafts, setDrafts] = useState<Record<string, { prompt?: string; answers?: string }>>({});
  const draftKey = block ? String(block.id) : 'new';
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
    block?.revision_id,
    block?.version,
  ].join('/');
  const planned = lesson.status === 'planned';
  const stale = review && review.version !== version;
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
  const question = source === 'saved' ? saved : source === 'lesson' && !block ? null : entry;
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
      {!planned && <p role="alert">Урок больше не запланирован. Добавить разминку нельзя.</p>}
      {review ? (
        <Form
          key="confirm"
          label="Добавить скрытый блок"
          disabled={!planned || !!stale}
          actions={
            <button type="button" className="quiet" onClick={() => setReview(undefined)}>
              Изменить задание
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
            Предпросмотр разминки
          </h3>
          <QuestionPreview question={review.question} />
          {'from_adaptation' in review.body && saved?.hint && !stale && <p>Подсказка · {saved.hint}</p>}
          <p>
            В уроке «{lesson.title || 'Без темы'}» появится скрытый блок. Ученик увидит задание, когда вы
            его откроете. Запись об ошибке останется в вашем журнале.
          </p>
          {planned && stale && (
            <p role="alert">Урок или запись изменились. Вернитесь к заданию и проверьте его ещё раз.</p>
          )}
        </Form>
      ) : (
        <Form
          key="edit"
          label="Предпросмотр"
          refresh={false}
          track={false}
          disabled={!planned || !ready}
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
          <p>Навык · {item.skill || item.category}</p>
          <label>
            Источник задания
            <select
              ref={selector}
              data-autofocus
              value={source}
              onChange={(event) => setSource(event.currentTarget.value)}
            >
              {(saved || source === 'saved') && (
                <option value="saved" disabled={!saved}>
                  Сохранённый пример
                </option>
              )}
              <option value="lesson" disabled={!templates.length}>
                Из блоков урока
              </option>
              <option value="new">Новый вопрос</option>
            </select>
          </label>
          {source === 'saved' &&
            (saved ? (
              <p className="phrase">{saved.prompt}</p>
            ) : (
              <p role="alert">Сохранённый пример недоступен. Выберите другой источник.</p>
            ))}
          {source === 'lesson' && (
            <label>
              Упражнение урока
              <select
                required
                value={block?.id ?? ''}
                onChange={(event) => setBlockId(Number(event.currentTarget.value))}
              >
                <option value="">Выберите упражнение</option>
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
              {block && <small>Измените вопрос для разминки. Тип задания сохранится.</small>}
              <Note
                name="prompt"
                label={block ? 'Новая формулировка' : 'Новый вопрос с пропуском'}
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
                    label="Правильный ответ"
                    required
                    value={answers}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [draftKey]: { ...draft, answers: event.currentTarget.value },
                      })
                    }
                  />
                  <small>До 100 допустимых ответов, каждый с новой строки.</small>
                </>
              )}
            </>
          )}
          {duplicate && (
            <small>
              Такой вопрос уже есть в уроке.{' '}
              {source === 'saved' ? 'Выберите другой источник.' : 'Используйте другую формулировку.'}
            </small>
          )}
          {tooLong && <p role="alert">Сократите вопрос до 4000 символов.</p>}
          {question && question.answer_key.length > 100 && (
            <p role="alert">Оставьте не более 100 ответов.</p>
          )}
        </Form>
      )}
    </div>
  );
}

export function WarmupItem({ item, room }: Props) {
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <article className="entry stack">
      <div>
        <h3>{item.skill || item.category}</h3>
        <p>
          {item.manual_answer || 'Попытка ' + item.attempt_id}
          {item.correction && ' → ' + item.correction}
        </p>
        {item.due && <small>К повторению · {item.due}</small>}
      </div>
      {room.lesson.status === 'planned' && (
        <button
          ref={trigger}
          aria-haspopup="dialog"
          type="button"
          className="quiet"
          onClick={() => setOpen(true)}
        >
          {item.warmup && item.branch_version != null ? 'Проверить задание' : 'Подготовить разминку'}
        </button>
      )}
      {added && <p role="status">Разминка добавлена. Откройте блок в уроке, когда будете готовы.</p>}
      {open && (
        <Dialog title="Разминка по ошибке" returnFocus={trigger} onClose={() => setOpen(false)}>
          <WarmupEditor
            item={item}
            room={room}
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
