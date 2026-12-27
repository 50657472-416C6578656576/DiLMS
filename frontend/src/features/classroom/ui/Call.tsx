import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, MonitorUp, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { VideoCall, type MediaState } from '../model/call';
import type { Live } from '../model/updates';
import { RequestError } from '../../../shared/api/client';

export function Call({ room }: { room: Live }) {
  const [phase, setPhase] = useState<'idle' | 'joining' | 'active'>('idle');
  const [devices, setDevices] = useState<MediaState>({ mic: true, camera: true, screen: false });
  const [pending, setPending] = useState<keyof MediaState>();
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
    setPhase('joining');
    const call = new VideoCall(
      room,
      local.current,
      other.current,
      setStatus,
      (state) => {
        setDevices(state);
        setPhase('active');
      },
      () => {
        session.current = undefined;
        setPhase('idle');
        setPending(undefined);
        setDevices((prev) => ({ ...prev, screen: false }));
        setStatus('Звонок завершён');
      },
    );
    session.current = call;
    try {
      await call.start(devices.mic, devices.camera);
    } catch (cause) {
      if (session.current !== call) return;
      call.close();
      setError(
        cause instanceof RequestError
          ? cause.message
          : 'Проверьте доступ к устройствам или снимите флажки, чтобы войти без камеры и микрофона.',
      );
    }
  };
  const toggle = async (kind: keyof MediaState, on: boolean) => {
    const call = session.current;
    setError('');
    // Turning a track off stops it synchronously. Turning it on waits for permission.
    if (!on || phase !== 'active') setDevices((prev) => ({ ...prev, [kind]: on }));
    if (!call) return;
    if (on) setPending(kind);
    try {
      await call.toggle(kind, on);
    } catch {
      if (session.current === call)
        setError(
          kind === 'screen'
            ? 'Не удалось переключить показ экрана.'
            : 'Устройство недоступно. Проверьте подключение и разрешения браузера.',
        );
    } finally {
      if (on && session.current === call) setPending(undefined);
    }
  };
  const MicIcon = devices.mic ? Mic : MicOff;
  const CameraIcon = devices.camera ? Video : VideoOff;
  const waiting = phase === 'joining' || !!pending;
  const canShare = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  return (
    <section className="stack call" aria-label="Звонок">
      <div hidden={phase !== 'active'} className="videos">
        <video ref={other} playsInline autoPlay aria-label="Собеседник" />
        <video ref={local} playsInline muted autoPlay aria-label={devices.screen ? 'Ваш экран' : 'Вы'} />
      </div>
      <div className="inline">
        <label>
          <input
            type="checkbox"
            checked={devices.mic}
            disabled={waiting && !devices.mic}
            onChange={(event) => void toggle('mic', event.target.checked)}
          />
          <MicIcon size={18} aria-hidden />
          Микрофон
        </label>
        <label>
          <input
            type="checkbox"
            checked={devices.camera}
            disabled={devices.screen || (waiting && !devices.camera)}
            onChange={(event) => void toggle('camera', event.target.checked)}
          />
          <CameraIcon size={18} aria-hidden />
          Камера
        </label>
        {phase !== 'idle' ? (
          <>
            {canShare && phase === 'active' && (
              <button
                className="quiet"
                disabled={waiting && !devices.screen}
                onClick={() => void toggle('screen', !devices.screen)}
              >
                <MonitorUp size={18} aria-hidden />
                {devices.screen ? 'Остановить показ' : 'Показать экран'}
              </button>
            )}
            <button className="leave-call" onClick={() => session.current?.close()}>
              <PhoneOff size={18} aria-hidden />
              Завершить звонок
            </button>
          </>
        ) : (
          <button onClick={() => void join()}>
            <Phone size={18} aria-hidden />
            Войти в звонок
          </button>
        )}
        <small role="status">{waiting ? 'Ожидаем доступа к устройствам…' : status}</small>
      </div>
      {phase === 'idle' && <small>При входе включатся только отмеченные устройства.</small>}
      {devices.screen && (
        <small>Показываем экран без звука. После показа вернём прежние настройки камеры.</small>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
