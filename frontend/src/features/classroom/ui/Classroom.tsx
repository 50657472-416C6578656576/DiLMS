import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MessagesSquare, Presentation } from 'lucide-react';
import { api, read, withKey, type Body } from '../../../shared/api/client';
import { useRead, useRefresh, useScope } from '../../../shared/api/queries';
import { Form, Remote, Field, Problem } from '../../../shared/ui';
import { mergeBoard, type Board, type Live } from '../model/updates';
import { Call } from './Call';
import { ChatPanel } from './ChatPanel';

type Props = { room: Live; connected: boolean };
type Point = [number, number];
const point = (data: unknown): data is Point =>
  Array.isArray(data) && data.length === 2 && data.every(Number.isFinite);
function position(event: PointerEvent<SVGSVGElement>): Point {
  const area = event.currentTarget.getBoundingClientRect();
  return [
    Math.max(0, Math.min(1000, Math.round(((event.clientX - area.x) * 1000) / area.width))),
    Math.max(0, Math.min(600, Math.round(((event.clientY - area.y) * 600) / area.height))),
  ];
}
const inks = { ink: '#18312c', green: '#1a694a', red: '#b33224', blue: '#2852ab' };
function Mark({ mark }: { mark: Board['changes'][number] }) {
  const { color, at, text, points } = mark.payload;
  const fill = color === 'red' || color === 'green' || color === 'blue' ? inks[color] : inks.ink;
  if (mark.kind === 'text' && point(at) && typeof text === 'string')
    return (
      <text fill={fill} x={at[0]} y={at[1]} fontSize={30}>
        {text}
      </text>
    );
  if (mark.kind === 'stroke' && Array.isArray(points) && points.every(point))
    return <polyline stroke={fill} points={points.join(' ')} />;
  return null;
}
type Action = Body<'/api/v2/lessons/{lesson_id}/board/actions'>;
function Canvas({ room, data }: { room: Live; data: Board }) {
  const {
    lesson: { id: lesson_id },
    role: expected_role,
    classroom: { epoch, open },
  } = room;
  const [ink, setInk] = useState('ink');
  const [text, setText] = useState('');
  const [error, setError] = useState<unknown>();
  const [points, setPoints] = useState<Point[]>([]);
  const base = useRef<Board | undefined>(undefined);
  const refresh = useRefresh();
  const target = data.changes.findLast((item) => item.mine)?.id;
  const append = (
    kind: Action['kind'],
    payload: Action['payload'],
    source = data,
    key: string = crypto.randomUUID(),
  ) =>
    api.POST('/api/v2/lessons/{lesson_id}/board/actions', {
      params: { path: { lesson_id } },
      headers: withKey(key),
      body: {
        kind,
        payload,
        expected_role,
        epoch,
        after: source.revision,
        generation: source.generation,
      },
    });
  const finish = async () => {
    if (!base.current || !points[0]) return;
    const source = base.current;
    base.current = undefined;
    setPoints([]);
    try {
      await append(
        text ? 'text' : 'stroke',
        text ? { text, color: ink, at: points[0] } : { color: ink, points },
        source,
      );
      setText('');
      setError(undefined);
    } catch (cause) {
      setError(cause);
    }
    await refresh('lesson', lesson_id, 'board');
  };
  return (
    <section className="stack">
      {open && (
        <div className="inline">
          <select aria-label="Цвет" value={ink} onChange={(event) => setInk(event.target.value)}>
            <option value="ink">Чернила</option>
            <option value="green">Зелёный</option>
            <option value="blue">Синий</option>
            <option value="red">Красный</option>
          </select>
          <Field
            name="board-text"
            label="Текст для вставки касанием"
            maxLength={80}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {target && (
            <Form
              secondary
              label="Отменить моё действие"
              run={(_, key) => append('undo', { target }, data, key)}
            />
          )}
          {expected_role === 'teacher' && (
            <Form
              secondary
              label="Очистить доску"
              confirm="Очистить доску для обоих участников?"
              run={(_, key) => append('clear', {}, data, key)}
            />
          )}
        </div>
      )}
      {error != null && <Problem error={error} />}
      <svg
        aria-label="Общая доска"
        className="canvas"
        viewBox="0 0 1000 600"
        onPointerDown={(event) => {
          if (!open || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          base.current = data;
          setPoints([position(event)]);
        }}
        onPointerMove={(event) => {
          if (!base.current || !event.isPrimary || text) return;
          const next = position(event);
          setPoints((prev) => (prev.length < 256 ? [...prev, next] : prev));
        }}
        onPointerCancel={() => {
          base.current = undefined;
          setPoints([]);
        }}
        onPointerUp={() => void finish()}
      >
        {data.changes.map((mark) => (
          <Mark key={mark.id} mark={mark} />
        ))}
        {!!points.length && (
          <Mark mark={{ id: 0, mine: true, kind: 'stroke', payload: { points, color: ink } }} />
        )}
      </svg>
    </section>
  );
}
function BoardPanel({ room, connected }: Props) {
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
  return <Remote query={query}>{(data) => <Canvas room={room} data={data} />}</Remote>;
}
export function Classroom({ room, connected, chatRevision = 0 }: Props & { chatRevision?: number }) {
  const { lesson, classroom } = room;
  const session = [...useScope(), lesson.id, classroom.epoch].join('-');
  const [panel, setPanel] = useState('');
  const [visitedChat, setVisitedChat] = useState(false);
  const [seen, setSeen] = useState(chatRevision);
  useEffect(() => {
    if (panel === 'Чат' || !classroom.open) setSeen(chatRevision);
  }, [chatRevision, panel, classroom.open]);
  if (!lesson.published) return null;
  return (
    <section className="paper stack classroom" key={session} aria-label="Виртуальный класс">
      <div className="inline">
        <span className={'badge' + (classroom.open ? '' : ' closed')}>
          {classroom.open ? 'Класс открыт' : 'Класс закрыт'}
        </span>
        {room.role === 'teacher' && (
          <Form
            version={[lesson.id, lesson.version, classroom.epoch, classroom.open].join('/')}
            {...(classroom.open
              ? {
                  confirm:
                    'Закрыть виртуальный класс? Звонок прервётся. Доска и чат останутся в истории.',
                }
              : {})}
            label={classroom.open ? 'Закрыть класс' : 'Открыть класс'}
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
        {['Чат', 'Доска'].map((name) => (
          <button
            className="quiet"
            key={name}
            onClick={() => {
              if (name === 'Чат') setVisitedChat(true);
              setPanel(panel === name ? '' : name);
            }}
            aria-label={name}
            aria-expanded={panel === name}
          >
            {name === 'Чат' ? (
              <MessagesSquare size={18} aria-hidden />
            ) : (
              <Presentation size={18} aria-hidden />
            )}
            {name}
            {name === 'Чат' && panel !== 'Чат' && chatRevision !== seen && classroom.open && (
              <span
                className="dot"
                role="img"
                aria-label="В чате есть изменения"
                title="В чате есть изменения"
              />
            )}
          </button>
        ))}
      </div>
      {classroom.open && <Call room={room} />}
      {!classroom.open && panel && <small>История доступна только для чтения.</small>}
      {visitedChat && (
        <div hidden={panel !== 'Чат'}>
          <ChatPanel room={room} connected={connected} visible={panel === 'Чат'} />
        </div>
      )}
      {panel === 'Доска' && <BoardPanel room={room} connected={connected} />}
    </section>
  );
}
