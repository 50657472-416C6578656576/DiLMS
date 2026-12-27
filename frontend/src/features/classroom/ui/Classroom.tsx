import { useRef, useState, type PointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MessagesSquare, Presentation } from 'lucide-react';
import { api, read, withKey, type Body } from '../../../shared/api/client';
import { useRead, useRefresh, useScope } from '../../../shared/api/queries';
import { Form, Remote, Note, Field, value, Problem, Empty } from '../../../shared/ui';
import {
  combineMessages,
  messages,
  mergeBoard,
  type Board,
  type Chat,
  type Live,
} from '../model/updates';
import { Call } from './Call';

type Props = { room: Live; connected: boolean };
function ChatPanel({ room, connected }: Props) {
  const {
    lesson: { id: lesson_id },
    role: expected_role,
    classroom: { epoch, open },
  } = room;
  const client = useQueryClient();
  const key = ['lesson', lesson_id, 'chat', epoch];
  const full = [...useScope(), ...key];
  const chat = useRead(
    key,
    (signal) => messages(lesson_id, signal, client.getQueryData<Chat>(full)),
    connected ? 20000 : 2000,
  );
  return (
    <Remote query={chat}>
      {(data) => (
        <div className="stack">
          {data.more && (
            <Form
              secondary
              refresh={false}
              label="Раньше"
              run={async () => {
                const page = await read(
                  api.GET('/api/v2/lessons/{lesson_id}/chat', {
                    params: { path: { lesson_id }, query: { before: data.items[0]?.id ?? 0 } },
                  }),
                );
                client.setQueryData<Chat>(full, (latest) =>
                  latest
                    ? { ...latest, more: page.more, items: combineMessages(latest.items, page.items) }
                    : latest,
                );
              }}
            />
          )}
          {!data.items.length && <Empty>Пока нет сообщений</Empty>}
          <div className="chat stack">
            {data.items.map((item) => (
              <div className={'bubble ' + (item.mine ? 'mine' : '')} key={item.id}>
                <small>
                  {item.mine ? 'Вы' : expected_role === 'student' ? 'Преподаватель' : 'Ученик'}
                </small>
                <p className="answer">{item.text ?? 'Сообщение удалено'}</p>
                {open && item.text && (item.mine || expected_role === 'teacher') && (
                  <Form
                    secondary
                    label="Удалить сообщение"
                    run={(_, key) =>
                      api.POST('/api/v2/lessons/{lesson_id}/chat/{message_id}/delete', {
                        params: { path: { lesson_id, message_id: item.id } },
                        headers: withKey(key),
                        body: { epoch, expected_role },
                      })
                    }
                  />
                )}
              </div>
            ))}
          </div>
          {open && (
            <Form
              reset
              version={epoch}
              label="Отправить"
              run={(data, key) =>
                api.POST('/api/v2/lessons/{lesson_id}/chat', {
                  params: { path: { lesson_id } },
                  headers: withKey(key),
                  body: { epoch, expected_role, text: value(data, 'text') },
                })
              }
            >
              <Note name="text" label="Сообщение" maxLength={2000} required />
            </Form>
          )}
        </div>
      )}
    </Remote>
  );
}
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
export function Classroom({ room, connected }: Props) {
  const { lesson, classroom } = room;
  const session = [...useScope(), lesson.id, classroom.epoch].join('-');
  const [panel, setPanel] = useState('');
  const [visitedChat, setVisitedChat] = useState(false);
  if (!lesson.published) return null;
  return (
    <section className="paper stack classroom" key={session} aria-label="Виртуальный класс">
      <div className="inline">
        <span className={'badge' + (classroom.open ? '' : ' closed')}>
          {classroom.open ? 'Класс открыт' : 'Класс закрыт'}
        </span>
        {room.role === 'teacher' && (
          <Form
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
            aria-expanded={panel === name}
          >
            {name === 'Чат' ? (
              <MessagesSquare size={18} aria-hidden />
            ) : (
              <Presentation size={18} aria-hidden />
            )}
            {name}
          </button>
        ))}
      </div>
      {classroom.open && <Call room={room} />}
      {!classroom.open && panel && <small>История доступна только для чтения.</small>}
      {visitedChat && (
        <div hidden={panel !== 'Чат'}>
          <ChatPanel room={room} connected={connected} />
        </div>
      )}
      {panel === 'Доска' && <BoardPanel room={room} connected={connected} />}
    </section>
  );
}
