import { tr } from '../../../shared/i18n';
import { claimDevice } from '../../../shared/lib/device';
let stopActive: (() => void) | undefined;

export function stopPronunciation() {
  stopActive?.();
}

const unavailable = tr('Не удалось озвучить. Проверьте, установлен ли английский голос на устройстве.');

export function speakEnglish(text: string, onDone: (message: string) => void) {
  stopPronunciation();
  let stopped = false;
  let release: (() => void) | undefined;
  let synth: SpeechSynthesis | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const { signal } = controller;

  function done(message = '', cancel = false) {
    if (stopped) return;
    stopped = true;
    stopActive = undefined;
    clearTimeout(timer);
    controller.abort();
    if (utterance) {
      utterance.onend = utterance.onerror = null;
      if (cancel) {
        try {
          synth?.cancel();
        } catch {
          // A disappearing speech engine must not lock out calls or recording.
        }
      }
    }
    release?.();
    onDone(message);
  }
  const stop = () => done('', true);
  stopActive = stop;

  function play() {
    if (stopped || utterance || !synth) return;
    try {
      // Never send a word or phrase to a remote speech service.
      const voices = synth.getVoices();
      const english = voices.filter((voice) => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang));
      const voice = english.find((voice) => /^en[-_]GB$/i.test(voice.lang)) ?? english[0];
      if (!voice) return;
      clearTimeout(timer);
      utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = 0.9;
      utterance.onend = () => done();
      utterance.onerror = () => done(unavailable);
      // Some engines silently drop an utterance instead of firing onerror.
      timer = setTimeout(() => done(unavailable, true), 30_000);
      synth.speak(utterance);
    } catch {
      done(unavailable, true);
    }
  }

  async function start() {
    try {
      synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance !== 'function')
        return done(
          tr(
            'Озвучка недоступна в этом браузере. Попробуйте открыть студию по HTTPS в современном браузере.',
          ),
        );
      window.addEventListener('pagehide', stop, { signal });
      document.addEventListener(
        'visibilitychange',
        () => {
          if (document.hidden) stop();
        },
        { signal },
      );
      if (navigator.locks) {
        const unlock = await claimDevice();
        if (stopped) return unlock();
        release = unlock;
      }
      // Chrome can return an empty list until the first voiceschanged event.
      timer = setTimeout(() => {
        // Some devices populate the list without dispatching voiceschanged.
        play();
        if (!utterance) done(unavailable);
      }, 2_000);
      play();
      if (!stopped && !utterance) synth.addEventListener?.('voiceschanged', play, { signal });
    } catch {
      done(tr('Озвучка недоступна. Завершите звонок, запись или прослушивание в других окнах студии.'));
    }
  }
  void start();
  return stop;
}
