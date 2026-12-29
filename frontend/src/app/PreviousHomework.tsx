import { tr } from '../shared/i18n';
import { useEffect } from 'react';
import { api, read, RequestError } from '../shared/api/client';
import { useRead } from '../shared/api/queries';
import { Empty, Problem, Waiting } from '../shared/ui';

const list = '#works/homework';

export default function PreviousHomework({ revisionId }: { revisionId: number }) {
  const query = useRead(['previous-homework', revisionId], (signal) =>
    read(
      api.GET('/api/v2/previous-homework/{revision_id}', {
        signal,
        params: { path: { revision_id: revisionId } },
      }),
    ),
  );
  const target = query.isSuccess && !query.isFetching ? query.data : undefined;
  useEffect(() => {
    if (!target || location.hash !== '#homework/' + revisionId) return;
    const hash = '#work/' + target.lesson_id + '/' + target.block_id;
    history.replaceState({ ...history.state, workOrigin: list }, '', location.pathname + hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }, [revisionId, target]);

  return (
    <main className="stack">
      <h1>{tr('Домашняя работа')}</h1>
      {query.isError ? (
        query.error instanceof RequestError && query.error.denied ? (
          <Empty>{tr('Работа по этой ссылке недоступна.')}</Empty>
        ) : (
          <Problem error={query.error} retry={() => void query.refetch()} />
        )
      ) : (
        <Waiting />
      )}
      <a href={list}>{tr('К списку домашних работ')}</a>
    </main>
  );
}
