import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
} from "lucide-react";
import { CallSession, type Room, type View } from "./session";
import "./call.css";

function Playback({
  stream,
  kind,
}: {
  stream?: MediaStream;
  kind: "local" | "remote" | "sound";
}) {
  const element = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const player = element.current!;
    let active = true;
    player.srcObject = stream ?? null;
    setBlocked(false);
    if (stream)
      void player.play().catch(() => {
        if (active) setBlocked(true);
      });
    return () => {
      active = false;
      player.srcObject = null;
    };
  }, [stream]);
  const attrs = { ref: element, autoPlay: true, "data-testid": "call-" + kind };
  return (
    <>
      {kind === "sound" ? (
        <audio {...attrs} />
      ) : (
        <video
          {...attrs}
          muted={kind === "local"}
          playsInline
          aria-label={kind === "local" ? "Ваше видео" : "Видео собеседника"}
        />
      )}
      {blocked && (
        <button
          className="cr-button call-play"
          type="button"
          onClick={() =>
            void element.current
              ?.play()
              .then(() => setBlocked(false))
              .catch(() => setBlocked(true))
          }
        >
          <Volume2 size={16} /> Начать воспроизведение
        </button>
      )}
    </>
  );
}

export function VideoCall(room: Room) {
  const session = useRef<CallSession | null>(null);
  const [view, setView] = useState<View>();
  const [error, setError] = useState<string>();
  const panel = useRef<HTMLElement>(null);
  const mic = useRef<HTMLButtonElement>(null);
  const [quick, setQuick] = useState(false);
  const hasControls = !!view?.own;
  useEffect(() => {
    if (!hasControls || !mic.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      setQuick(!entry.isIntersecting);
    });
    observer.observe(mic.current);
    return () => {
      observer.disconnect();
      setQuick(false);
    };
  }, [hasControls]);
  useEffect(() => {
    const leave = () => session.current?.close();
    const offline = () =>
      session.current?.close("Нет связи с интернетом. Проверьте сеть.");
    window.addEventListener("pagehide", leave);
    window.addEventListener("offline", offline);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("offline", offline);
      leave();
    };
  }, [room.lid, room.epoch, room.teacher]);

  function enter(withMedia: boolean) {
    if (session.current) return;
    setError(undefined);
    setView({
      status: withMedia
        ? "Ожидаем разрешения на камеру и микрофон…"
        : "Подключаемся…",
    });
    const call = new CallSession(
      room,
      (patch) => {
        if (session.current === call)
          setView((current) => current && { ...current, ...patch });
      },
      (message) => {
        if (session.current !== call) return;
        session.current = null;
        setView(undefined);
        setError(message);
      },
    );
    session.current = call;
    void call.enter(withMedia);
  }

  if (!view)
    return (
      <div className="call-panel">
        {error && (
          <p role="alert" className="call-warning">
            {error}
          </p>
        )}
        <div className="cr-row">
          <button
            className="cr-button cr-primary"
            type="button"
            onClick={() => enter(true)}
          >
            <Video size={18} />
            {error ? "Переподключиться" : "Войти в звонок"}
          </button>
          <button
            className="cr-button"
            type="button"
            onClick={() => enter(false)}
          >
            Войти без камеры и микрофона
          </button>
        </div>
        <p className="cr-muted">
          {error
            ? "При переподключении включатся камера и микрофон."
            : "При обычном входе включатся камера и микрофон."}
        </p>
      </div>
    );

  const { own, other, pending } = view;
  const sharing = !!own?.screen;
  const peer = room.teacher ? "Ученик" : "Преподаватель";
  const micAction = own?.mic ? "Выключить микрофон" : "Включить микрофон";
  const micControl = {
    disabled: !!pending && !own?.mic,
    onClick: () => void session.current?.toggle("mic"),
  };
  const MicIcon = own?.mic ? Mic : MicOff;
  return (
    <section
      className="call-panel"
      aria-label="Звонок"
      ref={panel}
      tabIndex={-1}
    >
      <div className="cr-between">
        <strong data-testid="call-status" role="status">
          {view.status}
        </strong>
        {other && (
          <span className="cr-muted">
            {peer} · {other.mic ? "микрофон включён" : "микрофон выключен"}
            {other.screen &&
              (other.sound ? " · экран со звуком" : " · экран без звука")}
          </span>
        )}
      </div>
      {own && (
        <div className={"call-stage" + (other ? " paired" : "")}>
          {other && (
            <div className="call-video">
              <Playback kind="remote" stream={view.remote} />
              {other.sound && <Playback kind="sound" stream={view.sound} />}
              {!other.camera && !other.screen && <span>Камера выключена</span>}
            </div>
          )}
          <div
            className={"call-video call-local" + (sharing ? " sharing" : "")}
          >
            <Playback kind="local" stream={view.local} />
            <span>
              {sharing
                ? "Ваш экран"
                : own.camera
                  ? "Вы"
                  : "Ваша камера выключена"}
            </span>
          </div>
        </div>
      )}
      <div className="cr-row call-tools">
        {own && (
          <>
            <button
              type="button"
              className="cr-button"
              ref={mic}
              {...micControl}
            >
              <MicIcon size={17} />
              {micAction}
            </button>
            <button
              type="button"
              className="cr-button"
              disabled={(!!pending && !own.camera) || sharing}
              onClick={() => void session.current?.toggle("camera")}
            >
              {own.camera ? <Video size={17} /> : <VideoOff size={17} />}
              {own.camera ? "Выключить камеру" : "Включить камеру"}
            </button>
            {typeof navigator.mediaDevices.getDisplayMedia === "function" && (
              <button
                type="button"
                className="cr-button"
                disabled={!!pending && !sharing}
                onClick={() => void session.current?.toggle("screen")}
              >
                <MonitorUp size={17} />
                {sharing ? "Остановить показ" : "Показать экран"}
              </button>
            )}
          </>
        )}
        <button
          className="cr-button call-leave"
          type="button"
          onClick={() => session.current?.close()}
        >
          <PhoneOff size={17} />
          Выйти из звонка
        </button>
      </div>
      {own &&
        quick &&
        createPortal(
          <div
            className="call-quick"
            role="group"
            aria-label="Управление звонком"
          >
            <button
              type="button"
              aria-label={micAction + " в звонке"}
              title={micAction}
              {...micControl}
            >
              <MicIcon size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                panel.current?.focus({ preventScroll: true });
                mic.current?.scrollIntoView({ block: "center" });
              }}
            >
              <Phone size={16} aria-hidden="true" /> К звонку
            </button>
          </div>,
          document.body,
        )}
      {pending && (
        <p role="status" className="cr-muted">
          Ожидаем разрешения браузера…
        </p>
      )}
      {view.warning && (
        <p role="alert" className="call-warning">
          {view.warning}
        </p>
      )}
      {own &&
        (sharing ? (
          <p role="status" className={own.sound ? "cr-muted" : "call-warning"}>
            {own.sound
              ? "Передаём экран со звуком."
              : "Показ экрана без звука. Для передачи звука выберите вкладку со звуком и разрешите доступ."}{" "}
            После показа камера вернётся в прежнее состояние.
          </p>
        ) : (
          <p className="cr-muted">
            {typeof navigator.mediaDevices.getDisplayMedia === "function"
              ? "Для показа выберите окно без личных данных. Звук вкладки разрешите в окне выбора."
              : "Этот браузер не поддерживает показ экрана."}
          </p>
        ))}
    </section>
  );
}
