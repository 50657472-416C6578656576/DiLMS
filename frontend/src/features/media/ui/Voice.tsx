import { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, Pause, Play, Square } from 'lucide-react';
import { RequestError } from '../../../shared/api/client';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { clock, toVoice, voiceDuration } from '../../../shared/lib/wave';
import { record } from '../model/record';
import { usePreview } from './usePreview';

type Props = {
  file: File | undefined;
  attach: (files: File[]) => void;
  minutes?: number | undefined;
  onBusyChange?: (busy: boolean) => void;
};

function Timer({ minutes }: { minutes: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => {
      setSeconds(Math.min(minutes * 60, Math.floor((performance.now() - start) / 1000)));
    }, 250);
    return () => clearInterval(timer);
  }, [minutes]);
  return (
    <span role="timer">
      {clock(seconds)} / {clock(minutes * 60)}
    </span>
  );
}

export function Voice({ file, attach, minutes = 10, onBusyChange }: Props) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'recording' | 'processing'>('idle');
  const [limit, setLimit] = useState(minutes);
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const finish = useRef<(() => void) | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { url, playing, toggle } = usePreview(file, setError);
  const duration = file ? voiceDuration(file) : 0;
  const tooLong = duration > minutes * 60;
  const busy = phase !== 'idle' || playing || tooLong;
  useWarnOnLeave(phase !== 'idle');
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  function cancel() {
    operation.current?.abort();
    operation.current = null;
    finish.current = null;
    setPhase('idle');
  }
  useEffect(() => {
    const hide = () => finish.current?.();
    const visibility = () => {
      if (document.hidden) hide();
    };
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', visibility);
      operation.current?.abort();
    };
  }, []);

  async function prepare(upload?: File) {
    if (operation.current || playing) return;
    const controller = new AbortController();
    operation.current = controller;
    setError('');
    let input: Blob | undefined = upload;
    try {
      if (!input) {
        setPhase('asking');
        finish.current = cancel;
        input = await record(controller.signal, minutes, (stop) => {
          finish.current = stop;
          setLimit(minutes);
          setPhase('recording');
        });
      }
      if (!input || controller.signal.aborted) return;
      finish.current = null;
      setPhase('processing');
      const answer = await toVoice(input, minutes, !upload);
      if (!controller.signal.aborted) attach([answer]);
    } catch (cause) {
      if (controller.signal.aborted) return;
      let reason: string;
      if (cause instanceof RequestError && cause.code === 'device.busy' && navigator.locks)
        reason = 'Завершите звонок, запись или прослушивание в других окнах студии и попробуйте снова.';
      else if (cause instanceof RequestError) reason = cause.message;
      else if (!input) reason = 'Микрофон недоступен. Разрешите запись или выберите аудиофайл.';
      else if (cause instanceof Error && cause.message === 'voice.empty')
        reason = 'Запись пустая. Попробуйте ещё раз.';
      else if (cause instanceof Error && cause.message === 'voice.length')
        reason = `Выберите аудиофайл длительностью до ${minutes} мин.`;
      else if (cause instanceof Error && cause.message === 'voice.size')
        reason = 'Выберите аудиофайл размером до 32 МБ.';
      else reason = 'Не удалось прочитать запись. Запишите ответ ещё раз или выберите WAV или MP3.';
      setError(file ? reason + ' В ответе осталась прежняя запись.' : reason);
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        finish.current = null;
        setPhase('idle');
      }
    }
  }

  return (
    <section className="stack" aria-label="Голосовой ответ">
      <small>Ответ до {minutes} мин. Аудиофайл до 32 МБ.</small>
      {phase === 'asking' && (
        <div className="inline">
          <span role="status">Ждём разрешения на микрофон…</span>
          <button type="button" className="quiet" onClick={cancel}>
            Отмена
          </button>
        </div>
      )}
      {(phase === 'recording' || phase === 'processing') && (
        <div className="inline">
          {phase === 'recording' ? (
            <>
              <strong className="inline" role="status">
                <Mic size={16} aria-hidden /> Запись идёт
              </strong>
              <Timer minutes={limit} />
              <button type="button" onClick={() => finish.current?.()}>
                <Square size={16} aria-hidden /> Остановить запись
              </button>
              {limit !== minutes && (
                <small role="status">
                  Сейчас можно отправить до {minutes} мин. Таймер этой записи остался прежним.
                </small>
              )}
            </>
          ) : (
            <span role="status">Готовим запись…</span>
          )}
          <button type="button" className="link" onClick={cancel}>
            {file ? 'Оставить прежнюю запись' : 'Отменить запись'}
          </button>
        </div>
      )}
      {phase === 'idle' && (
        <>
          {file && url && (
            <div className="inline">
              <button type="button" className="quiet" onClick={() => void toggle()}>
                {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
                {playing ? 'Приостановить прослушивание' : 'Прослушать перед отправкой'}
              </button>
              <small>Длительность {clock(duration)}</small>
              <a href={url} download="answer.wav">
                Скачать черновик
              </a>
              <button
                type="button"
                className="link"
                onClick={() => {
                  setError('');
                  attach([]);
                }}
              >
                Удалить запись
              </button>
            </div>
          )}
          {tooLong && (
            <p className="problem" role="alert">
              Запись длиннее нового лимита в {minutes} мин. Запишите ответ заново или выберите другой
              файл.
            </p>
          )}
          <div className="inline">
            <button
              type="button"
              className={file ? 'quiet' : ''}
              disabled={playing}
              onClick={() => void prepare()}
            >
              <Mic size={16} aria-hidden /> {file ? 'Перезаписать' : 'Записать ответ'}
            </button>
            <button
              type="button"
              className="quiet"
              disabled={playing}
              onClick={() => picker.current?.click()}
            >
              <AudioLines size={16} aria-hidden /> Выбрать аудиофайл
            </button>
            <input
              ref={picker}
              hidden
              aria-label="Или загрузите аудио"
              type="file"
              accept="audio/*"
              disabled={playing}
              onChange={(event) => {
                const blob = event.target.files?.[0];
                event.target.value = '';
                if (blob) void prepare(blob);
              }}
            />
          </div>
        </>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
