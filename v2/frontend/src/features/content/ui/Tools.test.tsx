import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { clearTimers } from '../../../shared/lib/timers';
import type { Teacher } from '../api';
import { Tools } from './Tools';

const user: Profile = {
  id: 1,
  student_id: null,
  role: 'teacher',
  name: 'Teacher',
  version: 1,
  timezone: 'UTC',
  studio: {
    name: 'Sample',
    slogan: '',
    teacher: 'Teacher',
    timezone: 'UTC',
    duration: 60,
    version: 1,
    voice_minutes: 2,
    messenger_url: '',
    mascot: true,
  },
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
    published: false,
  },
  blocks: [],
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearTimers();
});

function mount(narrow: boolean) {
  const media = Object.assign(new EventTarget(), { matches: narrow });
  vi.stubGlobal('matchMedia', () => media);
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Tools room={room} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  // jsdom has no dialog methods. Simulate the native focus target and close event.
  const dialog = container.querySelector('dialog')!;
  dialog.showModal = () => {
    dialog.open = true;
    dialog.querySelector('button')!.focus();
  };
  dialog.close = () => {
    dialog.open = false;
    fireEvent(dialog, new Event('close'));
  };
  return (matches: boolean) => {
    media.matches = matches;
    media.dispatchEvent(new Event('change'));
  };
}

it('keeps unsaved notes and the running clock when the teacher closes the panel', () => {
  mount(true);
  const trigger = screen.getByRole('button', { name: 'Инструменты' });
  expect(screen.queryByRole('timer')).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Личные заметки' })).toBeNull();
  fireEvent.click(trigger);
  const panel = screen.getByRole('dialog', { name: 'Инструменты' });
  expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
  const close = within(panel).getByRole('button', { name: 'Закрыть инструменты' });
  expect(document.activeElement).toBe(close);
  fireEvent.click(within(panel).getByRole('button', { name: 'Запустить таймер' }));
  const privateSection = within(panel).getByText('Только мне').closest('section')!;
  expect(within(privateSection).queryByLabelText('Общий конспект')).toBeNull();
  const note = within(privateSection).getByLabelText('Личные заметки');
  fireEvent.change(note, { target: { value: 'Draft' } });
  fireEvent.click(close);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  expect(screen.getByDisplayValue('Draft')).toBe(note);
  expect(screen.getByRole('button', { name: 'Приостановить таймер' })).toBeTruthy();
});

it('keeps a single focused block editor across sidebar and dialog layouts', () => {
  const resize = mount(false);
  const sidebar = screen.getByRole('complementary', { name: 'Инструменты' });
  expect(screen.queryByRole('button', { name: 'Инструменты' })).toBeNull();
  expect(within(sidebar).getByRole('timer')).toBeTruthy();
  const editor = within(sidebar).getByRole('textbox', { name: 'Текст блока' });
  editor.focus();
  fireEvent.change(editor, { target: { value: 'New block' } });
  resize(true);
  const panel = screen.getByRole('dialog', { name: 'Инструменты' });
  expect(within(panel).getByDisplayValue('New block')).toBe(editor);
  expect(document.activeElement).toBe(editor);
  resize(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(within(sidebar).getByDisplayValue('New block')).toBe(editor);
  expect(document.activeElement).toBe(editor);
  expect(screen.getAllByLabelText('Текст блока')).toHaveLength(1);
});
