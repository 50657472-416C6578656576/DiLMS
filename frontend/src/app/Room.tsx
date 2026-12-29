import { tr } from '../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Eye, LockKeyhole } from 'lucide-react';
import {
  Controls,
  ContentTable,
  getRoom,
  Tools,
  Publish,
  type Room as LessonRoom,
} from '../features/content';
import { useEvents, BlockNavigation, Classroom } from '../features/classroom';
import { listStudents } from '../features/identity';
import { Homework, Practice } from '../features/practice';
import { Words } from '../features/vocabulary';
import { Warmups, Bookmark } from '../features/progress';
import { Drafts } from '../features/integrations';
import { Dialog } from '../shared/ui/Dialog';
import { Voice } from '../features/media';
import { useAccount, useRead } from '../shared/api/queries';
import { RequestError } from '../shared/api/client';
import { safeUrl } from '../shared/lib/navigation';
import { dateLabel, local } from '../shared/lib/time';
import { Assets } from '../shared/ui/Assets';
import { QuestionCount } from './shell/PupilNavigation';
import { Remote, Empty, Problem, kindName, statusName } from '../shared/ui';
import { OwnerLink, EditMeeting } from './teacher/MeetingDetails';
import './Room.css';

// Both roles observe the same confirmed attempts, even if the submit response was lost.
function useAnswerReaction(room: LessonRoom, focused: boolean, id: number) {
  type Result = { attempt: number; completed: number };
  const lastAttempts = useRef<Map<number, Result> | null>(null);
  useEffect(() => {
    if (room.role === 'preview') return;
    const previous = lastAttempts.current;
    const latest = new Map<number, Result>();
    let celebrate = false;
    for (const block of room.blocks) {
      const work = block.assignment;
      if (!work || (focused && block.id !== id)) continue;
      const last = previous?.get(work.id);
      const completed = work.adaptation?.completed ?? 0;
      if (
        last &&
        (completed > last.completed ||
          work.attempts.some((attempt) => attempt.id > last.attempt && attempt.correct))
      )
        celebrate = true;
      latest.set(work.id, {
        attempt: Math.max(last?.attempt ?? 0, ...work.attempts.map((attempt) => attempt.id)),
        completed: Math.max(last?.completed ?? 0, completed),
      });
    }
    lastAttempts.current = latest;
    if (celebrate && !document.hidden) window.dispatchEvent(new Event('answer-correct'));
  }, [room, focused, id]);
}

function WorkOwner({ id }: { id: number }) {
  const students = useRead(['students', false], (signal) => listStudents(signal));
  const owner = students.data?.find((person) => person.id === id);
  return owner ? <strong>{owner.name} · </strong> : null;
}

function ReturnLink({ to, teacher }: { to: string; teacher: boolean }) {
  const label = to.startsWith('#bookmarks')
    ? tr('На потом')
    : to === '#inbox'
      ? tr('Уведомления')
      : to === '#practice'
        ? tr('Практика')
        : teacher
          ? tr('К проверке')
          : tr('Мои работы');
  return <a href={to}>← {label}</a>;
}

function Lesson({
  room,
  id,
  connected,
  chatRevision,
  focused,
  back,
}: {
  room: LessonRoom;
  id: number;
  connected: boolean;
  chatRevision: number;
  focused: boolean;
  back: string;
}) {
  const currentUser = useAccount();
  const timezone = room.role === 'preview' ? room.student_timezone : currentUser.timezone;
  const minutes = 'voice_minutes' in currentUser ? currentUser.voice_minutes : undefined;
  const [panel, setPanel] = useState('');
  const [opened, setOpened] = useState<string[]>([]);
  const { lesson } = room;
  const teacher = room.role === 'teacher';
  const preview = room.role === 'preview';
  useAnswerReaction(room, focused, id);
  const call = 'call_url' in lesson ? safeUrl(lesson.call_url) : null;
  const priority = room.blocks.find((block) => block.assignment?.priority)?.assignment?.id ?? null;
  const target = id ? room.blocks.find((block) => block.id === id) : undefined;
  const homework = focused && target?.assignment?.mode === 'homework' && !target.assignment.retired;
  const missingBlock = !preview && !focused && id > 0 && !target;
  const summary = !focused && room.summary && (
    <section className="paper stack lesson-summary">
      <h2>{tr('Общий конспект')}</h2>
      <p className="answer">{room.summary}</p>
    </section>
  );
  return (
    <main className={teacher ? 'stack' : 'stack pupil-lesson'}>
      <div className="inline between">
        {focused ? (
          <ReturnLink to={back} teacher={teacher} />
        ) : preview ? (
          <a href={'#lesson/' + lesson.id}>{tr('← Вернуться к редактору')}</a>
        ) : teacher ? (
          <OwnerLink lesson={room.lesson} />
        ) : (
          <a href={'#calendar/day/' + local(lesson.start, timezone).slice(0, 10)}>{tr('← Уроки')}</a>
        )}
        {!preview && !focused && back && <ReturnLink to={back} teacher={teacher} />}
        {!preview && (
          <span className="eyebrow">
            <span className={'dot ' + (connected ? '' : 'muted')} />
            {connected ? (
              <>
                {tr('Сервер ')}
                <span>{tr('На связи')}</span>
              </>
            ) : (
              tr('Сверяем по сети')
            )}
          </span>
        )}
      </div>
      <div className="inline between">
        <div>
          {focused && (
            <div className="eyebrow">{teacher ? tr('Проверка работы') : tr('Домашняя работа')}</div>
          )}
          <h1>{lesson.title || tr('Без темы')}</h1>
          <p>
            {focused && teacher && <WorkOwner id={lesson.student_id} />}
            {dateLabel(lesson.start, timezone)} · {lesson.duration}
            {tr(' мин')}
            {preview && ' · ' + timezone}
            {' · '}
            {statusName(lesson.status)}
          </p>
        </div>
        <div className="inline">
          {focused && (
            <a className="button quiet" href={'#lesson/' + lesson.id + '/' + id}>
              {tr('Открыть урок')}
            </a>
          )}
          {!focused && call && (
            <a className="button quiet" target="_blank" rel="noreferrer" href={call}>
              {tr('Внешний звонок ')}
              <ExternalLink size={16} />
            </a>
          )}
          {teacher && !focused && (
            <>
              <EditMeeting key={lesson.id} lesson={room.lesson} />
              <a
                className="inline"
                href={'#preview/' + lesson.id}
                target="_blank"
                rel="noopener noreferrer"
                title={tr('Открыть в новой вкладке')}
              >
                <Eye size={16} />
                {tr('Предпросмотр')}
              </a>
              <Publish room={room} />
            </>
          )}
          {preview && <span className="badge">{tr('Предпросмотр')}</span>}
        </div>
      </div>
      {!preview && (
        <div className="inline">
          {(teacher && !focused ? ['words', 'drafts', 'warmup'] : ['words']).map((label) => (
            <button
              className="quiet"
              key={label}
              aria-haspopup="dialog"
              aria-expanded={panel === label}
              onClick={() => {
                if (!opened.includes(label)) setOpened([...opened, label]);
                setPanel(panel === label ? '' : label);
              }}
            >
              {{ words: tr('Словарь'), drafts: tr('Предложения'), warmup: tr('Разминка') }[label]}
              {teacher && label === 'words' && <QuestionCount studentId={lesson.student_id} />}
            </button>
          ))}
        </div>
      )}
      {!preview && opened.includes('words') && (
        <Dialog
          title={tr('Словарь')}
          variant="drawer"
          preserve
          open={panel === 'words'}
          onClose={() => setPanel('')}
        >
          <Words
            active={panel === 'words'}
            room={room}
            student_id={lesson.student_id}
            bookmark={(entry_id) =>
              teacher ? null : <Bookmark student_id={lesson.student_id} source={{ entry_id }} />
            }
          />
        </Dialog>
      )}
      {teacher && opened.includes('drafts') && (
        <Dialog
          title={tr('Предложения')}
          variant="drawer"
          preserve
          open={panel === 'drafts'}
          onClose={() => setPanel('')}
        >
          <Drafts room={room} />
        </Dialog>
      )}
      {teacher && opened.includes('warmup') && (
        <Dialog
          title={tr('Разминка · Только мне')}
          variant="drawer"
          preserve
          open={panel === 'warmup'}
          onClose={() => setPanel('')}
        >
          <Warmups room={room} />
        </Dialog>
      )}
      {!focused && !preview && (
        <Classroom room={room} connected={connected} chatRevision={chatRevision} />
      )}
      <div className={teacher && !focused ? 'workspace' : 'reading'}>
        <div className="stack">
          {missingBlock && (
            <div className="hint stack" role="status">
              <p>{tr('Блок по этой ссылке недоступен.')}</p>
              <div className="inline">
                <a href={'#lesson/' + lesson.id}>{tr('К началу урока')}</a>
                <a href={teacher ? '#bookmarks/' + lesson.student_id : '#bookmarks'}>{tr('На потом')}</a>
              </div>
            </div>
          )}
          {!teacher && summary}
          {!focused && (
            <BlockNavigation
              blocks={room.blocks}
              id={id}
              path={(preview ? 'preview/' : 'lesson/') + lesson.id + '/'}
            />
          )}
          {focused && !homework && (
            <Empty>
              {tr('Домашнее задание больше недоступно.')}{' '}
              <a href={back}>{back === '#inbox' ? tr('К уведомлениям') : tr('К списку работ')}</a>
            </Empty>
          )}
          {!focused && !room.blocks.length && (
            <Empty>
              {teacher
                ? tr('Добавьте текст или упражнение в конструкторе.')
                : tr('Материалы появятся здесь, когда преподаватель откроет их.')}
            </Empty>
          )}
          {room.blocks.map((block, index) => {
            if (focused && (!homework || block !== target)) return null;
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
                    {index + 1} · {kindName(block.kind)} {editable?.warmup && tr('· Разминка')}
                  </div>
                  {editable && !editable.visible && (
                    <small className="inline">
                      <LockKeyhole size={15} />
                      {tr(' Скрыто')}
                    </small>
                  )}
                </div>
                {block.kind === 'table' ? (
                  <ContentTable prompt={block.prompt} options={block.options} />
                ) : (
                  <p className={block.kind === 'text' ? 'phrase lesson-text' : 'phrase'}>
                    {block.prompt}
                  </p>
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
                      fragment: block.prompt,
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
                    {!focused && <Controls room={room} block={editable} />}
                    {(!!editable.answer_key.length || !!editable.hint) && (
                      <details className="private">
                        <summary>{tr('Ключ и подсказка · Только мне')}</summary>
                        <p>
                          {editable.answer_key
                            .map((k) => editable.options.find((item) => item.id === k)?.text ?? k)
                            .join(' · ')}
                        </p>
                        <p>{editable.hint}</p>
                      </details>
                    )}
                    {!focused && <Homework room={room} block={editable} />}
                  </>
                )}
                {!preview && block.assignment && (
                  <Practice
                    key={block.assignment.id}
                    focused={focused}
                    work={block.assignment}
                    priority={priority}
                    voice={(file, attach, onBusyChange) => (
                      <Voice file={file} attach={attach} minutes={minutes} onBusyChange={onBusyChange} />
                    )}
                  />
                )}
              </article>
            );
          })}
          {teacher && summary}
          {room.role === 'student' && homework && (
            <a href={back}>
              {back === '#inbox' ? tr('Вернуться к уведомлениям') : tr('Вернуться к остальным работам')}
            </a>
          )}
        </div>
        {teacher && !focused && <Tools room={room} key={lesson.id + '-' + lesson.student_id} />}
      </div>
    </main>
  );
}
export default function Room({
  id,
  preview,
  blockId,
  focused = false,
  back = focused ? '#works' : '',
}: {
  id: number;
  preview: boolean;
  blockId: number;
  focused?: boolean;
  back?: string;
}) {
  const user = useAccount();
  const query = useRead(
    ['lesson', id, preview ? 'preview' : 'room'],
    (signal) => getRoom(id, preview, signal),
    preview ? undefined : 20_000,
  );
  const denied = query.error instanceof RequestError && query.error.denied;
  const { connected, chatRevision } = useEvents(
    id,
    !preview && !denied && query.data?.role === user.role,
  );
  useEffect(() => {
    if (preview || connected || denied) return;
    const timer = setInterval(() => {
      if (!document.hidden && !query.isFetching) void query.refetch();
    }, 2000);
    return () => clearInterval(timer);
  }, [preview, connected, denied, query.isFetching, query.refetch]);
  if (user.role === 'student' && query.isError && (!query.data || denied))
    return (
      <main className="stack pupil-lesson">
        <h1>{focused ? tr('Не удалось открыть работу') : tr('Не удалось открыть урок')}</h1>
        <Problem error={query.error} retry={() => void query.refetch()} />
        <div className="inline">
          {back && <ReturnLink to={back} teacher={false} />}
          {!focused && <a href="#calendar">{tr('← Уроки')}</a>}
          {!focused && !back.startsWith('#bookmarks') && blockId > 0 && (
            <a href="#bookmarks">{tr('На потом')}</a>
          )}
        </div>
      </main>
    );
  return (
    <Remote query={query}>
      {(room) =>
        room.role === (preview ? 'preview' : user.role) ? (
          <Lesson
            chatRevision={chatRevision}
            focused={focused}
            back={back}
            room={room}
            id={blockId}
            connected={connected}
          />
        ) : (
          <p role="alert">{tr('Закрыто для вашей роли')}</p>
        )
      }
    </Remote>
  );
}
