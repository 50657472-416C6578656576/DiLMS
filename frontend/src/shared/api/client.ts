import { language, tr } from '../i18n';
import createClient from 'openapi-fetch';
import type { paths } from './generated/schema';

export type Read<P extends keyof paths> =
  NonNullable<paths[P]['get']> extends {
    responses: { 200: { content: { 'application/json': infer DTO } } };
  }
    ? DTO
    : never;
export type Body<P extends keyof paths, M extends keyof paths[P] = 'post'> =
  NonNullable<paths[P][M]> extends { requestBody: { content: { 'application/json': infer B } } }
    ? B
    : never;

let csrf = '';
let lifetime = new AbortController();
let suspended = Promise.resolve(true);

export function setCsrf(token: string) {
  csrf = token;
}
export function clearTransport() {
  lifetime.abort();
  lifetime = new AbortController();
  setCsrf('');
}
export function waitForIdentity(check: Promise<void | boolean>) {
  suspended = check.then(
    (result) => result !== false,
    () => false,
  );
}

async function verified(signal: AbortSignal) {
  // If a second verification begins while waiting, only its outcome applies.
  let pending: Promise<boolean>;
  let allowed: boolean;
  do {
    pending = suspended;
    allowed = await pending;
    signal.throwIfAborted();
  } while (pending !== suspended);
  if (!allowed)
    throw new RequestError(
      0,
      'transport.recheck',
      tr('Нет подтверждения сеанса. Проверьте соединение.'),
    );
}

export class RequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfter = 0,
    public fields: string[] = [],
  ) {
    super(message);
  }
  get uncertain() {
    return !this.status || this.status >= 500 || this.status === 429;
  }
  get denied() {
    return [401, 403, 404].includes(this.status);
  }
}

const errors: Record<number, string> = {
  400: tr('Проверьте заполнение полей.'),
  401: tr('Войдите в студию ещё раз.'),
  403: tr('Нет доступа к действию.'),
  404: tr('Запись недоступна.'),
  409: tr('Запись изменена. Сравните варианты.'),
  413: tr('Файл слишком большой.'),
  415: tr('Тип файла не поддерживается.'),
  422: tr('Проверьте введённые данные.'),
  429: tr('Слишком много запросов. Повторите позже.'),
  503: tr('Сервис временно недоступен.'),
};
export function message(error: unknown) {
  return error instanceof RequestError
    ? error.message
    : tr('Не удалось получить подтверждение. Проверьте соединение.');
}

export function asError(response: Response, body: unknown) {
  const data = body && typeof body === 'object' ? body : {};
  const code = 'code' in data && typeof data.code === 'string' ? data.code : '';
  const details =
    'details' in data && data.details && typeof data.details === 'object' ? data.details : {};
  const fields =
    'fields' in details && Array.isArray(details.fields)
      ? details.fields.filter((key): key is string => typeof key === 'string')
      : [];
  const reason =
    code && 'message' in data && typeof data.message === 'string'
      ? data.message
      : (errors[response.status] ?? tr('Не удалось выполнить запрос.'));
  const delay = response.headers.get('Retry-After');
  const ms =
    delay && !Number.isFinite(Number(delay)) ? Date.parse(delay) - Date.now() : Number(delay) * 1000;
  return new RequestError(response.status, code, reason, Math.max(0, ms || 0), fields);
}

// openapi-fetch models header parameters under params.header, but actually sends
// the request's headers. The transport below attaches command IDs in that location.
type WithCommandTransport<Operation> = Operation extends {
  parameters: infer Params extends { header: { 'Idempotency-Key': string } };
}
  ? Omit<Operation, 'parameters'> & { parameters: Omit<Params, 'header'> }
  : Operation;
type StudioPaths = {
  [Path in keyof paths]: {
    [Verb in keyof paths[Path]]: WithCommandTransport<paths[Path][Verb]>;
  };
};

export const api = createClient<StudioPaths>({
  baseUrl: location.origin,
  credentials: 'same-origin',
  cache: 'no-store',
  redirect: 'error',
  fetch: async (request) => {
    const current = lifetime;
    const path = new URL(request.url).pathname;
    if (!['/api/v2/session', '/api/v2/me', '/api/v2/health'].includes(path) || request.method !== 'GET')
      await verified(current.signal);
    current.signal.throwIfAborted();
    // Another tab can change the shared cookie while this one still has unsaved edits.
    request.headers.set('X-DiLMS-Language', language);
    if (!['GET', 'HEAD'].includes(request.method)) {
      request.headers.set('X-CSRFToken', csrf);
      if (
        !request.headers.has('Idempotency-Key') &&
        (request.method === 'POST' || request.method === 'PUT') &&
        !path.includes('/setup/') &&
        !path.includes('/invitations') &&
        !['/api/v2/session', '/api/v2/connections', '/api/v2/me/password'].includes(path) &&
        !path.endsWith('/calls/join')
      )
        request.headers.set('Idempotency-Key', crypto.randomUUID());
    }
    const signal = AbortSignal.any([current.signal, request.signal, AbortSignal.timeout(45_000)]);
    const response = await fetch(request, { signal });
    signal.throwIfAborted();
    if (path === '/api/v2/health' && response.status === 503) return response;
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      signal.throwIfAborted();
      if (response.status === 401 && path !== '/api/v2/session')
        window.dispatchEvent(new Event('session-ended'));
      throw asError(response, body);
    }
    return response;
  },
});

export async function read<T extends { data?: unknown; response: Response }>(
  request: Promise<T>,
): Promise<NonNullable<T['data']>> {
  const current = lifetime;
  const result = await request;
  current.signal.throwIfAborted();
  const data: T['data'] = result.data;
  if (data == null)
    throw new RequestError(0, 'transport.empty', tr('Не удалось прочитать ответ сервера.'));
  return data;
}

export function withKey(key: string) {
  return { 'Idempotency-Key': key };
}

export function multipart(files: File[], audio?: File) {
  return (payload: unknown) => {
    const data = new FormData();
    data.append('payload', JSON.stringify(payload));
    files.forEach((file) => data.append('attachments', file));
    if (audio) data.append('audio', audio);
    return data;
  };
}

export async function collectPage<P extends { items: unknown[]; next_cursor?: string | null }>(
  page: (cursor?: string) => Promise<P>,
): Promise<P> {
  const first = await page();
  const items = [...first.items];
  let cursor = first.next_cursor;
  while (cursor) {
    const following = await page(cursor);
    items.push(...following.items);
    cursor = following.next_cursor;
  }
  return { ...first, items, next_cursor: null };
}

export async function collect<T>(
  page: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string | null }>,
) {
  return (await collectPage(page)).items;
}
