import { tr } from '../../../shared/i18n';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useSessionPortal } from '../../../shared/ui/SessionBoundary';
import { Mic, MicOff, MonitorUp, Phone, PhoneOff, Video, VideoOff, Volume2 } from 'lucide-react';
import { VideoCall, type MediaState } from '../model/call';
import type { Live } from '../model/updates';
import { RequestError } from '../../../shared/api/client';
import './Call.css';

function CallVideo({
  player,
  label,
  local = false,
  camera = false,
  hidden = false,
}: {
  player: RefObject<HTMLVideoElement | null>;
  label: string;
  local?: boolean;
  camera?: boolean;
  hidden?: boolean;
}) {
  const [blocked, setBlocked] = useState(false);
  const [ready, setReady] = useState(false);
  const play = async () => {
    const video = player.current;
    const stream = video?.srcObject;
    if (!video || !stream) return;
    try {
      await video.play();
      if (video.srcObject === stream) setBlocked(false);
    } catch {
      if (video.srcObject === stream && video.paused) setBlocked(true);
    }
  };
  return (
    <div className={local ? 'call-preview' : 'call-peer'} hidden={!local && !ready}>
      <video
        ref={player}
        hidden={hidden}
        playsInline
        autoPlay
        muted={local}
        aria-label={label}
        className={camera ? 'call-mirror' : undefined}
        onLoadedMetadata={() => {
          setReady(true);
          void play();
        }}
        onPlaying={() => setBlocked(false)}
        onEmptied={() => {
          setReady(false);
          setBlocked(false);
        }}
      />
      <span>{label}</span>
      {blocked && (
        <button type="button" className="quiet" onClick={() => void play()}>
          <Volume2 size={18} aria-hidden />
          {tr('Начать воспроизведение')}
        </button>
      )}
    </div>
  );
}

export function Call({ room }: { room: Live }) {
  const portal = useSessionPortal();
  const [phase, setPhase] = useState<'idle' | 'joining' | 'active'>('idle');
  const [devices, setDevices] = useState<MediaState>({ mic: true, camera: true, screen: false });
  const [peerMedia, setPeerMedia] = useState<MediaState>();
  const [pending, setPending] = useState<keyof MediaState>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [quick, setQuick] = useState(false);
  useWarnOnLeave(phase !== 'idle');
  const mic = useRef<HTMLInputElement>(null);
  const local = useRef<HTMLVideoElement>(null);
  const other = useRef<HTMLVideoElement>(null);
  const session = useRef<VideoCall | undefined>(undefined);
  const leave = useCallback((message = '') => {
    const call = session.current;
    if (!call) return;
    session.current = undefined;
    call.close();
    setPhase('idle');
    setPending(undefined);
    setDevices((prev) => ({ ...prev, screen: false }));
    setPeerMedia(undefined);
    setStatus(message ? '' : tr('Звонок завершён'));
    setError(message);
  }, []);
  useEffect(() => {
    const hide = () => leave();
    const offline = () => leave(tr('Нет связи с интернетом. Проверьте сеть и подключитесь снова.'));
    window.addEventListener('pagehide', hide);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('offline', offline);
      leave();
    };
  }, [leave, room.lesson.id, room.classroom.epoch, room.role]);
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
  const join = async (selected: MediaState) => {
    if (!local.current || !other.current || session.current) return;
    setDevices(selected);
    setError('');
    setStatus(tr('Подключаемся…'));
    setPhase('joining');
    let acquired = false;
    const call = new VideoCall(
      room,
      local.current,
      other.current,
      (message) => {
        if (session.current === call) setStatus(message);
      },
      (state) => {
        if (session.current !== call) return;
        acquired = true;
        setDevices(state);
        setPhase('active');
      },
      () => {
        if (session.current === call)
          leave(tr('Связь прервалась. Проверьте сеть и подключитесь снова.'));
      },
      (state) => {
        if (session.current === call) setPeerMedia(state);
      },
    );
    session.current = call;
    try {
      await call.start(selected.mic, selected.camera);
    } catch (cause) {
      if (session.current !== call) return;
      leave(
        cause instanceof RequestError
          ? cause.message
          : acquired
            ? tr('Не удалось подключиться. Проверьте сеть и повторите вход.')
            : tr('Проверьте разрешения браузера или войдите без камеры и микрофона.'),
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
            ? on
              ? tr('Показ не начат. Выберите окно или вкладку и разрешите показ.')
              : tr('Показ завершён. Проверьте, включена ли камера.')
            : tr('Устройство недоступно. Проверьте подключение и разрешения браузера.'),
        );
    } finally {
      if (on && session.current === call) setPending(undefined);
    }
  };
  const MicIcon = devices.mic ? Mic : MicOff;
  const CameraIcon = devices.camera ? Video : VideoOff;
  const waiting = phase === 'joining' || !!pending;
  const hasDevices = devices.mic || devices.camera;
  const canShare = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  return (
    <section className="stack call" aria-label={tr('Звонок')}>
      <div hidden={phase !== 'active'} className="videos">
        <CallVideo
          player={other}
          label={
            (room.role === 'teacher' ? tr('Ученик') : tr('Преподаватель')) +
            (peerMedia && !peerMedia.camera && !peerMedia.screen ? tr(' · Камера выключена') : '')
          }
        />
        <CallVideo
          player={local}
          local
          camera={devices.camera}
          hidden={!devices.camera && !devices.screen}
          label={
            devices.screen ? tr('Ваш экран') : devices.camera ? tr('Вы') : tr('Ваша камера выключена')
          }
        />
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
          {tr('Микрофон')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={devices.camera}
            disabled={devices.screen || (waiting && !devices.camera)}
            onChange={(event) => void toggle('camera', event.target.checked)}
          />
          <CameraIcon size={18} aria-hidden />
          {tr('Камера')}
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
                {devices.screen ? tr('Остановить показ') : tr('Показать экран')}
              </button>
            )}
            <button className="leave-call" onClick={() => leave()}>
              <PhoneOff size={18} aria-hidden />
              {tr('Завершить звонок')}
            </button>
          </>
        ) : (
          <>
            <button onClick={() => void join(devices)}>
              <Phone size={18} aria-hidden />
              {error ? tr('Переподключиться') : tr('Войти в звонок')}
            </button>
            {hasDevices && (
              <button
                className="quiet"
                onClick={() => void join({ mic: false, camera: false, screen: false })}
              >
                {tr('Войти без камеры и микрофона')}
              </button>
            )}
          </>
        )}
        <small role="status">
          {pending || (phase === 'joining' && hasDevices)
            ? tr('Ожидаем доступа к устройствам…')
            : status}
        </small>
      </div>
      {phase === 'active' &&
        quick &&
        createPortal(
          <div className="call-quick" role="group" aria-label={tr('Управление звонком')}>
            <button
              type="button"
              aria-label={
                devices.mic ? tr('Выключить микрофон в звонке') : tr('Включить микрофон в звонке')
              }
              disabled={waiting && !devices.mic}
              onClick={() => void toggle('mic', !devices.mic)}
            >
              <MicIcon size={20} aria-hidden />
            </button>
            <button
              type="button"
              className="quiet"
              aria-label={tr('К звонку')}
              onClick={() => {
                mic.current?.focus({ preventScroll: true });
                mic.current?.scrollIntoView({ block: 'center' });
              }}
            >
              <Phone size={17} aria-hidden />
              <span>{tr('К звонку')}</span>
            </button>
          </div>,
          portal,
        )}
      {phase === 'idle' && <small>{tr('При входе включатся только отмеченные устройства.')}</small>}
      {phase === 'active' && (
        <small>
          {devices.screen
            ? tr('Показываем экран без звука. После показа вернём прежние настройки камеры.')
            : canShare
              ? tr('Для показа выберите окно без личных данных. Звук вкладки не передаётся.')
              : tr('Этот браузер не поддерживает показ экрана.')}
        </small>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
