import { tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { api, read, withKey, type Read } from '../../../shared/api/client';
import { useAccount, useRefresh } from '../../../shared/api/queries';
import { Form } from '../../../shared/ui';
import { AutoNote, useAutoNote } from '../../../shared/ui/AutoNote';

type Report = Read<'/api/v2/students/{student_id}/reports/{month}'>;

type Props = {
  path: { student_id: number; month: string };
  report: Report | null;
};

const outline = tr('Достижения\n\n\nРекомендации\n\n\nЦели на следующий месяц\n');

function incompleteOutline(text: string) {
  const sections = text.split(
    /^(?:Достижения|Рекомендации|Цели на следующий месяц|Achievements|Recommendations|Goals for next month)\r?$/m,
  );
  return sections.slice(1).some((section) => !section.trim());
}

function snapshot(report: Report | null) {
  return { report, value: report?.text ?? '', version: report?.version ?? null };
}

export function ReportEditor(props: Props) {
  if (useAccount().role !== 'teacher') return null;
  return <ReportDraft key={props.path.student_id + '/' + props.path.month} {...props} />;
}

function ReportDraft({ path, report: source }: Props) {
  const refresh = useRefresh();
  const [preview, setPreview] = useState<number>();
  const [receipt, setReceipt] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const fields = useRef<HTMLFieldSetElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focus = useRef<'outline' | 'preview' | 'edit' | null>(null);
  const editor = useAutoNote(
    snapshot(receipt && receipt.version > (source?.version ?? -1) ? receipt : source),
    async (base, text, signal) =>
      snapshot(
        await read(
          api.PUT('/api/v2/students/{student_id}/reports/{month}', {
            signal,
            params: { path },
            body: { expected_version: base.version, text },
          }),
        ),
      ),
    () => refresh('report', path.student_id, path.month),
  );
  const { report } = editor.server;
  const published = report?.published ? report.published_body : null;
  const visible = published === editor.text;
  const incomplete = incompleteOutline(editor.text);
  const ready = !!report?.text.trim() && !editor.dirty && !incomplete && !visible;

  useLayoutEffect(() => {
    if (!focus.current) return;
    if (focus.current === 'preview') heading.current?.focus();
    else {
      const field = fields.current?.querySelector('textarea');
      field?.focus();
      if (focus.current === 'outline') {
        const start = outline.indexOf('\n') + 1;
        field?.setSelectionRange(start, start);
      }
    }
    focus.current = null;
  });

  async function publish(current: Report, published: boolean, key: string) {
    setBusy(true);
    try {
      const saved = await read(
        api.POST('/api/v2/reports/{report_id}/publications', {
          params: { path: { report_id: current.id } },
          headers: withKey(key),
          body: { expected_version: current.version, published },
        }),
      );
      // The command confirms this exact draft, even if the following refresh fails.
      setReceipt({ ...current, ...saved, published_body: saved.published ? current.text : null });
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }

  if (report && ready && preview === report.version) {
    return (
      <>
        <h3 ref={heading} tabIndex={-1}>
          {tr('Так увидит ученик')}
        </h3>
        <p className="answer hint">{report.text}</p>
        <Form
          label={tr('Опубликовать')}
          run={(_, key) => publish(report, true, key)}
          actions={
            <button
              className="quiet"
              type="button"
              onClick={() => {
                focus.current = 'edit';
                setPreview(undefined);
              }}
            >
              {tr('Вернуться к правкам')}
            </button>
          }
        />
      </>
    );
  }

  return (
    <>
      {preview !== undefined && !visible && (
        <p role="alert">{tr('Отчёт изменился. Проверьте обновлённый текст перед публикацией.')}</p>
      )}
      <p role="status">
        {receipt &&
          receipt.version === report?.version &&
          (!editor.dirty || !receipt.published) &&
          (receipt.published ? tr('Отчёт опубликован. ') : tr('Отчёт скрыт. '))}
        {visible
          ? tr('Ученик видит эту версию.')
          : report?.published
            ? tr('Ученик видит последнюю опубликованную версию. Правки видны только вам.')
            : tr('Черновик виден только вам.')}
      </p>
      {published && !visible && (
        <details>
          <summary>{tr('Что сейчас видит ученик')}</summary>
          <p className="answer">{published}</p>
        </details>
      )}
      <fieldset className="stack" ref={fields} disabled={busy} onChange={() => setPreview(undefined)}>
        <small>
          {tr('Что уже получается самостоятельно? Что и как повторить? Какая цель на следующий месяц?')}
        </small>
        <AutoNote name="text" label={tr('Комментарий к результатам')} editor={editor} rows={8}>
          {!editor.text.trim() && (
            <button
              type="button"
              className="link"
              onClick={() => {
                focus.current = 'outline';
                editor.edit(outline);
              }}
            >
              {tr('Вставить план отчёта')}
            </button>
          )}
          {incomplete && (
            <small>{tr('Заполните все три раздела или удалите ненужные заголовки.')}</small>
          )}
        </AutoNote>
      </fieldset>
      <div className="inline">
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => {
            focus.current = 'preview';
            setPreview(report?.version);
          }}
        >
          {tr('Предпросмотр отчёта')}
        </button>
        {report?.published && (
          <Form
            secondary
            label={tr('Скрыть отчёт')}
            disabled={editor.pending || (editor.dirty && !editor.error && !editor.conflict)}
            version={report.version}
            commandScope={String(report.version)}
            confirm={tr('Ученик больше не увидит этот отчёт. Скрыть его?')}
            run={(_, key) => publish(report, false, key)}
          />
        )}
      </div>
    </>
  );
}
