import { locale, tr } from '../../../shared/i18n';
import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MessagesSquare, Pencil, Presentation, Type } from 'lucide-react';
import { api, read, RequestError, withKey, type Body } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh, useScope } from '../../../shared/api/queries';
import { Form, Remote, Problem } from '../../../shared/ui';
import { ConfirmDialog } from '../../../shared/ui/Dialog';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { mergeBoard, type Board, type Live } from '../model/updates';
import { Call } from './Call';
import { ChatPanel, LocalDraft } from './ChatPanel';

type Props = { room: Live; connected: boolean };
type Point = [number, number];
const point = (data: unknown): data is Point =>
  Array.isArray(data) && data.length === 2 && data.every(Number.isFinite);
function position(event: PointerEvent<SVGSVGElement>): Point {
  const area = event.currentTarget.getBoundingClientRect();
  return [
    Math.max(0, Math.min(1000, Math.round(((event.clientX - area.left) * 1000) / area.width))),
    Math.max(0, Math.min(600, Math.round(((event.clientY - area.top) * 600) / area.height))),
  ];
}
const inks = { ink: '#18312c', green: '#1a694a', red: '#b33224', blue: '#2852ab' };
const colors = { ink: tr('Чернила'), green: tr('Зелёный'), blue: tr('Синий'), red: tr('Красный') };

const Mark = memo(function Mark({ mark }: { mark: Pick<Board['changes'][number], 'kind' | 'payload'> }) {
  const { color, at, text, points } = mark.payload;
  const fill = color === 'red' || color === 'green' || color === 'blue' ? inks[color] : inks.ink;
  if (mark.kind === 'text' && point(at) && typeof text === 'string') {
    const lines = text.match(/.{1,36}/gu) ?? [];
    const width = Math.max(...lines.map((line) => Array.from(line).length)) * 22;
    const x = Math.min(at[0], 992 - width);
    const y = Math.max(36, Math.min(at[1], 590 - (lines.length - 1) * 42));
    return (
      <text fill={fill} x={x} y={y} fontSize={36} fontFamily="monospace" xmlSpace="preserve">
        {lines.map((line, index) => (
          <tspan
            key={index}
            x={x}
            dy={index ? 42 : 0}
            textLength={Array.from(line).length * 22}
            lengthAdjust="spacingAndGlyphs"
          >
            {line}
          </tspan>
        ))}
      </text>
    );
  }
  if (mark.kind === 'stroke' && Array.isArray(points) && points.every(point))
    return (
      <polyline
        stroke={fill}
        points={(points.length === 1 ? [...points, ...points] : points).join(' ')}
      />
    );
  return null;
});

// Preserve the end of long pen strokes within the server limit.
function sample(points: Point[]) {
  return points.length <= 256
    ? points
    : Array.from({ length: 256 }, (_, i) => points[Math.round((i * (points.length - 1)) / 255)]!);
}

type Action = Body<'/api/v2/lessons/{lesson_id}/board/actions'>;
type Pending = { key: string; action: Action };
type Pen = { id: number; color: string; points: Point[] };

function Canvas({
  room,
  data,
  text,
  setText,
}: {
  room: Live;
  data: Board;
  text: string;
  setText: (value: string) => void;
}) {
  const {
    lesson: { id: lesson_id },
    role: expected_role,
    classroom: { epoch, open },
  } = room;
  const [ink, setInk] = useState<keyof typeof inks>('ink');
  const [writing, setWriting] = useState(!!text);
  // A draft surviving a board reset needs a fresh placement on the new canvas.
  const [needsPlace, setNeedsPlace] = useState(!!text);
  const [at, setAt] = useState<Point>([30, 60]);
  const input = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState<number>();
  const [queue, setQueue] = useState<Pending[]>([]);
  const [error, setError] = useState<unknown>();
  const [preview, setPreview] = useState<Pen>();
  const pen = useRef<Pen | null>(null);
  const refresh = useRefresh();
  const target = data.changes.findLast((item) => item.mine)?.id;
  const first = queue[0];
  const retryable = error != null && (!(error instanceof RequestError) || error.uncertain);
  const busy = !!first;
  const blocked = busy || !!preview || error != null;
  const canDraw =
    open && error == null && queue.length < 100 && (!first || first.action.kind === 'stroke');
  const invalid = Array.from(text).length > 80 || /[<>\p{C}]|[^\S ]/u.test(text);
  const canAdd = !blocked && !needsPlace && !!text.trim() && !invalid;
  useWarnOnLeave(busy);

  // The key and board versions stay tied to the original action, including after a lost response.
  useEffect(() => {
    if (!first || error != null) return;
    let active = true;
    async function save({ key, action }: Pending) {
      try {
        await api.POST('/api/v2/lessons/{lesson_id}/board/actions', {
          params: { path: { lesson_id } },
          headers: withKey(key),
          body: action,
        });
        if (!active) return;
        if (action.kind === 'text') {
          setText('');
          setWriting(false);
          setAt([30, 60]);
        }
        await refresh('lesson', lesson_id, 'board');
        if (active) setQueue((current) => current.slice(1));
      } catch (cause) {
        if (!active) return;
        setError(cause);
        if (cause instanceof RequestError && !cause.uncertain) setQueue([]);
        void refresh('lesson', lesson_id);
      }
    }
    void save(first);
    return () => {
      active = false;
    };
  }, [first, error]);

  function submit(kind: Action['kind'], payload: Action['payload']) {
    const action = {
      kind,
      payload,
      expected_role,
      epoch,
      after: data.revision,
      generation: data.generation,
    };
    const next = { key: crypto.randomUUID(), action };
    setQueue((current) => [...current, next]);
  }
  function addText(point: Point) {
    if (!canAdd) return;
    setAt(point);
    submit('text', { text: text.trim(), color: ink, at: point });
  }
  function cancel(event: PointerEvent<SVGSVGElement>) {
    if (pen.current?.id !== event.pointerId) return;
    pen.current = null;
    setPreview(undefined);
  }
  function move(event: PointerEvent<SVGSVGElement>, finish = false) {
    const line = pen.current;
    if (!line || line.id !== event.pointerId) return;
    if (!canDraw) return cancel(event);
    const next = position(event);
    const last = line.points.at(-1)!;
    if (last[0] !== next[0] || last[1] !== next[1]) line.points.push(next);
    if (line.points.length > 1024) line.points = sample(line.points);
    if (!finish) return setPreview({ ...line, points: [...line.points] });
    cancel(event);
    submit('stroke', { color: line.color, points: sample(line.points) });
  }
  return (
    <section className="stack lesson-board" aria-label={tr('Доска занятия')}>
      {open && (
        <>
          <div className="inline board-toolbar">
            <div className="inline">
              <button
                type="button"
                className="quiet"
                aria-pressed={!writing}
                disabled={blocked}
                onClick={() => setWriting(false)}
              >
                <Pencil size={17} aria-hidden />
                {tr('Карандаш')}
              </button>
              <button
                type="button"
                className="quiet"
                aria-pressed={writing}
                disabled={blocked}
                onClick={() => {
                  setWriting(true);
                  input.current?.focus();
                }}
              >
                <Type size={17} aria-hidden />
                {tr('Текст')}
              </button>
            </div>
            <div className="inline board-colors" role="group" aria-label={tr('Цвет')}>
              {(Object.keys(colors) as (keyof typeof colors)[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className="quiet"
                  title={colors[key]}
                  aria-label={colors[key]}
                  aria-pressed={ink === key}
                  onClick={() => setInk(key)}
                >
                  <span style={{ backgroundColor: inks[key] }} />
                </button>
              ))}
            </div>
            <div className="inline">
              <button
                className="quiet"
                type="button"
                disabled={!target || blocked}
                onClick={() => submit('undo', { target })}
              >
                {tr('Отменить моё действие')}
              </button>
              {expected_role === 'teacher' && (
                <button
                  type="button"
                  className="quiet"
                  aria-haspopup="dialog"
                  disabled={blocked || !data.changes.length}
                  onClick={() => setConfirm(data.revision)}
                >
                  {tr('Очистить доску')}
                </button>
              )}
            </div>
          </div>
          {confirm === data.revision && !blocked && (
            <ConfirmDialog
              message={tr('Очистить доску для обоих участников? Отменить очистку нельзя.')}
              cancel={() => setConfirm(undefined)}
              accept={() => {
                setConfirm(undefined);
                submit('clear', {});
              }}
            />
          )}
          <form
            className="inline board-text"
            onSubmit={(event) => {
              event.preventDefault();
              addText(at);
            }}
          >
            <label>
              {tr('Текст для вставки касанием')}
              <input
                ref={input}
                name="board-text"
                value={text}
                placeholder={tr('Слово или фраза')}
                readOnly={busy}
                aria-invalid={invalid}
                onChange={(event) => {
                  setWriting(true);
                  if (!event.target.value) setNeedsPlace(false);
                  setText(event.target.value);
                }}
              />
            </label>
            <button type="submit" disabled={!canAdd}>
              {tr('Добавить текст')}
            </button>
          </form>
          {needsPlace && (
            <div className="inline">
              <small>{tr('Доска обновилась. Выберите место для надписи заново.')}</small>
              <button type="button" className="quiet" onClick={() => setNeedsPlace(false)}>
                {tr('Выбрать верхний левый угол')}
              </button>
            </div>
          )}
          {invalid && (
            <small role="alert">
              {tr('Введите до 80 символов без угловых скобок и служебных знаков.')}
            </small>
          )}
          <div className="inline between">
            <small hidden={needsPlace}>
              {writing
                ? text.trim()
                  ? tr('Коснитесь доски для вставки или нажмите «Добавить текст».')
                  : tr('Выберите место на доске и введите текст.')
                : tr('Рисуйте пальцем, мышью или пером.')}
            </small>
            <small role="status">
              {error != null
                ? tr('Изменения не подтверждены')
                : busy
                  ? tr('Сохраняем…')
                  : text
                    ? tr('Надпись ещё не добавлена')
                    : tr('Сохранено')}
            </small>
          </div>
        </>
      )}
      {!open && text && <LocalDraft text={text} discard={() => setText('')} />}
      {error != null && (
        <div className="inline">
          <Problem error={error} {...(retryable ? { retry: () => setError(undefined) } : {})} />
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setQueue((current) => current.slice(1));
              setError(undefined);
            }}
          >
            {retryable ? tr('Не повторять') : tr('Понятно')}
          </button>
        </div>
      )}
      <svg
        aria-label={tr('Общая доска')}
        role="img"
        className="canvas"
        data-tool={!canDraw ? 'view' : writing ? 'text' : 'pen'}
        viewBox="0 0 1000 600"
        onPointerDown={(event) => {
          if (!canDraw || !event.isPrimary || event.button !== 0 || pen.current) return;
          const start = position(event);
          if (writing) {
            event.preventDefault();
            if (text.trim() && !needsPlace) addText(start);
            else {
              setNeedsPlace(false);
              setAt(start);
              input.current?.focus({ preventScroll: true });
            }
            return;
          }
          event.currentTarget.setPointerCapture(event.pointerId);
          pen.current = { id: event.pointerId, color: ink, points: [start] };
          setPreview(pen.current);
        }}
        onPointerMove={(event) => move(event)}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onPointerUp={(event) => move(event, true)}
      >
        {data.changes.map((mark) => (
          <Mark key={mark.id} mark={mark} />
        ))}
        {open && (
          <g opacity={0.55}>
            {queue.map(({ key, action }) => (
              <Mark key={key} mark={action} />
            ))}
            {writing &&
              !needsPlace &&
              !busy &&
              (text.trim() && !invalid ? (
                <Mark mark={{ kind: 'text', payload: { color: ink, at, text: text.trim() } }} />
              ) : (
                <circle cx={at[0]} cy={at[1]} r={10} fill={inks[ink]} />
              ))}
            {preview && (
              <Mark
                mark={{ kind: 'stroke', payload: { points: preview.points, color: preview.color } }}
              />
            )}
          </g>
        )}
      </svg>
    </section>
  );
}
function BoardPanel({ room, connected }: Props) {
  const [text, setText] = useState('');
  useWarnOnLeave(!!text.trim());
  const client = useQueryClient();
  const path = { lesson_id: room.lesson.id };
  const key = ['lesson', room.lesson.id, 'board', room.classroom.epoch];
  const full = [...useScope(), ...key];
  const query = useRead(
    key,
    async (signal) => {
      const current = client.getQueryData<Board>(full);
      const next = await read(
        api.GET('/api/v2/lessons/{lesson_id}/board', {
          params: { path, query: { after: current?.revision ?? 0 } },
          signal,
        }),
      );
      return mergeBoard(current, next);
    },
    connected ? 20000 : 2000,
  );
  return (
    <Remote query={query}>
      {(data) => (
        <Canvas
          key={[room.classroom.epoch, room.classroom.open, data.generation].join('/')}
          room={room}
          data={data}
          text={text}
          setText={setText}
        />
      )}
    </Remote>
  );
}
export function Classroom({ room, connected, chatRevision = 0 }: Props & { chatRevision?: number }) {
  const { lesson, classroom } = room;
  const { timezone } = useAccount();
  // Closing leaves the local text available to copy. Reopening starts a new writing session.
  const [activeEpoch, setActiveEpoch] = useState(classroom.epoch);
  if (activeEpoch !== classroom.epoch && (classroom.open || classroom.epoch !== activeEpoch + 1))
    setActiveEpoch(classroom.epoch);
  const session = [...useScope(), lesson.id, room.role, activeEpoch].join('-');
  const history = classroom.epoch > 0;
  const canOpen = room.role === 'teacher' && lesson.status === 'planned';
  const showTools = classroom.open || history;
  const commandScope = [lesson.id, lesson.version, classroom.epoch, classroom.open].join('/');
  const [panel, setPanel] = useState('');
  const [visitedChat, setVisitedChat] = useState(false);
  const [visitedBoard, setVisitedBoard] = useState(false);
  const [seen, setSeen] = useState(chatRevision);
  useEffect(() => {
    if (panel === 'chat' || !classroom.open) setSeen(chatRevision);
  }, [chatRevision, panel, classroom.open]);
  if (!lesson.published || (!showTools && !canOpen)) return null;
  return (
    <section className="paper stack classroom" key={session} aria-label={tr('Виртуальный класс')}>
      <div className="inline class-tools">
        <span className={'badge' + (classroom.open ? '' : ' closed')}>
          {classroom.open ? tr('Класс открыт') : tr('Класс закрыт')}
        </span>
        {canOpen && (
          <Form
            commandScope={commandScope}
            version={commandScope}
            {...(classroom.open
              ? {
                  confirm: tr(
                    'Закрыть виртуальный класс? Звонок прервётся. Доска и чат останутся в истории.',
                  ),
                }
              : {})}
            label={classroom.open ? tr('Закрыть класс') : tr('Открыть класс')}
            run={(_, key) =>
              api.POST('/api/v2/lessons/{lesson_id}/classroom', {
                params: { path: { lesson_id: lesson.id } },
                headers: withKey(key),
                body: {
                  open: !classroom.open,
                  epoch: classroom.epoch,
                  expected_version: lesson.version,
                },
              })
            }
          />
        )}
        {showTools &&
          (
            [
              ['chat', tr('Чат')],
              ['board', tr('Доска')],
            ] as const
          ).map(([name, label]) => (
            <button
              className="quiet"
              key={name}
              onClick={() => {
                if (name === 'chat') setVisitedChat(true);
                else setVisitedBoard(true);
                setPanel(panel === name ? '' : name);
              }}
              aria-label={label}
              aria-expanded={panel === name}
            >
              {name === 'chat' ? (
                <MessagesSquare size={18} aria-hidden />
              ) : (
                <Presentation size={18} aria-hidden />
              )}
              {label}
              {name === 'chat' && panel !== 'chat' && chatRevision !== seen && classroom.open && (
                <span
                  className="dot"
                  role="img"
                  aria-label={tr('В чате есть изменения')}
                  title={tr('В чате есть изменения')}
                />
              )}
            </button>
          ))}
      </div>
      {classroom.open ? (
        <>
          <small>
            {classroom.relay
              ? tr('Связь через сервер студии.')
              : tr('При прямой связи собеседнику может быть виден ваш IP-адрес.')}{' '}
            {tr('Без записи.')}
            {classroom.until && (
              <>
                {' '}
                {tr('Автоматическое закрытие в')}{' '}
                <time dateTime={classroom.until}>
                  {new Date(classroom.until).toLocaleTimeString(locale, {
                    timeZone: timezone,
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>{' '}
                ({timezone}).
              </>
            )}
          </small>
          <Call room={room} />
        </>
      ) : (
        <>
          {history && <small>{tr('История класса доступна только для чтения.')}</small>}
          {canOpen && (
            <small>
              {tr(
                'Откройте класс для звонка, чата и общей доски. Камера и микрофон включаются отдельно при входе в звонок.',
              )}
            </small>
          )}
        </>
      )}
      {showTools && visitedChat && (
        <div hidden={panel !== 'chat'}>
          <ChatPanel room={room} connected={connected} visible={panel === 'chat'} />
        </div>
      )}
      {showTools && visitedBoard && (
        <div hidden={panel !== 'board'}>
          <BoardPanel room={room} connected={connected} />
        </div>
      )}
    </section>
  );
}
