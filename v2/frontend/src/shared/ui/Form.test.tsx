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
