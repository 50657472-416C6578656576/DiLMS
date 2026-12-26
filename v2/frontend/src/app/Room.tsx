import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Eye, LockKeyhole } from 'lucide-react';
import {
  Controls,
  tableRows,
  getRoom,
  Tools,
  Publish,
  type Room as LessonRoom,
} from '../features/content';
import { useEvents, Classroom } from '../features/classroom';
import { Homework, Practice } from '../features/practice';
import { Words } from '../features/vocabulary';
import { Warmups, Bookmark } from '../features/progress';
import { Drafts } from '../features/integrations';
import { Voice } from '../features/media';
import { useAccount, useRead } from '../shared/api/queries';
import { RequestError } from '../shared/api/client';
import { go, safeUrl } from '../shared/lib/navigation';
import { dateLabel } from '../shared/lib/time';
import { Assets } from '../shared/ui/Assets';
import { Remote, Empty, kindName } from '../shared/ui';

function Navigation({ room, id }: { room: LessonRoom; id: number }) {
  const bar = useRef<HTMLDivElement>(null);
  const url = (room.role === 'preview' ? 'preview/' : 'lesson/') + room.lesson.id + '/';
  const selected = room.blocks.findIndex((block) => block.id === id);
  useEffect(() => {
    if (!id) return;
    const element = document.getElementById('block-' + id);
    if (element) {
      element.scrollIntoView({ block: 'start' });
      element.focus({ preventScroll: true });
    }
  }, [id, room.lesson.id]);
  if (room.blocks.length < 2) return null;
  return (
    <div className="block-nav">
      <div
        className="numbers"
        ref={bar}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          const buttons = Array.from(bar.current?.querySelectorAll('button') ?? []);
          const index = buttons.findIndex((button) => button === event.target);
          const delta = event.key === 'ArrowRight' ? 1 : -1;
          buttons[(index + delta + buttons.length) % buttons.length]?.focus();
          event.preventDefault();
        }}
      >
        {room.blocks.map((block, index) => (
          <button
            key={block.id}
            onClick={() => go(url + block.id)}
            className={'quiet ' + ('visible' in block && !block.visible ? 'hidden-block' : '')}
            aria-current={index === Math.max(0, selected) ? 'step' : undefined}
          >
            {index + 1}
          </button>
        ))}
      </div>
      <select
        aria-label="Блоки"
        value={selected < 0 ? '' : id}
        onChange={(event) => go(url + event.currentTarget.value)}
      >
        <option value="" disabled>
          Блоки
        </option>
        {room.blocks.map((block, index) => (
          <option value={block.id} key={block.id}>
            {index + 1}. {block.prompt.slice(0, 50)}
          </option>
        ))}
      </select>
    </div>
  );
}
function Lesson({ room, id, connected }: { room: LessonRoom; id: number; connected: boolean }) {
  const { timezone } = useAccount();
  const [panel, setPanel] = useState('');
  const { lesson } = room;
  const teacher = room.role === 'teacher';
  const preview = room.role === 'preview';
  const call = 'call_url' in lesson ? safeUrl(lesson.call_url) : null;
  const priority = room.blocks.find((block) => block.assignment?.priority)?.assignment?.id ?? null;
  return (
    <main className="stack">
      <div className="inline between">
        {preview ? (
          <a href={'#lesson/' + lesson.id}>← Вернуться к редактору</a>
        ) : (
          <a href="#calendar">← Уроки</a>
        )}
        {!preview && (
          <span className="eyebrow">
            <span className={'dot ' + (connected ? '' : 'muted')} />
            {connected ? 'На связи' : 'Сверяем по сети'}
          </span>
        )}
      </div>
      <div className="inline between">
        <div>
          <h1>{lesson.title || 'Без темы'}</h1>
          <p>
            {dateLabel(lesson.start, timezone)} · {lesson.duration} мин
          </p>
        </div>
        <div className="inline">
          {call && (
            <a className="button quiet" target="_blank" rel="noreferrer" href={call}>
              Внешний звонок <ExternalLink size={16} />
            </a>
          )}
          {teacher && (
            <>
              <a className="inline" href={'#preview/' + lesson.id}>
                <Eye size={16} />
                Предпросмотр
              </a>
              <Publish room={room} />
            </>
          )}
          {preview && <span className="badge">Предпросмотр</span>}
        </div>
      </div>
      {!preview && (
        <div className="inline">
          {(teacher ? ['Словарь', 'Предложения', 'Разминка'] : ['Словарь']).map((label) => (
            <button
              className="quiet"
              key={label}
              aria-expanded={panel === label}
              onClick={() => setPanel(panel === label ? '' : label)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {!preview && panel === 'Словарь' && (
        <Words
          room={room}
          student_id={lesson.student_id}
          bookmark={(entry_id) =>
            teacher ? null : <Bookmark student_id={lesson.student_id} source={{ entry_id }} />
          }
        />
      )}
      {teacher && panel === 'Предложения' && <Drafts room={room} />}
      {teacher && panel === 'Разминка' && (
        <section className="paper private stack">
          <h2>Разминка · Только мне</h2>
          <Warmups room={room} />
        </section>
      )}
      {!preview && <Classroom room={room} connected={connected} />}
      <div className={teacher ? 'workspace' : 'reading'}>
        <div className="stack">
          <Navigation room={room} id={id} />
          {!room.blocks.length && (
            <Empty>
              {teacher
                ? 'Добавьте текст или упражнение в конструкторе.'
                : 'Здесь пока нет открытых материалов.'}
            </Empty>
          )}
          {room.blocks.map((block, index) => {
            const editable = teacher ? room.blocks[index] : undefined;
            const link = safeUrl(block.url);
            return (
              <article
                className={'paper stack block ' + (editable && !editable.visible ? 'hidden-block' : '')}
                id={'block-' + block.id}
                tabIndex={-1}
                key={block.id}
              >
                <div className="inline between">
                  <div className="eyebrow">
                    {index + 1} · {kindName(block.kind)} {editable?.warmup && '· Разминка'}
                  </div>
                  {editable && !editable.visible && (
                    <small className="inline">
                      <LockKeyhole size={15} /> Скрыто
                    </small>
                  )}
                </div>
                {block.kind === 'table' ? (
                  <div className="table">
                    <table>
                      {!!block.options.length && <caption>{block.prompt}</caption>}
                      <tbody>
                        {tableRows(block.prompt, block.options).map((line, i) => (
                          <tr key={i}>
                            {line.map((cell, j) => (
                              <td key={j}>{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="phrase">{block.prompt}</p>
                )}
                {link && (
                  <a target="_blank" rel="noreferrer" href={link}>
                    {link}
                  </a>
                )}
                <Assets items={block.assets} />
                {room.role === 'student' && (
                  <Bookmark
                    student_id={lesson.student_id}
                    source={{
                      block_revision_id: block.revision_id,
                      fragment: block.prompt.slice(0, 500),
                    }}
                  />
                )}
                {(teacher || preview || !block.assignment) &&
                  block.kind !== 'table' &&
                  !!block.options.length && (
                    <ol>
                      {block.options.map((item) => (
                        <li key={item.id}>{item.text}</li>
                      ))}
                    </ol>
                  )}
                {editable && teacher && (
                  <>
                    <Controls room={room} block={editable} />
                    {(!!editable.answer_key.length || !!editable.hint) && (
                      <details className="private">
                        <summary>Ключ и подсказка · Только мне</summary>
                        <p>
                          {editable.answer_key
                            .map((k) => editable.options.find((item) => item.id === k)?.text ?? k)
                            .join(' · ')}
                        </p>
                        <p>{editable.hint}</p>
                      </details>
                    )}
                    <Homework room={room} block={editable} />
                  </>
                )}
                {!preview && block.assignment && (
                  <Practice
                    key={block.assignment.id}
                    work={block.assignment}
                    priority={priority}
                    voice={(file, attach) => <Voice file={file} attach={attach} />}
                  />
                )}
              </article>
            );
          })}
          {room.summary && (
            <section className="paper stack">
              <h2>Общий конспект</h2>
              <p className="answer">{room.summary}</p>
            </section>
          )}
        </div>
        {teacher && <Tools room={room} key={lesson.material_id} />}
      </div>
    </main>
  );
}
export default function Room({
  id,
  preview,
  blockId,
}: {
  id: number;
  preview: boolean;
  blockId: number;
}) {
  const user = useAccount();
  const query = useRead(
    ['lesson', id, preview ? 'preview' : 'room'],
    (signal) => getRoom(id, preview, signal),
    preview ? undefined : 20_000,
  );
  const denied = query.error instanceof RequestError && query.error.denied;
  const connected = useEvents(id, !preview && !denied && query.data?.role === user.role);
  useEffect(() => {
    if (preview || connected || denied) return;
    const timer = setInterval(() => {
      if (!document.hidden && !query.isFetching) void query.refetch();
    }, 2000);
    return () => clearInterval(timer);
  }, [preview, connected, denied, query.isFetching, query.refetch]);
  return (
    <Remote query={query}>
      {(room) =>
        room.role === (preview ? 'preview' : user.role) ? (
          <Lesson room={room} id={blockId} connected={connected} />
        ) : (
          <p role="alert">Закрыто для вашей роли</p>
        )
      }
    </Remote>
  );
}
