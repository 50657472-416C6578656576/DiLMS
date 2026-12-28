import { useState } from 'react';
import { api, read, withKey, type Read } from '../../../shared/api/client';
import { useRefresh } from '../../../shared/api/queries';
import { Form } from '../../../shared/ui';
import { AutoNote, useAutoNote } from '../../../shared/ui/AutoNote';

type Report = Read<'/api/v2/students/{student_id}/reports/{month}'>;

type Props = {
  path: { student_id: number; month: string };
  report: Report | null;
};
function snapshot(report: Report | null) {
  return { report, value: report?.text ?? '', version: report?.version ?? null };
}
export function ReportEditor(props: Props) {
  return <ReportDraft key={props.path.student_id + '/' + props.path.month} {...props} />;
}

function ReportDraft({ path, report: source }: Props) {
  const refresh = useRefresh();
  const [preview, setPreview] = useState<number>();
  const editor = useAutoNote(
    snapshot(source),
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
  const ready = !!report?.text.trim() && !editor.dirty;

  if (report && ready && preview === report.version) {
    return (
      <>
        <h3>Так увидит ученик</h3>
        <p className="answer hint">{report.text}</p>
        <Form
          label="Опубликовать"
          run={(_, key) =>
            api.POST('/api/v2/reports/{report_id}/publications', {
              params: { path: { report_id: report.id } },
              headers: withKey(key),
              body: { expected_version: preview, published: true },
            })
          }
        />
        <button className="quiet" type="button" onClick={() => setPreview(undefined)}>
          Вернуться к правкам
        </button>
      </>
    );
  }

  return (
    <>
      <p>
        {report?.published
          ? 'Ученику доступна последняя опубликованная версия. Правки видны только вам до повторной публикации.'
          : 'Черновик виден только вам.'}
      </p>
      <AutoNote name="text" label="Комментарий к результатам" editor={editor} />
      {report && (
        <div className="inline">
          <button
            type="button"
            className="quiet"
            disabled={!ready}
            onClick={() => setPreview(report.version)}
          >
            Предпросмотр отчёта
          </button>
          {report.published && (
            <Form
              secondary
              label="Скрыть отчёт"
              confirm="Ученик больше не увидит этот отчёт. Скрыть его?"
              run={(_, key) =>
                api.POST('/api/v2/reports/{report_id}/publications', {
                  params: { path: { report_id: report.id } },
                  headers: withKey(key),
                  body: { expected_version: report.version, published: false },
                })
              }
            />
          )}
        </div>
      )}
    </>
  );
}
