import type { Session } from './queries';

type Language = Session['language'];
const guestKey = 'dilms.guestLanguage';
let initial: Session | undefined;

export function guestLanguage(): Language | undefined {
  try {
    const value = sessionStorage.getItem(guestKey);
    return value === 'en' || value === 'ru' ? value : undefined;
  } catch {
    return undefined;
  }
}

export function setGuestLanguage(value?: Language) {
  try {
    if (value) sessionStorage.setItem(guestKey, value);
    else sessionStorage.removeItem(guestKey);
    return guestLanguage() === value;
  } catch {
    return false;
  }
}

// Resolve the language before evaluating modules that create labels and date formatters.
// Hand off the same response to the normal identity check. Never cache it across page loads.
export async function prepareSession() {
  const guest = guestLanguage();
  try {
    const response = await fetch('/api/v2/session', {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: guest ? { 'X-DiLMS-Language': guest } : {},
    });
    if (response.ok) initial = await response.json();
  } catch {
    // The usual session check will retry and display the connection error if necessary.
  }
}

export function initialLanguage(): Language {
  if (!initial?.authenticated) return guestLanguage() ?? initial?.default_language ?? 'ru';
  return initial.language ?? 'ru';
}

export function takeInitialSession() {
  const session = initial;
  initial = undefined;
  return session;
}
