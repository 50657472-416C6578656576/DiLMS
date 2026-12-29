import { tr } from '../../../shared/i18n';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { availableData } from '../../../shared/api/queries';
import { Dialog } from '../../../shared/ui/Dialog';
import { NoticeList, useHome } from './Inbox';

const mobile = '(max-width: 720px)';

export function NoticeBell({ inRoom }: { inRoom: boolean }) {
  const home = useHome();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia?.(mobile).matches ?? false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const count = availableData(home)?.unread ?? 0;

  useEffect(() => {
    const media = window.matchMedia?.(mobile);
    const resize = () => setCompact(!!media?.matches);
    const leave = () => setOpen(false);
    media?.addEventListener('change', resize);
    window.addEventListener('hashchange', leave);
    return () => {
      media?.removeEventListener('change', resize);
      window.removeEventListener('hashchange', leave);
    };
  }, []);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open || compact) return;
    dismiss.current?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, compact]);
  const content = <NoticeList close={close} inRoom={inRoom} />;
  return (
    <div className="notice-anchor" ref={anchor}>
      <button
        className="notice-bell"
        type="button"
        ref={trigger}
        title={tr('Уведомления')}
        aria-label={tr('Уведомления')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-describedby={count ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Bell size={19} aria-hidden />
        {count > 0 && (
          <span
            id={id}
            role="img"
            className="notice-dot"
            aria-label={tr('Непрочитанных уведомлений: ') + count}
          />
        )}
      </button>
      {open &&
        (compact ? (
          <Dialog title={tr('Уведомления')} returnFocus={trigger} onClose={close}>
            {content}
          </Dialog>
        ) : (
          <section className="notice-popover" role="dialog" aria-label={tr('Уведомления')}>
            <div className="inline between">
              <h2>{tr('Уведомления')}</h2>
              <button
                type="button"
                ref={dismiss}
                aria-label={tr('Закрыть')}
                className="quiet notice-close"
                onClick={close}
              >
                <X size={19} aria-hidden />
              </button>
            </div>
            {content}
          </section>
        ))}
    </div>
  );
}
