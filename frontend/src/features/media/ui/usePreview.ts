import { tr } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { claimDevice } from '../../../shared/lib/device';

export function usePreview(file: File | undefined, setError: (message: string) => void) {
  const playback = useRef<AbortController | null>(null);
  const position = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file) return;
    const src = URL.createObjectURL(file);
    setUrl(src);
    position.current = 0;
    const pause = () => playback.current?.abort();
    const visibility = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('pagehide', pause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', visibility);
      pause();
      URL.revokeObjectURL(src);
    };
  }, [file]);

  async function toggle() {
    if (playback.current) return playback.current.abort();
    const controller = new AbortController();
    playback.current = controller;
    setError('');
    setPlaying(true);
    let unlock: (() => void) | undefined;
    let player: HTMLAudioElement | undefined;
    controller.signal.addEventListener(
      'abort',
      () => {
        if (player) {
          position.current = player.ended ? 0 : player.currentTime;
          player.pause();
          player.removeAttribute('src');
          player.load();
        }
        unlock?.();
        playback.current = null;
        setPlaying(false);
      },
      { once: true },
    );
    function failed() {
      if (controller.signal.aborted) return;
      setError(
        unlock
          ? tr('Не удалось воспроизвести запись. Попробуйте ещё раз или скачайте черновик.')
          : tr('Для приватности записи завершите звонок или освободите устройства в другой вкладке.'),
      );
      controller.abort();
    }
    try {
      unlock = await claimDevice();
      if (controller.signal.aborted) return unlock();
      // An onPlay handler runs too late to prevent audio leaking into a call.
      player = new Audio(url);
      player.currentTime = position.current;
      player.onpause = player.onended = () => controller.abort();
      player.onerror = failed;
      await player.play();
    } catch {
      failed();
    }
  }
  return { url, playing, toggle };
}
