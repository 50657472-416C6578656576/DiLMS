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
    window.addEventListener('pagehide', pause);
    return () => {
      window.removeEventListener('pagehide', pause);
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
    try {
      unlock = await claimDevice();
      if (controller.signal.aborted) return unlock();
      // An onPlay handler runs too late to prevent audio leaking into a call.
      player = new Audio(url);
      player.currentTime = position.current;
      player.onpause = player.onended = () => controller.abort();
      await player.play();
    } catch {
      if (controller.signal.aborted) return;
      setError(
        unlock
          ? 'Не удалось воспроизвести запись.'
          : 'Для приватности записи завершите звонок или освободите устройства в другой вкладке.',
      );
      controller.abort();
    }
  }
  return { url, playing, toggle };
}
