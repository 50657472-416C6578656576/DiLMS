import { tr } from '../i18n';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { X } from 'lucide-react';
import './dialog.css';

type Props = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  open?: boolean;
  busy?: boolean;
  wide?: boolean;
  preserve?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
  variant?: 'dialog' | 'drawer' | 'sheet';
};

// WebKit doesn't focus clicked buttons. Establish the return target before showModal().
export function focusDialogTrigger({ target }: MouseEvent) {
  if (!(target instanceof Element)) return;
  const trigger = target.closest<HTMLButtonElement>('button[aria-haspopup="dialog"]');
  if (trigger && trigger !== document.activeElement) trigger.focus({ preventScroll: true });
}

// The browser's top layer handles focus containment and nesting, including over lesson tools.
export function Dialog({
  title,
  children,
  onClose,
  open = true,
  busy = false,
  wide,
  preserve,
  returnFocus,
  variant = 'dialog',
}: Props) {
  const titleId = useId();
  const element = useRef<HTMLDialogElement>(null);
  const startedOutside = useRef(false);
  const [discard, setDiscard] = useState(false);

  useLayoutEffect(() => {
    const node = element.current;
    if (!node || !open) return;
    const origin = returnFocus?.current ?? document.activeElement;
    if (node.showModal) node.showModal();
    else node.setAttribute('open', '');
    const focus = node.querySelector<HTMLElement>('[data-autofocus]');
    (focus ?? node.querySelector<HTMLElement>('.dialog-close'))?.focus({ preventScroll: true });
    return () => {
      if (node.open && node.close) node.close();
      else node.removeAttribute('open');
      if (origin instanceof HTMLElement && origin.isConnected && !origin.closest('[hidden]'))
        origin.focus({ preventScroll: true });
    };
  }, [open, returnFocus]);

  function requestClose() {
    const node = element.current;
    if (busy || node?.querySelector('[data-pending="true"]')) return;
    if (!preserve && node?.querySelector('[data-dirty="true"]')) setDiscard(true);
    else onClose();
  }

  return (
    <>
      <dialog
        ref={element}
        className={'studio-dialog ' + variant + (wide ? ' wide' : '')}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          requestClose();
        }}
        onPointerDown={(event) => {
          startedOutside.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (startedOutside.current && event.target === event.currentTarget) requestClose();
          startedOutside.current = false;
        }}
      >
        <div className="dialog-surface">
          <div className="dialog-heading">
            <h2 id={titleId}>{title}</h2>
            <button
              type="button"
              className="quiet dialog-close"
              aria-label={tr('Закрыть')}
              disabled={busy}
              onClick={requestClose}
            >
              <X size={20} aria-hidden />
            </button>
          </div>
          <div className="dialog-body stack">{children}</div>
        </div>
      </dialog>
      {discard && open && (
        <Dialog title={tr('Закрыть без сохранения?')} onClose={() => setDiscard(false)}>
          <p>{tr('Изменения в этом окне будут потеряны.')}</p>
          <div className="inline">
            <button type="button" data-autofocus onClick={() => setDiscard(false)}>
              {tr('Продолжить редактирование')}
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setDiscard(false);
                onClose();
              }}
            >
              {tr('Закрыть без сохранения')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function ConfirmDialog({
  message,
  cancel,
  accept,
}: {
  message: string;
  cancel: () => void;
  accept: () => void;
}) {
  return (
    <Dialog title={tr('Подтвердите действие')} onClose={cancel}>
      <p className="confirm-message">{message}</p>
      <div className="inline confirm-actions">
        <button type="button" className="quiet" data-autofocus onClick={cancel}>
          {tr('Отмена')}
        </button>
        <button type="button" onClick={accept}>
          {tr('Подтвердить')}
        </button>
      </div>
    </Dialog>
  );
}
