import { language } from '../shared/i18n';
import { guestLanguage, setGuestLanguage } from '../shared/api/initialSession';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { clearTransport, waitForIdentity, setCsrf, RequestError } from '../shared/api/client';
import { inspect } from '../features/identity';
import { clearTimers } from '../shared/lib/timers';

type State = Awaited<ReturnType<typeof inspect>> & { generation: number };
export function useSession() {
  const client = useQueryClient();
  const [state, setState] = useState<State>();
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<unknown>();
  const view = useRef<State | undefined>(undefined);
  const sequence = useRef(0);
  const protectedCheck = useRef(false);
  const generation = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const reset = useCallback(() => {
    clearTransport();
    clearTimers();
    void client.cancelQueries();
    client.clear();
    generation.current++;
    view.current = undefined;
    setState(undefined);
  }, [client]);

  const verify = useCallback(
    async (protect = false) => {
      const seq = ++sequence.current;
      // A periodic check can supersede a foreground check while the session is still unverified.
      if (protect) {
        protectedCheck.current = true;
        setHidden(true);
        setError(undefined);
      }
      const blocking = protectedCheck.current;
      const check = inspect()
        .then((next) => {
          if (seq !== sequence.current) return false;
          const previous = view.current;
          if (
            previous &&
            (previous.user?.id !== next.user?.id || previous.user?.role !== next.user?.role)
          ) {
            reset();
            history.replaceState(null, '', location.pathname);
            window.dispatchEvent(new Event('reset-route'));
          }
          if (next.user) setGuestLanguage();
          // Only adopt a different language at a session boundary. Never reload an editor
          // because another device changed the preference during a background check.
          if (!view.current && next.session.language) {
            const target = next.user
              ? next.session.language
              : (guestLanguage() ?? next.session.default_language);
            if (target && target !== language) {
              window.location.reload();
              return false;
            }
          }
          setCsrf(next.session.csrf_token);
          const updated = { ...next, generation: generation.current };
          view.current = updated;
          setState(updated);
          setHidden(false);
          setError(undefined);
          protectedCheck.current = false;
          if (blocking) void client.invalidateQueries();
          return true;
        })
        .catch((reason: unknown) => {
          if (seq !== sequence.current) return false;
          if (reason instanceof RequestError && reason.denied) reset();
          if (!view.current || blocking) setError(reason);
          return false;
        });
      waitForIdentity(check);
      await check;
    },
    [client, reset],
  );

  const changed = useCallback(() => {
    const entering = view.current?.user === null;
    reset();
    if (!entering) {
      history.replaceState(null, '', location.pathname);
      window.dispatchEvent(new Event('reset-route'));
    }
    channel.current?.postMessage('verify');
    void verify(true);
  }, [verify, reset]);

  useEffect(() => {
    const synchronize = () => {
      if (!document.hidden) void verify(true);
    };
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) synchronize();
    };
    const expired = () => {
      if (view.current?.user) changed();
    };
    const timer = setInterval(() => {
      if (!document.hidden && view.current?.user) void verify();
    }, 20_000);
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('dilms-v2-session');
      channel.current.onmessage = () => void verify(true);
    }
    window.addEventListener('session-ended', expired);
    window.addEventListener('online', synchronize);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', synchronize);
    void verify();
    return () => {
      sequence.current++;
      clearInterval(timer);
      channel.current?.close();
      window.removeEventListener('session-ended', expired);
      window.removeEventListener('online', synchronize);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', synchronize);
    };
  }, [changed, verify]);
  const passwordChanged = useCallback(() => {
    channel.current?.postMessage('verify');
    return verify(true);
  }, [verify]);
  return { state, hidden, error, changed, verify, passwordChanged };
}
