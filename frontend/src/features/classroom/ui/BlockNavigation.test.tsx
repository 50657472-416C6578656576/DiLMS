import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BlockNavigation } from './BlockNavigation';

const blocks = [11, 12, 13].map((id) => ({
  id,
  kind: 'text' as const,
  prompt: id === 11 ? '  First\n   exercise  ' : id === 12 ? '  ' : 'Long exercise '.repeat(5),
  assets: id === 12 ? [{ id: 20, filename: 'menu.pdf', mime: 'application/pdf' }] : [],
  visible: id !== 12,
}));

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

function mount(path: string, id: number) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const cards = blocks.map((block, index) => {
    const card = document.createElement('article');
    card.tabIndex = -1;
    card.id = 'block-' + block.id;
    card.getBoundingClientRect = () => new DOMRect(0, index * 300 - window.scrollY, 500, 300);
    card.scrollIntoView = vi.fn();
    return card;
  });
  const host = document.createElement('div');
  host.append(...cards);
  document.body.append(host);
  const container = host.appendChild(document.createElement('div'));
  history.replaceState(null, '', '/#' + path + id);
  const view = (target: number) => <BlockNavigation blocks={blocks} path={path} id={target} />;
  const { rerender } = render(view(id), { container, baseElement: host });
  return { cards, route: (next: number) => rerender(view(next)) };
}

it('follows scrolling and jumps to the same hash again without moving between routes', () => {
  const { cards } = mount('lesson/4/', 11);
  const first = screen.getByRole('button', { name: 'Блок 1' });
  const last = screen.getByRole('button', { name: 'Блок 3' });
  const strip = screen.getByRole('toolbar');
  Object.defineProperty(strip, 'clientWidth', { value: 100 });
  Object.defineProperties(last, { offsetLeft: { value: 120 }, offsetWidth: { value: 44 } });
  expect(document.activeElement).toBe(cards[0]);
  vi.stubGlobal('scrollY', 620);
  fireEvent.scroll(window);
  expect(last.getAttribute('aria-current')).toBe('step');
  expect(strip.scrollLeft).toBe(64);
  fireEvent.click(first);
  expect(location.hash).toBe('#lesson/4/11');
  expect(cards[0]?.scrollIntoView).toHaveBeenCalledTimes(2);
  expect(first.getAttribute('aria-current')).toBe('step');
  expect(strip.scrollLeft).toBe(0);
  fireEvent.scroll(window);
  expect(first.getAttribute('aria-current')).toBe('step');
});

it('supports direct preview links, keyboard navigation and the block picker', () => {
  const { cards, route } = mount('preview/4/', 12);
  expect(document.activeElement).toBe(cards[1]);
  const second = screen.getByRole('button', { name: 'Блок 2, скрыт' });
  expect(second.tabIndex).toBe(0);
  fireEvent.keyDown(second, { key: 'End' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Блок 3' }));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '13' } });
  expect(location.hash).toBe('#preview/4/13');
  route(13);
  expect(document.activeElement).toBe(cards[2]);
  expect(cards[2]?.scrollIntoView).toHaveBeenCalledTimes(1);
});

it('describes the content in the picker, including unnamed attachments and shortened prompts', () => {
  mount('lesson/4/', 11);
  expect(screen.getByRole('option', { name: '1 · Текст · First exercise' })).toBeTruthy();
  expect(screen.getByRole('option', { name: '2 · Текст · Скрыто · menu.pdf' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Блок 3' }).title).toMatch(/Long exercise .*…$/);
});

it('opens the picker before jumping and preserves native keys where showPicker is blocked', () => {
  mount('lesson/4/', 13);
  const select = screen.getByRole('combobox', { name: 'Перейти к блоку' });
  const showPicker = vi.fn();
  Object.defineProperty(select, 'showPicker', { value: showPicker });
  expect(fireEvent.keyDown(select, { key: 'ArrowDown' })).toBe(false);
  expect(showPicker).toHaveBeenCalledOnce();
  expect(location.hash).toBe('#lesson/4/13');
  showPicker.mockImplementation(() => {
    throw new DOMException('Unavailable');
  });
  expect(fireEvent.keyDown(select, { key: 'ArrowUp' })).toBe(true);
  expect(fireEvent.keyDown(select, { key: 'Tab' })).toBe(true);
  expect(showPicker).toHaveBeenCalledTimes(2);
});
