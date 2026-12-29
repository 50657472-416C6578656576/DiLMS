import { tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { go } from '../../../shared/lib/navigation';
import { kindName } from '../../../shared/ui';
import type { Live } from '../model/updates';
import './BlockNavigation.css';

type Block = Pick<Live['blocks'][number], 'id' | 'kind' | 'prompt'> & {
  visible?: boolean;
  assets?: Live['blocks'][number]['assets'];
};
type Props = { blocks: Block[]; id: number; path: string };

function description(block: Block, index: number) {
  const text = block.prompt.trim().replace(/\s+/g, ' ') || block.assets?.[0]?.filename || '';
  const excerpt = text.length > 50 ? text.slice(0, 49) + '…' : text;
  return [index + 1, kindName(block.kind), block.visible === false && tr('Скрыто'), excerpt]
    .filter(Boolean)
    .join(' · ');
}

function openPicker(event: KeyboardEvent<HTMLSelectElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  // Avoid jumping to the first block before the list has even opened.
  if (typeof event.currentTarget.showPicker !== 'function') return;
  try {
    event.currentTarget.showPicker();
    event.preventDefault();
  } catch {
    // Keep native keyboard handling when the browser disallows showPicker.
  }
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { currentTarget: strip, target, key } = event;
  if (!(target instanceof HTMLButtonElement)) return;
  const next = {
    ArrowLeft: target.previousElementSibling ?? strip.lastElementChild,
    ArrowRight: target.nextElementSibling ?? strip.firstElementChild,
    Home: strip.firstElementChild,
    End: strip.lastElementChild,
  }[key];
  if (next instanceof HTMLButtonElement) {
    event.preventDefault();
    next.focus();
  }
}

export function BlockNavigation({ blocks, id, path }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(blocks[0]?.id);
  const [cursor, setCursor] = useState<number>();
  const landedAt = useRef<number | null>(null);
  const order = blocks.map((block) => block.id).join(' ');
  const target = blocks.some((block) => block.id === id) ? id : 0;

  function jump(next: number) {
    const card = document.getElementById('block-' + next);
    if (!card) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'start' });
    // Short cards at the end of the page may share a scroll position.
    landedAt.current = window.scrollY;
    setCurrent(next);
  }

  function navigate(next: number) {
    if (next === id) jump(next);
    else go(path + next);
  }

  useLayoutEffect(() => {
    if (!order) return;
    const ids = order.split(' ').map(Number);
    const cards = ids.map((key) => document.getElementById('block-' + key)!);
    const sync = () => {
      if (landedAt.current === window.scrollY) return;
      landedAt.current = null;
      const offset = parseFloat(getComputedStyle(cards[0]!).scrollMarginTop) || 0;
      // Cards are in document order. Measure only a few even in a long lesson.
      let first = 0;
      let last = cards.length - 1;
      while (first < last) {
        const mid = Math.floor((first + last) / 2);
        if (cards[mid]!.getBoundingClientRect().bottom <= offset) first = mid + 1;
        else last = mid;
      }
      setCurrent(ids[first]);
    };
    landedAt.current = null;
    sync();
    const resize = new ResizeObserver(sync);
    cards.forEach((card) => resize.observe(card));
    window.addEventListener('scroll', sync, { passive: true });
    return () => {
      resize.disconnect();
      window.removeEventListener('scroll', sync);
    };
  }, [order]);

  useLayoutEffect(() => {
    if (target) jump(target);
  }, [path, target]);

  useLayoutEffect(() => {
    const row = strip.current;
    const active = row?.querySelector<HTMLButtonElement>('button[tabindex="0"]');
    if (!row || !active) return;
    // Scroll the strip only. scrollIntoView would also move the page.
    const reveal = () => {
      const left = active.offsetLeft;
      const right = left + active.offsetWidth;
      if (left < row.scrollLeft) row.scrollLeft = left;
      else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth;
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(row);
    return () => resize.disconnect();
  }, [current, cursor, order]);

  if (blocks.length < 2) return null;
  const tabStop = blocks.some((block) => block.id === cursor) ? cursor : current;
  const labels = blocks.map(description);
  return (
    <nav className="block-nav" aria-label={tr('Блоки урока')}>
      <select
        className="block-picker"
        aria-label={tr('Перейти к блоку')}
        value=""
        onKeyDown={openPicker}
        onChange={(event) => navigate(Number(event.currentTarget.value))}
      >
        <option value="" disabled hidden>
          {tr('Блоки')}
        </option>
        {blocks.map((block, index) => (
          <option value={block.id} key={block.id}>
            {labels[index]}
          </option>
        ))}
      </select>
      <div
        className="numbers"
        role="toolbar"
        aria-label={tr('Номера блоков')}
        ref={strip}
        onKeyDown={moveFocus}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setCursor(undefined);
        }}
      >
        {blocks.map((block, index) => (
          <button
            key={block.id}
            title={labels[index]}
            aria-label={tr('Блок ') + (index + 1) + (block.visible === false ? tr(', скрыт') : '')}
            aria-controls={'block-' + block.id}
            tabIndex={tabStop === block.id ? 0 : -1}
            onFocus={() => setCursor(block.id)}
            onClick={() => navigate(block.id)}
            className={'quiet ' + (block.visible === false ? 'hidden-block' : '')}
            aria-current={current === block.id ? 'step' : undefined}
          >
            {index + 1}
          </button>
        ))}
      </div>
    </nav>
  );
}
