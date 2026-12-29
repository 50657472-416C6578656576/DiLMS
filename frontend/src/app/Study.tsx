import { tr } from '../shared/i18n';
import { useAccount, useRead } from '../shared/api/queries';
import { Remote, Empty } from '../shared/ui';
import { listStudents } from '../features/identity';
import { Progress, Bookmark, Bookmarks } from '../features/progress';
import { Ledger } from '../features/billing';
import { AttemptGrade } from '../features/practice';
import { Words } from '../features/vocabulary';
import { usePanelStudent } from './shell/PupilNavigation';

type Props = {
  section: 'words' | 'progress' | 'billing' | 'bookmarks';
  id: number;
  month: string;
  wordId?: number | undefined;
};

function Content({
  section,
  id,
  month,
  wordId,
  pupil,
  pupilTimezone,
}: Props & { pupil?: string; pupilTimezone?: string }) {
  if (section === 'bookmarks')
    return (
      <>
        <a className="link" href={'#student/' + id}>
          ← {pupil}
        </a>
        <Bookmarks key={id} student_id={id} />
      </>
    );
  if (section === 'billing')
    return pupil !== undefined ? (
      <Ledger key={id} student_id={id} studentName={pupil} />
    ) : (
      <Empty>{tr('Оплата доступна преподавателю.')}</Empty>
    );
  if (section === 'progress')
    return (
      <Progress
        key={id + '-' + month}
        initialMonth={month}
        student_id={id}
        pupilTimezone={pupilTimezone}
        renderGrade={
          pupil === undefined
            ? undefined
            : (item, onDirtyChange) => (
                <AttemptGrade
                  readOnly={!item.can_grade}
                  key={item.id}
                  attempt={{ id: item.id, grade: item.grade ?? null }}
                  onDirty={(_, dirty) => onDirtyChange(dirty)}
                />
              )
        }
      />
    );
  return (
    <Words
      key={id}
      student_id={id}
      wordId={wordId}
      bookmark={(entry_id) =>
        pupil !== undefined ? null : <Bookmark student_id={id} source={{ entry_id }} />
      }
    />
  );
}

function TeacherStudy(props: Props) {
  const panelStudent = usePanelStudent();
  const students = useRead(['students', false], (signal) => listStudents(signal));
  const { section, id, wordId } = props;
  return (
    <Remote query={students}>
      {(items) => {
        const selected = id || panelStudent;
        const pupil = items.find((person) => person.id === selected && !person.archived);
        if (wordId !== undefined && (!id || !pupil))
          return <Empty>{tr('Слово из закладки недоступно в этом словаре.')}</Empty>;
        if (!pupil) {
          if (!items.some((person) => !person.archived))
            return <Empty>{tr('Добавьте ученика, чтобы открыть раздел.')}</Empty>;
          if (!selected) return <Empty>{tr('Выберите ученика в панели, чтобы открыть раздел.')}</Empty>;
          return (
            <Empty>
              {
                {
                  bookmarks: tr('Закладки недоступны.'),
                  words: tr('Словарь недоступен.'),
                  progress: tr('Прогресс недоступен.'),
                  billing: tr('Оплата недоступна.'),
                }[section]
              }{' '}
              {tr('Выберите активного ученика.')}
            </Empty>
          );
        }
        return (
          <>
            {(section === 'words' || section === 'progress') && (
              <a className="link" href={'#student/' + pupil.id + (props.month ? '/' + props.month : '')}>
                ← {pupil.name}
              </a>
            )}
            <Content {...props} id={pupil.id} pupil={pupil.name} pupilTimezone={pupil.timezone} />
          </>
        );
      }}
    </Remote>
  );
}

export default function Study(props: Props) {
  const { section, id, wordId } = props;
  const user = useAccount();
  return (
    <main className="stack">
      <h1>
        {
          {
            bookmarks: tr('На потом'),
            words: tr('Словарь'),
            progress: tr('Прогресс'),
            billing: tr('Оплата'),
          }[section]
        }
      </h1>
      {user.role === 'teacher' ? (
        <TeacherStudy {...props} />
      ) : user.role !== 'student' || !user.student_id ? (
        <Empty>{tr('Профиль ученика недоступен.')}</Empty>
      ) : section === 'words' && !!id && id !== user.student_id ? (
        <Empty>
          {wordId !== undefined
            ? tr('Слово из закладки недоступно в этом словаре.')
            : tr('Словарь недоступен.')}
        </Empty>
      ) : (
        <Content {...props} id={user.student_id} />
      )}
    </main>
  );
}
