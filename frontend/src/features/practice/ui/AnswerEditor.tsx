import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api, withKey } from '../../../shared/api/client';
import { useRefresh } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { Form, ru } from '../../../shared/ui';
import { assignment, send, snapshot, empty, currentStep, type Assignment } from '../api';
import { Editor } from '../model/editor';
import { AnswerField, answerReady, display } from './AnswerField';
import { AnswerFiles, attachmentIssue } from './AnswerFiles';

export type VoiceControl = (
  file: File | undefined,
  attach: (files: File[]) => void,
  onBusyChange: (busy: boolean) => void,
) => ReactNode;
export function AnswerEditor({
  work,
  voice,
  step = 0,
}: {
  work: Assignment;
  voice: VoiceControl;
  step?: number;
}) {
  const refresh = useRefresh();
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [lastWrite, setLastWrite] = useState<'draft' | 'attempt'>();
  const [editor] = useState(
    () =>
      new Editor(snapshot(work, step), {
        write: (command) => {
          setLastWrite(command.kind);
          return send(work.id, step, command);
        },
        check: async () => snapshot(await assignment(work.id), step),
        saved: (attempt) => {
          if (attempt) void refresh();
        },
        denied: () => {
          setDenied(true);
          void refresh();
        },
      }),
  );
  const state = useSyncExternalStore(editor.subscribe, editor.view);
  useWarnOnLeave(state.unsaved && !denied);
  useEffect(() => editor.synchronize(snapshot(work, step)), [editor, work, step]);
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) void editor.flush();
    };
    const resume = () => {
      if (['unknown', 'offline'].includes(editor.view().phase)) void editor.retry(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', resume);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', resume);
      editor.dispose();
    };
  }, [editor]);
  const question = step && work.adaptation?.current ? work.adaptation.current : work;
  if (denied) return <p role="alert">Работа больше недоступна.</p>;
  if (!state.value || !empty(question))
    return <p role="alert">Обновите приложение для этого типа ответа.</p>;
  if (state.phase === 'closed') return null;
  const isVoice = state.value.type === 'voice';
  const issue = !isVoice && attachmentIssue(state.files);
  const locked = state.blocked || editor.awaitingReceipt;
  const pending = !!state.other || state.phase === 'unknown' || state.phase === 'offline';
  const ready =
    !locked &&
    !pending &&
    !issue &&
    !(isVoice && voiceBusy) &&
    answerReady(question, state.value, !!state.files.length);
  const rejected = state.phase === 'error' && !locked && lastWrite === 'attempt';
  const localStatus = isVoice
    ? state.files.length
      ? 'Запись пока только в этой вкладке. При перезагрузке она исчезнет.'
      : 'Запишите ответ или выберите аудиофайл.'
    : state.files.length
      ? 'Файлы пока только в этой вкладке. Они отправятся вместе с ответом.'
      : question.draft || lastWrite === 'draft'
        ? ru.editor.clean
        : '';
  if (step && !currentStep(work))
    return state.unsaved ? (
      <div role="status" className="conflict stack">
        <strong>Закрепление приостановлено</strong>
        <p>Сначала исправьте основной ответ. Ваш черновик шага {step} остался в этой вкладке.</p>
        <p className="answer">{display(state.value, question)}</p>
        {state.other && (
          <button className="quiet" type="button" onClick={() => editor.resolve(false)}>
            Отменить несохранённые изменения шага
          </button>
        )}
      </div>
    ) : null;
  return (
    <section className="stack">
      {step > 0 && <h3>Закрепление · {step}</h3>}
      {step > 0 && <p className="phrase">{question.prompt}</p>}
      {step > 0 && work.adaptation?.current?.hint && (
        <p className="hint">{work.adaptation.current.hint}</p>
      )}
      <small>
        {isVoice
          ? 'Преподаватель услышит запись только после отправки.'
          : work.mode === 'homework'
            ? 'До отправки ответ виден только вам'
            : 'Преподаватель видит ваш ввод'}
      </small>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void editor.submit();
        }}
      >
        <fieldset
          className="stack"
          disabled={locked}
          onBlur={() => {
            if (state.phase === 'dirty') void editor.flush();
          }}
        >
          <AnswerField
            question={question}
            answer={state.value}
            edit={editor.edit}
            compose={editor.compose}
          />
          {isVoice
            ? voice(state.files[0], editor.attach, setVoiceBusy)
            : !step &&
              work.mode === 'homework' && (
                <>
                  {question.kind === 'open' && <small>Можно сдать только файлы, без текста.</small>}
                  <AnswerFiles files={state.files} attach={editor.attach} />
                </>
              )}
          {issue && (
            <small className="problem" role="alert">
              {issue}
            </small>
          )}
          <div className="inline">
            <button type="submit" disabled={!ready}>
              {work.mode === 'homework' && !step
                ? 'Сдать'
                : !step && work.status === 'incorrect'
                  ? 'Проверить ещё раз'
                  : 'Проверить'}
            </button>
            <small role="status">
              {state.phase === 'clean'
                ? localStatus
                : rejected
                  ? 'Ответ не отправлен'
                  : ru.editor[state.phase]}
            </small>
          </div>
        </fieldset>
      </form>
      {!step && !work.hint && work.hint_available !== false && (
        <Form
          label="Попросить подсказку"
          disabled={locked || pending}
          secondary
          run={async (_, key) =>
            api.POST('/api/v2/assignments/{assignment_id}/hints', {
              params: { path: { assignment_id: work.id } },
              headers: withKey(key),
              body: { expected_version: await editor.confirmedVersion() },
            })
          }
        />
      )}
      {state.details && <span role="alert">{state.details}</span>}
      {state.other ? (
        <div className="conflict stack" role="alert">
          <strong>На сервере</strong>
          <p className="answer">{display(state.other.value, question)}</p>
          {!!state.files.length && (
            <p>
              {isVoice
                ? state.other.editable
                  ? 'Запись останется в этой вкладке при любом выборе ответа.'
                  : 'Работа уже закрыта. При загрузке ответа с сервера локальная запись удалится.'
                : state.other.editable
                  ? 'Выбранные файлы останутся в форме при любом выборе ответа.'
                  : 'Работа уже закрыта. Сверьте выбранные файлы с последней попыткой. При загрузке ответа выбор файлов сбросится.'}
            </p>
          )}
          <div className="inline">
            <button
              className="quiet"
              onClick={() => {
                editor.resolve(false);
                if (state.other?.editable && state.files.length) editor.attach(state.files);
              }}
            >
              Загрузить с сервера
            </button>
            {state.other.editable && (
              <button onClick={() => editor.resolve(true)}>Сохранить мой вариант</button>
            )}
          </div>
        </div>
      ) : (
        !rejected &&
        ['unknown', 'offline', 'error'].includes(state.phase) && (
          <>
            {editor.awaitingReceipt && (
              <p className="hint">
                Отправка пока не подтверждена. Сначала проверим, дошёл ли ответ. При необходимости
                повторим отправку с тем же текстом и вложениями.
              </p>
            )}
            <button className="quiet" onClick={() => void editor.retry()}>
              {state.phase === 'error' && !locked ? 'Повторить сохранение' : 'Проверить и повторить'}
            </button>
          </>
        )
      )}
    </section>
  );
}
