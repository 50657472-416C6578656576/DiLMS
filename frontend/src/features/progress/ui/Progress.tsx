import { tr } from '../../../shared/i18n';
import { useRef } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { api, read, RequestError } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh } from '../../../shared/api/queries';
import { today } from '../../../shared/lib/time';
import { Remote } from '../../../shared/ui';
import { MonthPicker } from '../../../shared/ui/MonthPicker';
import { Bookmark, Bookmarks } from './Bookmarks';
import { Journal } from './Journal';
import { PublishedReport, PupilProgress, type RenderGrade } from './PupilProgress';
import { ReportEditor } from './ReportEditor';

export { Bookmark, Bookmarks };
export { Warmups } from './Journal';

export function Progress({
  student_id,
  initialMonth = '',
  pupilTimezone,
  renderGrade,
}: {
  student_id: number;
  initialMonth?: string;
  pupilTimezone?: string | undefined;
  renderGrade?: RenderGrade | undefined;
}) {
  const user = useAccount();
  const refresh = useRefresh();
  const editor = useRef<HTMLHeadingElement>(null);
  const journal = useRef<HTMLDivElement>(null);
  const timezone = user.role === 'teacher' && pupilTimezone ? pupilTimezone : user.timezone;
  const month = initialMonth || today(timezone).slice(0, 7);
  const path = { student_id, month };
  const pupil = user.role === 'student' && user.student_id === student_id;
  const allowed = pupil || user.role === 'teacher';
  const progress = useRead(
    ['progress', student_id, month],
    (signal) =>
      read(
        api.GET('/api/v2/students/{student_id}/progress', {
          signal,
          params: { path: { student_id }, query: { month } },
        }),
      ),
    undefined,
    allowed,
  );
  const report = useRead(
    ['report', student_id, month],
    async (signal) => {
      try {
        return await read(
          api.GET('/api/v2/students/{student_id}/reports/{month}', { params: { path }, signal }),
        );
      } catch (error) {
        if (error instanceof RequestError && error.status === 404) return { missing: true } as const;
        throw error;
      }
    },
    pupil ? 30_000 : undefined,
    allowed,
  );
  if (!allowed) return <p>{tr('Прогресс недоступен.')}</p>;
  return (
    <div className="stack pupil-progress">
      <div className="inline between pupil-progress-bar">
        {pupil ? (
          <a className="inline" href="#works">
            <ArrowLeft size={17} aria-hidden />
            {tr(' Мои работы')}
          </a>
        ) : (
          <div className="inline">
            <button type="button" className="link" onClick={() => editor.current?.focus()}>
              {tr('К отчёту')}
            </button>
            <button type="button" className="link" onClick={() => journal.current?.focus()}>
              {tr('К журналу')}
            </button>
          </div>
        )}
        <small>
          {tr('Время ученика · ')}
          {timezone.split('/').at(-1)?.replaceAll('_', ' ')}
        </small>
        <MonthPicker month={month} route={(period) => 'progress/' + student_id + '/' + period} />
      </div>
      {pupil && (
        <section className="paper stack" aria-label={tr('Отчёт за месяц')}>
          <div className="inline between">
            <h2>{tr('Отчёт за месяц')}</h2>
            <button
              type="button"
              className="quiet"
              aria-label={tr('Обновить отчёт и итоги месяца')}
              disabled={report.isFetching || progress.isFetching}
              onClick={() => {
                void report.refetch();
                void progress.refetch();
                void refresh('progress-attempts', student_id, month);
              }}
            >
              <RefreshCw size={17} aria-hidden />
            </button>
          </div>
          <Remote query={report}>
            {(result) =>
              report.isError ? null : 'missing' in result ||
                !result.published ||
                result.month !== month ? (
                <p>{tr('Отчёт пока не опубликован.')}</p>
              ) : (
                <PublishedReport text={result.text} />
              )
            }
          </Remote>
        </section>
      )}
      <Remote query={progress}>
        {(data) => (
          <PupilProgress
            data={data}
            student_id={student_id}
            month={month}
            timezone={timezone}
            renderGrade={pupil ? undefined : renderGrade}
          />
        )}
      </Remote>
      {pupil ? (
        <Bookmarks student_id={student_id} />
      ) : (
        <div className="columns">
          <section className="paper stack" aria-label={tr('Отчёт за месяц')}>
            <h2 ref={editor} tabIndex={-1}>
              {tr('Отчёт за месяц')}
            </h2>
            <Remote query={report}>
              {(result) => (
                <ReportEditor
                  key={student_id + '-' + month}
                  path={path}
                  report={'missing' in result ? null : result}
                />
              )}
            </Remote>
          </section>
          <div className="stack">
            <div ref={journal} tabIndex={-1}>
              <Journal id={student_id} />
            </div>
            <Bookmarks student_id={student_id} />
          </div>
        </div>
      )}
    </div>
  );
}
