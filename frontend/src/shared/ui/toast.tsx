import { useEffect, useState } from 'react';

const eventName = 'studio-toast';
export function toast(message: string) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: message }));
}
export function ToastRegion() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let timer: number;
    function announce(event: Event) {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
      setMessage(event.detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => setMessage(''), 5000);
    }
    window.addEventListener(eventName, announce);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(eventName, announce);
    };
  }, []);
  return message ? (
    <div className="toast" role="status">
      {message}
    </div>
  ) : null;
}
