import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Form } from '../../../shared/ui';
import { DraftSelection, confirmDraft } from './DraftSelection';

afterEach(cleanup);
it('names the immediate recipient, deadline and omitted blocks before applying a proposal', async () => {
  const run = vi.fn(async () => {});
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const user = userEvent.setup();
  const blocks = ['First', 'Second'].map((prompt) => ({ kind: 'open' as const, hint: '', prompt }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Form confirm={(data) => confirmDraft(data, 'Friday', 2)} label="Применить выбранное" run={run}>
        <DraftSelection item={{ blocks, mode: 'lesson', due: '2037-01-21' }} published />
      </Form>
    </QueryClientProvider>,
  );
  const apply = screen.getByRole('button', { name: 'Применить выбранное' });
  await user.click(apply);
  expect(confirm).not.toHaveBeenCalled();
  await user.click(screen.getByLabelText(/Second/));
  await user.selectOptions(screen.getByLabelText('Назначение'), 'homework');
  await user.click(apply);
  expect(confirm).toHaveBeenLastCalledWith(
    expect.stringMatching(/сразу увидит.*21\.01\.2037.*\n.*Friday.*1 из 2.*исчезнет/),
  );
  expect(run).not.toHaveBeenCalled();
  await user.selectOptions(screen.getByLabelText('Назначение'), 'lesson');
  await user.click(apply);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('скрытые блоки'));
  expect(screen.queryByLabelText('Срок домашней работы')).toBeNull();
});
