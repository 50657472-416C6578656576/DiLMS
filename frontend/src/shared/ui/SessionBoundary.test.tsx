import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RequestError } from '../api/client';
import { Dialog } from './Dialog';
import { SessionBoundary, useSessionPortal } from './SessionBoundary';

afterEach(cleanup);

function Room({ leave, late }: { leave: () => void; late: boolean }) {
  const portal = useSessionPortal();
  useEffect(() => leave, [leave]);
  return (
    <Dialog title="Инструменты" onClose={leave}>
      {createPortal(
        <>
          <Dialog title="План урока" onClose={leave}>
            <textarea aria-label="Черновик" data-autofocus />
          </Dialog>
          <button type="button">Управление звонком</button>
          {late && (
            <Dialog title="Результат операции" onClose={leave}>
              Готово
            </Dialog>
          )}
        </>,
        portal,
      )}
    </Dialog>
  );
}

const unavailable = new RequestError(503, 'unavailable', 'Сервис временно недоступен.');

it('hides nested portals during verification and restores the draft and focus without leaving the call', () => {
  const leave = vi.fn();
  const retry = vi.fn();
  const room = (blocked: boolean, error?: RequestError) => (
    <SessionBoundary blocked={blocked} error={error} retry={retry}>
      <Room leave={leave} late={false} />
    </SessionBoundary>
  );
  const { rerender } = render(room(false));
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Черновик' });
  field.focus();
  fireEvent.change(field, { target: { value: 'Questions' } });
  const call = screen.getByRole('button', { name: 'Управление звонком' });
  rerender(room(true));
  const check = screen.getByRole('dialog', { name: 'Проверка сеанса' });
  expect(document.activeElement).toBe(within(check).getByRole('heading'));
  const surface = field.closest('[aria-hidden="true"][inert]');
  expect(surface).not.toBeNull();
  expect(call.closest('[aria-hidden="true"][inert]')).toBe(surface);
  expect(screen.getAllByRole('dialog')).toEqual([check]);
  expect(fireEvent(check, new Event('cancel', { cancelable: true }))).toBe(false);
  expect(fireEvent.keyDown(check, { key: 'Escape' })).toBe(false);
  rerender(room(true, unavailable));
  const button = within(check).getByRole('button', { name: 'Повторить запрос' });
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(retry).toHaveBeenCalledOnce();
  rerender(room(false));
  expect(screen.getByRole('textbox')).toBe(field);
  expect(field.value).toBe('Questions');
  expect(document.activeElement).toBe(field);
  expect(screen.getByRole('button', { name: 'Управление звонком' })).toBe(call);
  expect(leave).not.toHaveBeenCalled();
});

it('keeps a long lesson in the layout and restores focus without scrolling on retry', () => {
  const view = (blocked: boolean, error?: RequestError) => (
    <SessionBoundary blocked={blocked} error={error} retry={vi.fn()}>
      <main style={{ minHeight: '300vh' }}>
        <button type="button">Предпросмотр</button>
      </main>
    </SessionBoundary>
  );
  const { rerender } = render(view(false));
  const preview = screen.getByRole('button', { name: 'Предпросмотр' });
  preview.focus();
  const focus = vi.spyOn(preview, 'focus');
  for (const error of [undefined, unavailable]) {
    rerender(view(true, error));
    expect(preview.isConnected).toBe(true);
    expect(preview.closest('[hidden]')).toBeNull();
    expect(preview.closest('[inert][aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole('main')).toBeNull();
    expect(
      screen.getByRole('dialog', { name: 'Проверка сеанса' }).contains(document.activeElement),
    ).toBe(true);
  }
  rerender(view(false));
  expect(preview.closest('[inert], [aria-hidden="true"]')).toBeNull();
  expect(screen.getByRole('button', { name: 'Предпросмотр' })).toBe(preview);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(document.activeElement).toBe(preview);
});

it('restores a displaced viewport after verification only on the same page', () => {
  const view = (blocked: boolean, error?: RequestError) => (
    <SessionBoundary blocked={blocked} error={error} retry={vi.fn()}>
      <main>Урок</main>
    </SessionBoundary>
  );
  const initial = location.href;
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    vi.stubGlobal('scrollY', 1700);
    const { rerender } = render(view(false));
    rerender(view(true));
    vi.stubGlobal('scrollY', 1646);
    rerender(view(true, unavailable));
    expect(scroll).not.toHaveBeenCalled();
    rerender(view(false));
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 1700, behavior: 'instant' });
    rerender(view(true));
    history.replaceState(null, '', '#calendar');
    vi.stubGlobal('scrollY', 0);
    rerender(view(false));
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    history.replaceState(null, '', initial);
    scroll.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('keeps retry in front if a pending operation opens a dialog during a failed check', async () => {
  const leave = vi.fn();
  const room = (late: boolean) => (
    <SessionBoundary blocked error={unavailable} retry={vi.fn()}>
      <Room leave={leave} late={late} />
    </SessionBoundary>
  );
  const { rerender } = render(room(false));
  const retry = screen.getByRole('button', { name: 'Повторить запрос' });
  rerender(room(true));
  expect(screen.getByText('Готово').closest('dialog[open]')).not.toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(retry));
  expect(leave).not.toHaveBeenCalled();
});
