import {
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
} from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { Modal } from "./studio";

type Props = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "type" | "onClick"
> & {
  question: string;
  detail?: string;
  onConfirm: () => void;
};

// Key the trigger by the version being confirmed. A newer version then
// dismisses the prompt instead of applying the decision to new data.
export function ClassConfirm({
  question,
  detail,
  onConfirm,
  ...button
}: Props) {
  const [asking, setAsking] = useState(false);
  const cancel = () => setAsking(false);
  return (
    <>
      <button
        {...button}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setAsking(true)}
      />
      {asking &&
        createPortal(
          <ConfirmPrompt
            question={question}
            detail={detail}
            disabled={button.disabled}
            decide={(ok) => {
              cancel();
              if (ok) onConfirm();
            }}
          />,
          document.body,
        )}
    </>
  );
}

function ConfirmPrompt({
  question,
  detail,
  disabled,
  decide,
}: {
  question: string;
  detail?: string;
  disabled?: boolean;
  decide: (confirmed: boolean) => void;
}) {
  return (
    <Modal title={question} onClose={() => decide(false)}>
      <div className="ui-form">
        {detail && <p>{detail}</p>}
        <div className="ui-form-foot">
          <button
            type="button"
            className="ui-btn ui-soft"
            onClick={() => decide(false)}
          >
            Отмена
          </button>
          <button
            type="button"
            className="ui-btn"
            disabled={disabled}
            onClick={() => decide(true)}
          >
            Подтвердить
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Route guards and nested editors must leave the signalling heartbeat running.
// A second history navigation cancels the previous question.
let pending: (() => void) | undefined;
export function confirmChange(
  question: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  pending?.();
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  return new Promise((resolve) => {
    const cancel = () => decide(false);
    function decide(accepted: boolean) {
      if (pending !== cancel) return;
      pending = undefined;
      signal?.removeEventListener("abort", cancel);
      queueMicrotask(() => {
        root.unmount();
        element.remove();
        resolve(accepted);
      });
    }
    pending = cancel;
    signal?.addEventListener("abort", cancel, { once: true });
    root.render(<ConfirmPrompt question={question} decide={decide} />);
  });
}

// Keep a destructive action and its label scoped to their original editor.
export function useConfirmChange() {
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  return async (question: string) => {
    request.current?.abort();
    const guard = (request.current = new AbortController());
    const confirmed = await confirmChange(question, guard.signal);
    return confirmed && !guard.signal.aborted;
  };
}
