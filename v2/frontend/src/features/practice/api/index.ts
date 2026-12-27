import { api, collect, multipart, read, withKey, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import type { Command, Snapshot } from '../model/editor';

export type Assignment = Read<'/api/v2/assignments/{assignment_id}'>;
export type Answer = NonNullable<Assignment['draft']>;
export type Attempt = Assignment['attempts'][number];
export type Question = Pick<Assignment, 'kind' | 'prompt' | 'options'>;
export const editable = (status: string) => ['draft', 'incorrect', 'returned'].includes(status);
export function currentStep(work: Assignment) {
  return work.status === 'correct' || work.status === 'accepted' ? work.adaptation?.current : undefined;
}
export function useWork(student_id: number) {
  const student = useAccount().role === 'student';
  return useRead(
    ['works', student_id],
    (signal) =>
      collect((cursor) =>
        read(
          api.GET('/api/v2/students/{student_id}/assignments', {
            signal,
            params: { path: { student_id }, query: cursor ? { cursor } : {} },
          }),
        ),
      ),
    student ? 30_000 : undefined,
  );
}
export const assignment = (assignment_id: number, signal?: AbortSignal) =>
  read(
    api.GET('/api/v2/assignments/{assignment_id}', {
      params: { path: { assignment_id } },
      signal: signal ?? null,
    }),
  );

export function empty(question: Question): Answer | null {
  switch (question.kind) {
    case 'open':
    case 'gap':
    case 'fix':
      return { type: 'text', value: '' };
    case 'order':
      return { type: 'order', value: question.options.map((option) => option.id) };
    case 'multi':
      return { type: 'multi', value: [] };
    case 'listening':
      return { type: 'listening', value: [] };
    case 'match':
      return { type: 'match', value: [] };
    case 'voice':
      return { type: 'voice', value: 'audio' };
    case 'choice':
      return { type: 'choice', value: 0 };
    default:
      return null;
  }
}
export function snapshot(work: Assignment, step = 0): Snapshot<Answer | null> {
  const branch = work.adaptation;
  const current = branch?.current;
  const question = step && current ? current : work;
  const previous = !step && work.status !== 'draft' ? work.attempts[0]?.answer : undefined;
  const initial: Answer | null =
    question.draft_cleared && question.kind === 'order' ? { type: 'order', value: [] } : empty(question);
  return {
    version: step ? (branch?.version ?? 0) : work.version,
    editable: !work.retired && (step ? currentStep(work)?.step === step : editable(work.status)),
    value: question.draft_cleared ? initial : (question.draft ?? previous ?? initial),
    receipts: work.attempts.flatMap((attempt) =>
      'receipt' in attempt && attempt.receipt ? [attempt.receipt] : [],
    ),
  };
}
export async function send(assignment_id: number, step: number, command: Command<Answer | null>) {
  const { key, version: expected_version, value: answer, files } = command;
  const headers = withKey(key);
  const params = { path: { assignment_id } };
  const stepParams = { path: { assignment_id, step } };
  if (command.kind === 'draft') {
    const body = {
      expected_version,
      answer: answer?.type === 'text' && answer.value === '' ? null : answer,
    };
    const result = step
      ? await read(
          api.PUT('/api/v2/assignments/{assignment_id}/steps/{step}/draft', {
            params: stepParams,
            headers,
            body,
          }),
        )
      : await read(api.PUT('/api/v2/assignments/{assignment_id}/draft', { params, headers, body }));
    return { version: result.version, editable: true };
  }
  if (!answer) throw Error('Unsupported answer');
  const body = { expected_version, answer };
  const attach = files.length
    ? { bodySerializer: answer.type === 'voice' ? multipart([], files[0]) : multipart(files) }
    : {};
  const result = step
    ? await read(
        api.POST('/api/v2/assignments/{assignment_id}/steps/{step}/attempts', {
          params: stepParams,
          headers,
          body,
        }),
      )
    : await read(
        api.POST('/api/v2/assignments/{assignment_id}/attempts', { params, headers, body, ...attach }),
      );
  return {
    version: result.version,
    editable: step ? !result.result.correct : editable(result.status),
    correct: result.result.correct,
  };
}
