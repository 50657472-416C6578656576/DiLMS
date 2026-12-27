import { useEffect, useState } from 'react';
import { canLeave } from '../shared/lib/navigation';

const monthPattern = /^\d{4}-(0[1-9]|1[012])$/;
const sections = new Set(['today', 'settings', 'students', 'inbox', 'connections', 'drafts', 'quick']);
const home = { section: 'today', id: 0, block: 0, month: '' };
function id(value?: string) {
  return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : 0;
}
// Migration preserves lesson and student IDs. Never retain invitation credentials or unknown fragments.
export function parseRoute(hash: string) {
  const [section = 'today', raw, third, fourth, extra] = hash.replace(/^#/, '').split('/');
  const target = id(raw);
  if (extra !== undefined) return home;
  if (sections.has(section) && raw === undefined) return { ...home, section };
  if (section === 'student' && target && fourth === undefined && (!third || monthPattern.test(third)))
    return { ...home, section, id: target, month: third || '' };
  if (
    (section === 'lesson' || section === 'preview') &&
    target &&
    fourth === undefined &&
    (!third || id(third))
  )
    return { ...home, section, id: target, block: id(third) };
  if (
    section === 'calendar' &&
    (!raw || target || raw === '0') &&
    (!third || third === '0') &&
    (!fourth || monthPattern.test(fourth))
  )
    return { ...home, section, id: target, month: fourth || '' };
  if (
    ['works', 'words', 'progress', 'billing'].includes(section) &&
    (!raw || target) &&
    third === undefined
  )
    return { ...home, section, id: target };
  return home;
}
export function normalizeHash(hash: string) {
  return parseRoute(hash).section === 'today' && hash !== '#today' ? '' : hash;
}
export function useRoute() {
  const [hash, setHash] = useState(() => normalizeHash(location.hash));
  useEffect(() => {
    const navigate = () => {
      const nextHash = normalizeHash(location.hash);
      const next = parseRoute(nextHash);
      const prev = parseRoute(hash);
      if (
        (prev.section !== next.section || prev.id !== next.id || prev.month !== next.month) &&
        !canLeave()
      ) {
        history.replaceState(null, '', location.pathname + hash);
        return;
      }
      if (nextHash !== location.hash) history.replaceState(null, '', location.pathname + nextHash);
      setHash(nextHash);
      if (!next.block) window.scrollTo({ top: 0 });
    };
    const reset = () => setHash('');
    if (!hash && location.hash) history.replaceState(null, '', location.pathname);
    window.addEventListener('hashchange', navigate);
    window.addEventListener('reset-route', reset);
    return () => {
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('reset-route', reset);
    };
  }, [hash]);
  return parseRoute(hash);
}
