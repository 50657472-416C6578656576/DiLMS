import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyValue({ text, label }: { text: string; label: string }) {
  const code = useRef<HTMLElement>(null);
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

  return (
    <div className="inline mcp-copy">
      <code ref={code}>{text}</code>
      <button type="button" className="link" disabled={status === 'copying'} onClick={copy}>
        {status === 'copied' ? <Check size={16} /> : <Copy size={16} />}
        <span aria-live="polite">{status === 'copied' ? 'Скопировано' : label}</span>
      </button>
      {status === 'manual' && (
        <small role="status">Браузер не разрешил копирование. Скопируйте текст вручную.</small>
      )}
    </div>
  );
}
