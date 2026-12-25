import { useEffect, useRef, useState } from "react";
import { AudioLines, Lightbulb, Mic, Send, Square, Trash2 } from "lucide-react";
import { AudioBusy, claimAudio } from "../audioLease";
import { requestId } from "../api";
import { useUnsavedChanges } from "../navigation";
import type { Block } from "../types";
import { ErrorBox, errorText, useOperation, type Command } from "./common";
import { prepareVoice, recordVoice, voiceSeconds } from "./voice";
import "./voice.css";

type Phase = "idle" | "asking" | "recording" | "processing" | "sending";
type Clip = { audio: Blob; version: number; requestId: string };

function Preview({ audio }: { audio: Blob }) {
  const playback = useRef<AbortController | null>(null);
  const position = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const stop = () => playback.current?.abort();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [audio]);

  async function toggle() {
    if (playback.current) return playback.current.abort();
    const controller = new AbortController();
    playback.current = controller;
    setError("");
    setPlaying(true);
    let release: (() => void) | undefined;
    let player: HTMLAudioElement | undefined;
    controller.signal.addEventListener(
      "abort",
      () => {
        if (player) {
          position.current = player.ended ? 0 : player.currentTime;
          player.pause();
          URL.revokeObjectURL(player.src);
          player.removeAttribute("src");
          player.load();
        }
        release?.();
        playback.current = null;
        setPlaying(false);
      },
      { once: true },
    );
    try {
      release = await claimAudio("voice");
      if (controller.signal.aborted) return release();
      // Attach playable media only while this tab owns the audio lease.
      player = new Audio(URL.createObjectURL(audio));
      player.currentTime = position.current;
      player.onpause = player.onended = () => controller.abort();
      await player.play();
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(
        e instanceof AudioBusy ? e.message : "Не удалось воспроизвести запись.",
      );
      controller.abort();
    }
  }
  return (
    <>
      <button type="button" className="cr-button" onClick={() => void toggle()}>
        <AudioLines size={16} />
        {playing ? "Приостановить прослушивание" : "Прослушать перед отправкой"}
      </button>
      <ErrorBox message={error} />
    </>
  );
}

export function VoiceAnswer({
  block,
  command,
  recoverAudio,
}: {
  recoverAudio: (audio: Blob) => void;
  block: Block;
  command: Command;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [clip, setClip] = useState<Clip>();
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const operation = useRef<AbortController | null>(null);
  const interrupted = useRef<AbortController | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const hint = useOperation();
  const editable = block.status === "draft" || block.status === "returned";
  const changed = clip && block.version !== clip.version;
  const idle = phase === "idle";
  useUnsavedChanges(!idle || !!clip);
  const saved = useRef<Blob | undefined>(undefined);
  useEffect(() => {
    saved.current = clip?.audio;
  }, [clip]);
  useEffect(
    () => () => {
      if (saved.current) recoverAudio(saved.current);
    },
    [recoverAudio],
  );

  function cancel() {
    operation.current?.abort();
    operation.current = null;
    stop.current = null;
    setPhase("idle");
  }

  useEffect(() => {
    function hide() {
      stop.current?.();
    }
    function onVisibility() {
      if (document.hidden) hide();
    }
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", onVisibility);
      // Finish the local clip on a live revision. Explicit cancellation still
      // discards it. The parent refuses recovery on exit or loss of access.
      interrupted.current = operation.current;
      operation.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (phase !== "recording") return;
    const start = performance.now();
    const timer = setInterval(() => {
      setSeconds(
        Math.min(voiceSeconds, Math.floor((performance.now() - start) / 1000)),
      );
    }, 250);
    return () => clearInterval(timer);
  }, [phase]);

  async function prepare(file?: File) {
    if (!editable || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setError("");
    let input: Blob | undefined = file;
    let release: (() => void) | undefined;
    try {
      if (!input) {
        setPhase("asking");
        stop.current = cancel;
        release = await claimAudio("voice");
        if (controller.signal.aborted) return;
        controller.signal.addEventListener("abort", release, { once: true });
        input = await recordVoice(controller.signal, (finish) => {
          stop.current = finish;
          setSeconds(0);
          setPhase("recording");
        });
      }
      if (
        !input ||
        (controller.signal.aborted && interrupted.current !== controller)
      )
        return;
      stop.current = null;
      setPhase("processing");
      const audio = await prepareVoice(input, !file);
      if (interrupted.current === controller) recoverAudio(audio);
      else if (!controller.signal.aborted)
        setClip({ audio, version: block.version, requestId: requestId() });
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(
        e instanceof AudioBusy || (input && e instanceof Error)
          ? e.message
          : "Не удалось включить микрофон. Разрешите доступ в браузере или выберите аудиофайл.",
      );
    } finally {
      if (release) controller.signal.removeEventListener("abort", release);
      release?.();
      if (operation.current === controller) {
        stop.current = null;
        operation.current = null;
        setPhase("idle");
      }
    }
  }

  async function send() {
    if (!idle || !clip || changed || !editable) return;
    setPhase("sending");
    setError("");
    const data = new FormData();
    data.set("id", String(block.id));
    data.set("version", String(clip.version));
    data.set("request_id", clip.requestId);
    data.set("audio", clip.audio, "answer.wav");
    try {
      await command("voice", data);
      saved.current = undefined;
      setClip(undefined);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPhase("idle");
    }
  }

  if (!editable && !clip && idle) return null;
  return (
    <div className="cr-stack cr-close-stack">
      <p className="cr-muted">
        До 2 минут. До отправки запись доступна только вам в этой вкладке.
      </p>
      {phase === "asking" && (
        <div className="cr-row">
          <span role="status">Ждём разрешения на микрофон…</span>
          <button type="button" className="cr-button" onClick={cancel}>
            Отмена
          </button>
        </div>
      )}
      {phase === "recording" && (
        <div className="cr-row">
          <span role="status" className="cr-recording">
            <Mic size={16} />
            Запись идёт
          </span>
          <span className="cr-recording-clock" role="timer">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} /
            2:00
          </span>
          <button
            type="button"
            className="cr-button"
            onClick={() => stop.current?.()}
          >
            <Square size={14} fill="currentColor" />
            Остановить запись
          </button>
        </div>
      )}
      {phase === "processing" && <span role="status">Готовим запись…</span>}
      {(idle || phase === "sending") && (
        <>
          {clip && <Preview key={clip.requestId} audio={clip.audio} />}
          {changed && (
            <p className="cr-alert cr-danger" role="alert">
              Задание изменилось. Эту запись нельзя отправить. Сверьте историю
              ответов.
            </p>
          )}
          <div className="cr-row">
            {clip && !changed && editable && (
              <button
                type="button"
                className="cr-button cr-primary"
                disabled={!idle}
                onClick={send}
              >
                <Send size={16} />
                {idle ? "Отправить запись" : "Отправляем…"}
              </button>
            )}
            {editable && (
              <>
                <button
                  type="button"
                  className={"cr-button" + (clip ? "" : " cr-primary")}
                  disabled={!idle}
                  onClick={() => void prepare()}
                >
                  <Mic size={16} />
                  {clip ? "Перезаписать" : "Записать ответ"}
                </button>
                <button
                  type="button"
                  className="cr-button"
                  disabled={!idle}
                  onClick={() => picker.current?.click()}
                >
                  <AudioLines size={16} />
                  Выбрать аудиофайл
                </button>
                <input
                  ref={picker}
                  className="cr-voice-file"
                  type="file"
                  accept="audio/*"
                  aria-label="Аудиофайл до 10 МБ"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void prepare(file);
                  }}
                />
              </>
            )}
            {clip && (
              <button
                type="button"
                className="cr-button cr-quiet"
                disabled={!idle}
                onClick={() => {
                  setClip(undefined);
                  setError("");
                }}
              >
                <Trash2 size={16} />
                Удалить запись
              </button>
            )}
            {editable && block.has_hint && !block.hint_shown && (
              <button
                type="button"
                className="cr-button cr-quiet"
                disabled={!idle || hint.busy}
                onClick={() =>
                  void hint.run(() => command("hint", { id: block.id }))
                }
              >
                <Lightbulb size={17} />
                Подсказка
              </button>
            )}
          </div>
        </>
      )}
      {block.hint_shown && block.hint && (
        <p className="cr-hint cr-copy">
          <b>Подсказка. </b>
          {block.hint}
        </p>
      )}
      <ErrorBox message={error || hint.error} />
    </div>
  );
}
