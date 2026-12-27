import { useState } from 'react';
import { api, read, withKey, type Read } from '../../../shared/api/client';
import { Form, Note, value } from '../../../shared/ui';

type Report = Read<'/api/v2/students/{student_id}/reports/{month}'>;

export function ReportEditor({
  path,
  report,
}: {
  path: { student_id: number; month: string };
  report: Report | null;
}) {
  const [dirty, setDirty] = useState(false);
  const [savedVersion, setSavedVersion] = useState<number>();
  const [preview, setPreview] = useState<number>();
  const refreshing = savedVersion !== undefined && (report?.version ?? 0) < savedVersion;
  const ready = !!report && !!report.text.trim() && !dirty && !refreshing;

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
      <Form
        label="Сохранить черновик"
        version={report?.version ?? null}
        onDirtyChange={setDirty}
        compare={<p>{report?.text}</p>}
        run={async (form) => {
          const saved = await read(
            api.PUT('/api/v2/students/{student_id}/reports/{month}', {
              params: { path },
              body: { expected_version: report?.version ?? null, text: value(form, 'text') },
            }),
          );
          setSavedVersion(saved.version);
        }}
      >
        <Note name="text" label="Комментарий к результатам" defaultValue={report?.text} />
      </Form>
      {dirty && <small role="status">Для предпросмотра сохраните изменения.</small>}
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
