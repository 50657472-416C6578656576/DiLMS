import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import { api, ApiError } from "../api";
import { errorText, Modal, FormActions, useSubmit } from "../studio";

export type DraftBlock = {
  kind: "text" | "gap" | "open" | "choice";
  prompt: string;
  hint?: string;
  choices?: string[];
  accepted?: string[];
};
export type Summary = {
  id: number;
  title: string;
  lesson_id: number | null;
  material_id: number | null;
  mode: "lesson" | "homework";
  due: string;
  author_role: "teacher" | "admin";
  created_at: string;
  applied: boolean;
  count: number;
};
export type Draft = Omit<Summary, "count"> & { blocks: DraftBlock[] };

export function useResource<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const result = await api<T>(path);
      if (sequence.current === current) setData(result);
    } catch (e) {
      if (sequence.current === current) {
        if (e instanceof ApiError && [401, 403, 404].includes(e.status))
          setData(undefined);
        setError(errorText(e));
      }
    } finally {
      if (sequence.current === current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    return () => {
      sequence.current++;
    };
  }, [reload]);
  // A mutation can return a newer snapshot than an outstanding GET.
  function replace(result: T) {
    sequence.current++;
    setData(result);
    setError("");
    setLoading(false);
  }
  return { data, error, loading, reload, replace };
}

export function Refresh({
  loading,
  reload,
  label,
}: {
  loading: boolean;
  reload: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="ui-link"
      disabled={loading}
      onClick={reload}
    >
      <RefreshCw />
      {loading ? "Обновляем…" : label}
    </button>
  );
}

export function CopyButton({
  text,
  label,
  soft = false,
  selectOnFailure,
}: {
  text: string;
  label: string;
  soft?: boolean;
  selectOnFailure?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    setCopied(false);
  }, [text]);
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timeout);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      selectOnFailure?.();
      setManual(true);
    }
  }
  return (
    <>
      <button
        className={soft ? "ui-btn ui-soft" : "ui-btn"}
        type="button"
        disabled={!text}
        onClick={copy}
      >
        {copied ? <Check /> : <Copy />}
        {copied ? "Скопировано" : label}
      </button>
      {manual && selectOnFailure && (
        <small role="status">Скопируйте выделенный текст вручную.</small>
      )}
      {manual && !selectOnFailure && (
        <Modal
          title="Скопируйте текст вручную"
          onClose={() => setManual(false)}
        >
          <div className="ui-form">
            <p>
              У браузера нет доступа к буферу обмена. Выделите текст и
              скопируйте его.
            </p>
            <textarea
              readOnly
              aria-label={label}
              value={text}
              rows={7}
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              className="ui-btn"
              onClick={() => setManual(false)}
            >
              Готово
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function stamp(iso: string) {
  return new Date(iso).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function Confirmation({
  title,
  actionLabel,
  children,
  onConfirm,
  onClose,
}: {
  title: string;
  actionLabel: string;
  children: React.ReactNode;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const { submit, busy, error } = useSubmit(async () => {
    await onConfirm();
    onClose();
  });
  const cancel = () => {
    if (!busy) onClose();
  };
  return (
    <Modal title={title} onClose={cancel}>
      <form className="ui-form" onSubmit={submit}>
        {children}
        <FormActions busy={busy} error={error} onCancel={cancel}>
          {actionLabel}
        </FormActions>
      </form>
    </Modal>
  );
}
