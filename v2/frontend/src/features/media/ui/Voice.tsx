import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { claimDevice } from '../../../shared/lib/device';
import { toVoice } from '../model/wave';

function release(recording?: MediaRecorder) {
  if (recording?.state === 'recording') recording.stop();
  recording?.stream.getTracks().forEach((track) => track.stop());
}
export function Voice({ file, attach }: { file: File | undefined; attach: (files: File[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [src, setSrc] = useState('');
  const [recording, setRecording] = useState(false);
  const live = useRef(true);
  const unlock = useRef<(() => void) | undefined>(undefined);
  const recorder = useRef<MediaRecorder | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      live.current = false;
      unlock.current?.();
      release(recorder.current);
      clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    if (!file) {
      setSrc('');
      return;
    }
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  async function convert(data: Blob) {
    if (!live.current) return;
    setBusy(true);
    setError('');
    try {
      const answer = await toVoice(data);
      if (live.current) attach([answer]);
    } catch {
      setError('Не удалось прочитать запись. Проверьте формат и длительность.');
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    setBusy(true);
    setError('');
    let stream: MediaStream | undefined;
    try {
      unlock.current = await claimDevice();
      if (!live.current) {
        unlock.current();
        return;
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!live.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const device = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      device.ondataavailable = (event) => chunks.push(event.data);
      device.onstop = () => {
        clearTimeout(timer.current);
        release(device);
        unlock.current?.();
        if (live.current) {
          setRecording(false);
          void convert(new Blob(chunks, { type: device.mimeType }));
        }
      };
      device.start();
      recorder.current = device;
      setRecording(true);
      timer.current = window.setTimeout(() => release(device), 599_000);
    } catch {
      unlock.current?.();
      stream?.getTracks().forEach((track) => track.stop());
      setError('Микрофон недоступен. Разрешите запись или выберите аудиофайл.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="stack">
      <div className="inline">
        {recording ? (
          <button type="button" onClick={() => release(recorder.current)}>
            <Square size={16} /> Остановить
          </button>
        ) : (
          <button className="quiet" type="button" onClick={() => void start()} disabled={busy}>
            <Mic size={16} /> Записать ответ
          </button>
        )}
      </div>
      {!recording && (
        <label>
          Или загрузите аудио
          <input
            type="file"
            accept="audio/*"
            disabled={busy}
            onChange={(event) => {
              const blob = event.target.files?.[0];
              if (blob) void convert(blob);
            }}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      {src && (
        <>
          <audio
            src={src}
            controls
            onPlay={async (event) => {
              const player = event.currentTarget;
              try {
                unlock.current = await claimDevice();
                if (!live.current || player.paused) unlock.current();
              } catch {
                player.pause();
                setError('Освободите устройства в другой вкладке.');
              }
            }}
            onPause={() => unlock.current?.()}
          />
          <div className="inline">
            <a href={src} download="answer.wav">
              Скачать черновик
            </a>
            <button type="button" className="link" onClick={() => attach([])}>
              Удалить запись
            </button>
          </div>
        </>
      )}
    </section>
  );
}
