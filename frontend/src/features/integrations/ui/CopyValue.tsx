import { tr } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyValue({ text, label, preview }: { text: string; label: string; preview?: string }) {
  const code = useRef<HTMLElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const [status, setStatus] = useState<'ready' | 'copying' | 'copied' | 'manual'>('ready');
  useEffect(() => {
    if (status !== 'copied') return;
    const timer = window.setTimeout(() => setStatus('ready'), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    setStatus('copying');
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      if (details.current) details.current.open = true;
      const selection = window.getSelection();
      if (code.current && selection) {
        const range = document.createRange();
        range.selectNodeContents(code.current);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setStatus('manual');
    }
  }

  const content = <code ref={code}>{text}</code>;
  return (
    <div className={preview ? 'inline mcp-copy mcp-preview' : 'inline mcp-copy'}>
      {!preview && content}
      <button
        type="button"
        className={preview ? 'quiet' : 'link'}
        disabled={status === 'copying'}
        onClick={copy}
      >
        {status === 'copied' ? <Check size={16} /> : <Copy size={16} />}
        <span aria-live="polite">{status === 'copied' ? tr('Скопировано') : label}</span>
      </button>
      {status === 'manual' && (
        <small role="status">{tr('Браузер не разрешил копирование. Скопируйте текст вручную.')}</small>
      )}
      {preview && (
        <details ref={details}>
          <summary>{preview}</summary>
          {content}
        </details>
      )}
    </div>
  );
}
