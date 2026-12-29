import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as transport from '../../../shared/api/client';
import { api, RequestError } from '../../../shared/api/client';
import * as wave from '../../../shared/lib/wave';
import type { Teacher, Block } from '../api';
import { ContentTable } from './ContentTable';
import { Builder, Controls } from './Builder';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const block: Block = {
  id: 11,
  revision_id: 12,
  version: 13,
  kind: 'text',
  prompt: 'Text',
  url: '',
  visible: true,
  minutes: 1,
  options: [],
  assets: [],
  warmup: false,
  skill: '',
  hint: '',
  answer_key: [],
  assignment: null,
};
const room: Teacher = {
  role: 'teacher',
  lesson: {
    id: 5,
    student_id: 6,
    title: 'First',
    material_id: 7,
    version: 8,
    material_version: 9,
    call_url: '',
    start: '2027-01-01T10:00:00Z',
    duration: 60,
    status: 'planned',
    published: true,
  },
  blocks: [block],
  summary: '',
  private_note: '',
  continuation: '',
  revision: '',
  outline: [],
  profile_progress: {
    continuation: { value: '', version: null },
    revision: { value: '', version: null },
  },
  classroom: { open: false, epoch: 0, relay: false, until: null },
};

it('sends the original lesson and material when deleting from a stale editor', async () => {
  const erase = vi
    .spyOn(api, 'DELETE')
    .mockRejectedValue(new RequestError(409, 'lesson.changed', 'Тема изменилась'));
  const client = new QueryClient();
  const reload = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <Controls room={room} block={block} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Удалить'));
  fireEvent.click(screen.getByText('Подтвердить'));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(erase).toHaveBeenCalledExactlyOnceWith('/api/v2/blocks/{block_id}', {
    params: {
      path: { block_id: 11 },
      query: { lesson_id: 5, material_id: 7, lesson_version: 8, expected_version: 13 },
    },
  });
  expect(screen.getByRole('alert').textContent).toContain('Тема изменилась');
});

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it.each([
  { published: true, label: 'Открыть ученику сразу' },
  { published: false, label: 'Открыть ученику после публикации' },
])(
  'describes visibility for published=$published and keeps the selected answer after deletion',
  async ({ published, label }) => {
    const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Builder room={{ ...room, lesson: { ...room.lesson, published } }} />
      </QueryClientProvider>,
    );
    const visibility = screen.getByRole<HTMLInputElement>('checkbox', { name: label });
    expect(visibility.checked).toBe(false);
    fireEvent.click(visibility);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'choice' } });
    change('Текст блока', 'Choose the verb');
    change('Варианты по одному на строку', '  opens \n\nopen\nopened');
    expect(screen.queryByLabelText('Номера правильных вариантов через пробел')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'open' }));
    change('Варианты по одному на строку', 'open\nopened');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'open' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить блок' }));
    await screen.findByText('Сохранено');
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/v2/materials/{material_id}/blocks',
      expect.objectContaining({
        body: expect.objectContaining({
          kind: 'choice',
          visible: true,
          options: [
            { id: 1, text: 'open', side: null },
            { id: 2, text: 'opened', side: null },
          ],
          answer_key: [1],
        }),
      }),
    );
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Варианты по одному на строку').value).toBe('');
  },
);

it('edits a multi key from arbitrary option IDs, retaining only unchanged selections', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  const exercise: Block = {
    ...block,
    kind: 'multi',
    options: [
      { id: 25, text: 'one' },
      { id: 37, text: 'two' },
      { id: 48, text: 'three' },
      { id: 64, text: 'four' },
    ],
    answer_key: [37, 64],
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Builder room={room} block={exercise} />
    </QueryClientProvider>,
  );
  const check = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
  expect(check('two').checked).toBe(true);
  expect(check('four').checked).toBe(true);
  change('Варианты по одному на строку', 'four\nthree\none');
  expect(check('four').checked).toBe(true);
  expect(check('three').checked).toBe(false);
  fireEvent.click(check('one'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить новую редакцию' }));
  await screen.findByText('Сохранено');
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/blocks/{block_id}/revisions',
    expect.objectContaining({
      body: expect.objectContaining({
        kind: 'multi',
        answer_key: [1, 3],
        expected_version: 13,
        previous_visible: true,
      }),
    }),
  );
});

it('preserves the pasted list across choice modes and requires a valid key', () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Builder room={room} />
    </QueryClientProvider>,
  );
  const submit = screen.getByRole('button', { name: 'Добавить блок' });
  const format = screen.getByRole('combobox');
  fireEvent.change(format, { target: { value: 'multi' } });
  change('Текст блока', 'Test');
  change('Варианты по одному на строку', 'one');
  fireEvent.click(submit);
  change('Варианты по одному на строку', 'one\ntwo\nthree');
  fireEvent.click(submit);
  fireEvent.click(screen.getByLabelText('one'));
  fireEvent.click(screen.getByLabelText('two'));
  fireEvent.change(format, { target: { value: 'choice' } });
  expect(screen.getAllByRole('radio')).toHaveLength(3);
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();
  fireEvent.click(submit);
  fireEvent.click(screen.getByLabelText('two'));
  change('Варианты по одному на строку', 'one\nthree');
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();
  fireEvent.click(submit);
  expect(post).not.toHaveBeenCalled();
});

it.each(['order', 'match'])('keeps numeric ordering for %s', async (kind) => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Builder room={room} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole('combobox'), { target: { value: kind } });
  change('Текст блока', 'Test');
  if (kind === 'match') {
    change('Левая колонка по одному на строку', 'one\ntwo');
    change('Правая колонка по одному на строку', 'два\nодин');
    change('Номера пар справа в порядке левой колонки', '2 1');
  } else {
    change('Варианты по одному на строку', 'opened\nit');
    change('Номера правильных вариантов через пробел', '2 1');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Добавить блок' }));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { kind, answer_key: kind === 'match' ? [4, 3] : [2, 1] },
  });
});

function editor(item?: Block, current = room, client = new QueryClient()) {
  return (
    <QueryClientProvider client={client}>
      <Builder room={current} {...(item ? { block: item } : {})} />
    </QueryClientProvider>
  );
}

it('fills the choice shortcut once without picking an answer for the teacher', () => {
  render(editor());
  change('Формат', 'choice');
  fireEvent.click(screen.getByText('True / False / Not Given'));
  expect(screen.getAllByRole('radio')).toHaveLength(3);
  expect(screen.getByLabelText<HTMLInputElement>('Not Given').checked).toBe(false);
  expect(screen.queryByText('True / False / Not Given')).toBeNull();
});

it('preserves the caption and literal separators when revising a transferred table', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  const options = [
    { id: 1, text: '["English","Русский"]' },
    { id: 2, text: '["a|b","а или б"]' },
  ];
  render(
    <>
      <ContentTable prompt="Words" options={options} />
      {editor({ ...block, kind: 'table', prompt: 'Words', options })}
    </>,
  );
  expect(screen.getByRole('table', { name: 'Words' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'English' }).getAttribute('scope')).toBe('col');
  expect(screen.getByRole('region', { name: 'Таблица' }).tabIndex).toBe(0);
  expect(screen.getByLabelText<HTMLTextAreaElement>('Строка 1, столбец 1').value).toBe('a|b');
  change('Название таблицы', 'New words');
  change('Столбцы', '3');
  change('Заголовок 3', 'More');
  change('Столбцы', '2');
  change('Столбцы', '3');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Заголовок 3').value).toBe('More');
  change('Столбцы', '2');
  fireEvent.click(screen.getByText('Сохранить новую редакцию'));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { prompt: 'New words', options, answer_key: [] },
  });
});

it('retains the plain V2 table layout when revising its original rows', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(editor({ ...block, kind: 'table', prompt: 'first|second\na|b' }));
  change('Строки таблицы · разделяйте ячейки знаком |', 'first|second\na|c');
  fireEvent.click(screen.getByText('Сохранить новую редакцию'));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { options: [], prompt: 'first|second\na|c' } });
});

it('keeps unsaved changes in the editor until the teacher explicitly discards them', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Controls room={room} block={block} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Изменить'));
  expect(screen.queryByRole('button', { name: 'Сохранить новую редакцию' })).toBeNull();
  change('Текст блока', 'Changed');
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  fireEvent.click(screen.getByText('Продолжить редактирование'));
  expect(screen.getByLabelText<HTMLTextAreaElement>('Текст блока').value).toBe('Changed');
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  fireEvent.click(screen.getByText('Закрыть без сохранения'));
  expect(screen.queryByLabelText('Текст блока')).toBeNull();
});

it('reloads the server format with its fields after a conflicting draft', () => {
  const client = new QueryClient();
  const view = render(editor(block, room, client));
  change('Формат', 'multi');
  change('Варианты по одному на строку', 'one\ntwo');
  view.rerender(editor({ ...block, kind: 'gap', answer_key: ['kept'], version: 14 }, room, client));
  expect(screen.getByLabelText<HTMLSelectElement>('Формат').value).toBe('multi');
  fireEvent.click(screen.getByText('Загрузить с сервера'));
  expect(screen.getByLabelText<HTMLSelectElement>('Формат').value).toBe('gap');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Ответы по одному на строку').value).toBe('kept');
});

it('explains a replacement of assigned homework and restricts adaptive formats', () => {
  const assignment: NonNullable<Block['assignment']> = {
    id: 17,
    lesson_id: 5,
    material_id: 7,
    block_id: 11,
    block_revision_id: 12,
    version: 2,
    mode: 'homework',
    kind: 'gap',
    prompt: 'Text',
    options: [],
    status: 'draft',
    due: null,
    priority: false,
    hint: null,
    draft: null,
    draft_cleared: false,
    attempts: [],
    assets: [],
    adaptation: null,
    retired: false,
    skill: '',
  };
  render(
    editor({
      ...block,
      kind: 'gap',
      assignment,
      adaptation: { hint: '', explanation: 'Demo', steps: [] },
    }),
  );
  expect(screen.getByText(/Ученик начнёт задание заново/).textContent).toContain('Срок и приоритет');
  expect(screen.getAllByRole('option').map((item) => item.textContent)).toEqual([
    'Пропуск',
    'Один вариант',
  ]);
});

it.each(['order', 'match'])(
  'shuffles %s once and replays the same request after refresh',
  async (kind) => {
    const post = vi
      .spyOn(api, 'POST')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ data: {}, response: new Response() });
    const client = new QueryClient();
    const view = render(editor(undefined, room, client));
    change('Формат', kind);
    change('Текст блока', 'Complete');
    if (kind === 'match') {
      change('Левая колонка по одному на строку', 'one\ntwo');
      change('Правая колонка по одному на строку', 'один\nдва');
    } else change('Варианты по одному на строку', 'it\nopened');
    fireEvent.click(screen.getByText('Добавить блок'));
    await screen.findByText('Повторить отправку');
    view.rerender(
      editor(undefined, { ...room, lesson: { ...room.lesson, material_version: 10 } }, client),
    );
    fireEvent.click(screen.getByText('Повторить отправку'));
    await screen.findByText('Сохранено');
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body:
        kind === 'match'
          ? {
              answer_key: [4, 3],
              options: [{ text: 'one' }, { text: 'two' }, { text: 'два' }, { text: 'один' }],
            }
          : { answer_key: [2, 1], options: [{ text: 'opened' }, { text: 'it' }] },
    });
  },
);

it('catches an invalid manual key before submitting and keeps the inputs editable', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(editor());
  change('Формат', 'order');
  change('Текст блока', 'Complete');
  change('Варианты по одному на строку', 'opened\nit');
  change('Номера правильных вариантов через пробел', '2 2');
  fireEvent.click(screen.getByText('Добавить блок'));
  await screen.findByText(/Укажите каждый номер/);
  expect(post).not.toHaveBeenCalled();
  change('Номера правильных вариантов через пробел', '2 1');
  fireEvent.click(screen.getByText('Добавить блок'));
  await screen.findByText('Сохранено');
  expect(post).toHaveBeenCalledOnce();
});

function attachAudio(file: File) {
  // jsdom's FormData does not read File objects assigned by fireEvent.change.
  const getAll = FormData.prototype.getAll;
  vi.spyOn(FormData.prototype, 'getAll').mockImplementation(function (this: FormData, key: string) {
    return key === 'attachments' ? [file] : getAll.call(this, key);
  });
  render(editor());
  change('Формат', 'listening');
  change('Текст блока', 'Listen');
  change('Вопросы по одному на строку', 'Where?');
  change('Ответы по порядку вопросов', 'Here | right here');
  const input = screen.getByLabelText<HTMLInputElement>('Аудиозапись');
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.submit(input.form!);
}

it.each([true, false])(
  'prepares audio or sends an existing WAV without WebAudio (available=%s)',
  async (webAudio) => {
    const post = vi
      .spyOn(api, 'POST')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ data: {}, response: new Response() });
    const encode = vi.spyOn(transport, 'multipart');
    const wav = wave.wav(new Float32Array(1600));
    const convert = vi.spyOn(wave, 'toVoice').mockResolvedValue(wav);
    vi.stubGlobal('OfflineAudioContext', webAudio ? class {} : undefined);
    const input = webAudio ? new File(['mp3'], 'lesson.mp3', { type: 'audio/mpeg' }) : wav;
    attachAudio(input);
    await screen.findByText('Повторить отправку');
    fireEvent.submit(screen.getByLabelText<HTMLInputElement>('Аудиозапись').form!);
    await screen.findByText('Сохранено');
    expect(post).toHaveBeenCalledTimes(2);
    if (webAudio) expect(convert).toHaveBeenCalledExactlyOnceWith(input, 10, false);
    else expect(convert).not.toHaveBeenCalled();
    expect(encode).toHaveBeenLastCalledWith([], wav);
    expect(post.mock.calls[1]?.[1]).toMatchObject({ bodySerializer: encode.mock.results[1]?.value });
  },
);

it('keeps audio questions when decoding fails and avoids a server request', async () => {
  const post = vi.spyOn(api, 'POST');
  vi.stubGlobal('OfflineAudioContext', class {});
  vi.spyOn(wave, 'toVoice').mockRejectedValue(new Error('voice.length'));
  attachAudio(new File(['mp3'], 'lesson.mp3', { type: 'audio/mpeg' }));
  expect((await screen.findByRole('alert')).textContent).toContain('до 10 минут');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Вопросы по одному на строку').value).toBe('Where?');
  expect(post).not.toHaveBeenCalled();
});

it('keeps quick paste available for new tables and omits the inactive grid', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(editor());
  change('Формат', 'table');
  change('Заголовок 1', 'Saved in grid');
  fireEvent.click(screen.getByLabelText('Вставить строки через |'));
  change('Строки таблицы · разделяйте ячейки знаком |', 'one|two\nодин|два');
  change('Минут на блок', '5');
  fireEvent.click(screen.getByText('Добавить блок'));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { options: [], prompt: 'one|two\nодин|два', minutes: 5 },
  });
});

it('creates separate headings and rows with literal separators in a new grid', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(editor());
  change('Формат', 'table');
  change('Название таблицы', 'Words');
  change('Заголовок 1', 'English');
  change('Заголовок 2', 'Russian');
  change('Строка 1, столбец 1', 'one | a');
  change('Строка 1, столбец 2', 'один');
  fireEvent.click(screen.getByText('Добавить блок'));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: {
      prompt: 'Words',
      options: [{ text: '["English","Russian"]' }, { text: '["one | a","один"]' }],
    },
  });
});

it.each(['order', 'match'] as const)(
  'reshuffles a saved %s on revision without changing the solved answer',
  async (kind) => {
    const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
    const match = kind === 'match';
    const original = match ? ['два', 'один', 'три'] : ['am', 'I', 'here'];
    const expected = match ? ['один', 'два', 'три'] : ['I', 'am', 'here'];
    const left = ['one', 'two', 'three'];
    const options: Block['options'] = [
      ...(match ? left.map((text, i) => ({ id: i + 1, text, side: 'left' as const })) : []),
      ...original.map((text, i) => ({ id: 20 + i, text, side: match ? ('right' as const) : null })),
    ];
    render(editor({ ...block, kind, options, answer_key: [21, 20, 22] }));
    const label = match
      ? 'Номера пар справа в порядке левой колонки'
      : 'Номера правильных вариантов через пробел';
    expect(screen.getByLabelText<HTMLTextAreaElement>(label).value).toBe('2 1 3');
    change(label, '');
    // The first shuffle would reproduce the original display or reveal the solution.
    vi.spyOn(Math, 'random')
      .mockReturnValueOnce(0.99)
      .mockReturnValueOnce(match ? 0 : 0.99);
    fireEvent.click(screen.getByText('Сохранить новую редакцию'));
    await screen.findByText('Сохранено');
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/v2/blocks/{block_id}/revisions',
      expect.objectContaining({ params: { path: { block_id: block.id } } }),
    );
    const request: { body: Pick<Block, 'options' | 'answer_key'> } = post.mock.calls[0]![1]!;
    const sent = request.body.options;
    if (match) expect(sent.filter((o) => o.side === 'left').map((o) => o.text)).toEqual(left);
    const displayed = sent.filter((o) => o.side !== 'left').map((o) => o.text);
    const solution = request.body.answer_key.map((id) => sent.find((o) => o.id === id)?.text);
    expect(solution).toEqual(expected);
    expect(displayed).not.toEqual(original);
    expect(displayed).not.toEqual(expected);
  },
);

it('requires a new key when a revision adds rows and accepts the corrected order', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    editor({
      ...block,
      kind: 'order',
      options: [
        { id: 15, text: 'am' },
        { id: 28, text: 'I' },
      ],
      answer_key: [28, 15],
    }),
  );
  const label = 'Номера правильных вариантов через пробел';
  change('Варианты по одному на строку', 'am\nI\nhere');
  change(label, '');
  fireEvent.click(screen.getByText('Сохранить новую редакцию'));
  await screen.findByText(/Укажите каждый номер от 1 до 3/);
  expect(post).not.toHaveBeenCalled();
  change(label, '2 1 3');
  fireEvent.click(screen.getByText('Сохранить новую редакцию'));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { options: [{ text: 'am' }, { text: 'I' }, { text: 'here' }], answer_key: [2, 1, 3] },
  });
});
