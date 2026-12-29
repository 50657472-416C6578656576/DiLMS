import { tr } from '../i18n';
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Problem, Waiting } from './index';

const PortalTarget = createContext<HTMLElement | null>(null);

// Standalone views (including component tests) have no session shell.
export function useSessionPortal() {
  return useContext(PortalTarget) ?? document.body;
}

function focusCheck(dialog: HTMLDialogElement) {
  (dialog.querySelector('button') ?? dialog.querySelector('h2'))?.focus({ preventScroll: true });
}

export function SessionBoundary({
  blocked,
  error,
  retry,
  children,
}: {
  blocked: boolean;
  error: unknown;
  retry: () => void;
  children: ReactNode;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const shield = useRef<HTMLDialogElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const position = useRef<{ url: string; top: number } | null>(null);

  useLayoutEffect(() => {
    const root = surface.current!;
    // Native dialogs return focus during DOM updates, when React may skip synthetic focus events.
    function remember(event: FocusEvent) {
      if (!root.hasAttribute('inert') && event.target instanceof HTMLElement)
        previous.current = event.target;
    }
    root.addEventListener('focusin', remember);
    return () => root.removeEventListener('focusin', remember);
  }, []);

  useLayoutEffect(() => {
    if (!blocked) {
      const saved = position.current;
      position.current = null;
      if (saved?.url === location.href) {
        if (previous.current?.isConnected) previous.current.focus({ preventScroll: true });
        if (window.scrollY !== saved.top) window.scrollTo({ top: saved.top, behavior: 'instant' });
      }
      return;
    }
    // A native modal can shift the viewport even when focus is restored without scrolling.
    // Keep the original reading position through retries. A new account remounts this boundary.
    position.current = { url: location.href, top: window.scrollY };
    const root = surface.current!;
    const dialog = shield.current!;
    function cover() {
      if (dialog.open) dialog.close?.();
      if (dialog.showModal) dialog.showModal();
      else dialog.open = true;
    }
    cover();
    // A native dialog opened by a pending action can otherwise make even the retry button inert.
    const observer = new MutationObserver((records) => {
      if (records.some(({ target }) => target instanceof HTMLDialogElement && target.open)) {
        cover();
        focusCheck(dialog);
      }
    });
    observer.observe(root, { subtree: true, attributes: true, attributeFilter: ['open'] });
    return () => {
      observer.disconnect();
      dialog.close?.();
    };
  }, [blocked]);

  useLayoutEffect(() => {
    if (blocked && shield.current) focusCheck(shield.current);
  }, [blocked, error]);

  return (
    <>
      <div ref={surface} className="session-content" inert={blocked} aria-hidden={blocked || undefined}>
        <div ref={setHost} />
        {host && <PortalTarget.Provider value={host}>{children}</PortalTarget.Provider>}
      </div>
      {blocked && (
        <dialog
          className="session-check"
          ref={shield}
          aria-label={tr('Проверка сеанса')}
          onCancel={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          <div className="paper stack">
            <h2 tabIndex={-1}>{tr('Проверка сеанса')}</h2>
            {error != null ? <Problem error={error} retry={retry} /> : <Waiting />}
          </div>
        </dialog>
      )}
    </>
  );
}
