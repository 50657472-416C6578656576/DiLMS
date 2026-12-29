import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Form, Note } from '.';

afterEach(cleanup);
it('keeps the typed note and requires explicit comparison before using a newer profile version', async () => {
  const client = new QueryClient();
  const run = vi.fn(async (data: FormData) => !!data);
  const form = (value: string, version: number) => (
    <QueryClientProvider client={client}>
      <Form run={run} version={version} compare={<p>{value}</p>}>
        <Note name="revision" defaultValue={value} />
      </Form>
    </QueryClientProvider>
  );
  const view = render(form('initial', 1));
  const input = screen.getByLabelText('Повторить');
  fireEvent.change(input, { target: { value: 'my value' } });
  view.rerender(form('other device', 2));
  expect(screen.getByText('other device', { selector: 'p' })).toBeTruthy();
  fireEvent.click(screen.getByText('Сохранить'));
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Оставить мой вариант'));
  fireEvent.click(screen.getByText('Сохранить'));
  await waitFor(() => expect(run).toHaveBeenCalledOnce());
  expect(run.mock.calls[0]?.[0].get('revision')).toBe('my value');
});

it('offers a manual commit only after an edit and removes it once confirmed', async () => {
  const run = vi.fn(async () => {});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Form showOnEdit run={run}>
        <Note name="summary" />
      </Form>
    </QueryClientProvider>,
  );
  const field = screen.getByRole('textbox');
  const save = () => screen.queryByRole('button', { name: 'Сохранить' });
  expect(save()).toBeNull();
  fireEvent.submit(field.closest('form')!);
  expect(run).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: 'Shared notes' } });
  fireEvent.blur(field);
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(save()!);
  await screen.findByText('Сохранено');
  expect(save()).toBeNull();
  expect(run).toHaveBeenCalledOnce();
});

it('shows success only when a dialog can actually be closed after a save', async () => {
  const client = new QueryClient();
  let release!: () => void;
  const refresh = vi.spyOn(client, 'invalidateQueries').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  render(
    <QueryClientProvider client={client}>
      <Form run={async () => {}} success="Цель сохранена">
        <Note name="goal" />
      </Form>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Сохранить'));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(screen.queryByText('Цель сохранена')).toBeNull();
  release();
  const status = await screen.findByText('Цель сохранена');
  expect(status.closest('form')?.hasAttribute('data-pending')).toBe(false);
});
