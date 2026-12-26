import { useEffect, useRef, useState } from 'react';
import { VideoCall } from '../model/call';
import type { Live } from '../model/updates';
import { RequestError } from '../../../shared/api/client';

export function Call({ room }: { room: Live }) {
  const [active, setActive] = useState(false);
  const [mic, setMic] = useState(true);
  const [camera, setCamera] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const local = useRef<HTMLVideoElement>(null);
  const other = useRef<HTMLVideoElement>(null);
  const session = useRef<VideoCall | undefined>(undefined);
  useEffect(
    () => () => {
      session.current?.close();
    },
    [],
  );
  const join = async () => {
    if (!local.current || !other.current || session.current) return;
    setError('');
    setStatus('Подключаемся…');
    setActive(true);
    const call = new VideoCall(room, local.current, other.current, setStatus, () => {
      session.current = undefined;
      setActive(false);
      setSharing(false);
      setStatus('Звонок завершён');
    });
    session.current = call;
    try {
      await call.start(mic, camera);
    } catch (cause) {
      call.close();
      setError(
        cause instanceof RequestError
          ? cause.message
          : 'Проверьте доступ к устройствам или войдите без камеры и микрофона.',
      );
    }
  };
  return (
    <section className="stack">
      <div hidden={!active} className="videos">
        <video ref={other} playsInline autoPlay />
        <video ref={local} playsInline muted autoPlay />
      </div>
      <div className="inline">
        <label>
          <input
            type="checkbox"
            checked={mic}
            onChange={(event) => {
              setMic(event.target.checked);
              session.current?.toggle('mic', event.target.checked);
            }}
          />{' '}
          Микрофон
        </label>
        <label>
          <input
            type="checkbox"
            checked={camera}
            onChange={(event) => {
              setCamera(event.target.checked);
              session.current?.toggle('camera', event.target.checked);
            }}
          />{' '}
          Камера
        </label>
        {active ? (
          <>
            <button
              className="quiet"
              onClick={async () => {
                try {
                  await session.current?.screen(!sharing, () => setSharing(false));
                  setSharing(!sharing);
                } catch {
                  setError('Не удалось показать экран.');
                }
              }}
            >
              {sharing ? 'Остановить показ' : 'Показать экран'}
            </button>
            <button onClick={() => session.current?.close()}>Завершить звонок</button>
          </>
        ) : (
          <button onClick={() => void join()}>Войти в звонок</button>
        )}
        <small role="status">{status}</small>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
