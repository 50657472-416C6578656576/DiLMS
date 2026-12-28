import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSessionPortal } from '../../../shared/ui/SessionBoundary';
import { Mic, MicOff, MonitorUp, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { VideoCall, type MediaState } from '../model/call';
import type { Live } from '../model/updates';
import { RequestError } from '../../../shared/api/client';
import './Call.css';

export function Call({ room }: { room: Live }) {
  const portal = useSessionPortal();
  const [phase, setPhase] = useState<'idle' | 'joining' | 'active'>('idle');
  const [devices, setDevices] = useState<MediaState>({ mic: true, camera: true, screen: false });
  const [pending, setPending] = useState<keyof MediaState>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [quick, setQuick] = useState(false);
  useWarnOnLeave(phase !== 'idle');
  const mic = useRef<HTMLInputElement>(null);
  const local = useRef<HTMLVideoElement>(null);
  const other = useRef<HTMLVideoElement>(null);
  const session = useRef<VideoCall | undefined>(undefined);
  useEffect(() => {
    const leave = () => session.current?.close();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, []);
  useEffect(() => {
    if (phase !== 'active' || !mic.current || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(
      ([entry]) => setQuick(!!entry && entry.intersectionRatio < 1),
      // Allow room for the bottom navigation and the lesson tools on phones.
      { threshold: 1, rootMargin: '0px 0px -84px' },
    );
    observer.observe(mic.current);
    return () => {
      observer.disconnect();
      setQuick(false);
    };
  }, [phase]);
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
            ref={mic}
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
      {phase === 'active' &&
        quick &&
        createPortal(
          <div className="call-quick" role="group" aria-label="Управление звонком">
            <button
              type="button"
              aria-label={devices.mic ? 'Выключить микрофон в звонке' : 'Включить микрофон в звонке'}
              disabled={waiting && !devices.mic}
              onClick={() => void toggle('mic', !devices.mic)}
            >
              <MicIcon size={20} aria-hidden />
            </button>
            <button
              type="button"
              className="quiet"
              aria-label="К звонку"
              onClick={() => {
                mic.current?.focus({ preventScroll: true });
                mic.current?.scrollIntoView({ block: 'center' });
              }}
            >
              <Phone size={17} aria-hidden />
              <span>К звонку</span>
            </button>
          </div>,
          portal,
        )}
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
