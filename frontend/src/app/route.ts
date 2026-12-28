import { useEffect, useState } from 'react';
import { canLeave, hasUnsavedChanges } from '../shared/lib/navigation';

const monthPattern = /^\d{4}-(0[1-9]|1[012])$/;
const sections = new Set([
  'today',
  'settings',
  'students',
  'inbox',
  'connections',
  'drafts',
  'quick',
  'practice',
  'bookmarks',
]);
const home = { section: 'today', day: '', id: 0, block: 0, month: '', action: '' };
function id(value?: string) {
  return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : 0;
}
// Migration preserves lesson and student IDs. Never retain invitation credentials or unknown fragments.
export function parseRoute(hash: string) {
  const [section = 'today', raw, third, fourth, extra] = hash.replace(/^#/, '').split('/');
  const target = id(raw);
  if (extra !== undefined) return home;
  if (section === 'vocabulary' && raw === 'quick' && third === undefined)
    return { ...home, section: 'quick' };
  if (section === 'vocabulary' && raw === 'word' && id(third) && fourth === undefined)
    return { ...home, section: 'words', block: id(third) };
  if ((section === 'words' || section === 'vocabulary') && target && id(third) && fourth === undefined)
    return { ...home, section: 'words', id: target, block: id(third) };
  if (sections.has(section) && raw === undefined) return { ...home, section };
  if (section === 'work' && target && id(third) && fourth === undefined)
    return { ...home, section, id: target, block: id(third) };
  if (
    section === 'works' &&
    target &&
    third &&
    ['pending', 'all', 'homework'].includes(third) &&
    fourth === undefined
  )
    return { ...home, section, id: target, action: third };
  if (section === 'works' && raw && ['done', 'all', 'homework'].includes(raw) && third === undefined)
    return { ...home, section, action: raw };
  if (
    (section === 'student' || section === 'progress') &&
    target &&
    fourth === undefined &&
    (!third || monthPattern.test(third))
  )
    return { ...home, section, id: target, month: third || '' };
  if (
    (section === 'lesson' || section === 'preview') &&
    target &&
    fourth === undefined &&
    (!third || id(third))
  )
    return { ...home, section, id: target, block: id(third) };
  if (section === 'calendar' && raw === 'day' && third && fourth === undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(third)) return home;
    const date = new Date(third);
    if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== third) return home;
    return { ...home, section, day: third, month: third.slice(0, 7) };
  }
  if (
    section === 'calendar' &&
    (!raw || target || raw === '0') &&
    (!third || ['0', 'new', 'series'].includes(third)) &&
    (!fourth || monthPattern.test(fourth))
  )
    return {
      ...home,
      section,
      id: target,
      month: fourth || '',
      action: third === 'new' || third === 'series' ? third : '',
    };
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
function workOrigin(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('#')) return;
  const { section } = parseRoute(value);
  return section === 'works' || section === 'practice' ? value : undefined;
}

export function useRoute() {
  const [leaving, setLeaving] = useState<{ nextHash: string; nextState: unknown }>();
  const [back, setBack] = useState(() => workOrigin(history.state?.workOrigin) ?? '#works');
  const [hash, setHash] = useState(() => normalizeHash(location.hash));
  useEffect(() => {
    const navigate = () => {
      const nextHash = normalizeHash(location.hash);
      const next = parseRoute(nextHash);
      const prev = parseRoute(hash);
      const changed =
        prev.section !== next.section ||
        prev.id !== next.id ||
        prev.month !== next.month ||
        prev.day !== next.day ||
        prev.action !== next.action ||
        (prev.section === 'work' && prev.block !== next.block);
      if (changed && prev.section === 'lesson' && hasUnsavedChanges()) {
        const nextState: unknown = history.state;
        history.replaceState(null, '', location.pathname + hash);
        setLeaving({ nextHash, nextState });
        return;
      }
      if (changed && !canLeave()) {
        history.replaceState(
          prev.section === 'work' ? { workOrigin: back } : null,
          '',
          location.pathname + hash,
        );
        return;
      }
      setLeaving(undefined);
      if (nextHash !== location.hash) history.replaceState(null, '', location.pathname + nextHash);
      if (next.section === 'work') {
        const origin = workOrigin(history.state?.workOrigin) ?? workOrigin(hash) ?? '#works';
        history.replaceState({ workOrigin: origin }, '');
        setBack(origin);
      }
      setHash(nextHash);
      if (!next.block || next.section === 'work') window.scrollTo({ top: 0 });
    };
    const reset = () => {
      setLeaving(undefined);
      setBack('#works');
      setHash('');
    };
    if (!hash && location.hash) history.replaceState(null, '', location.pathname);
    window.addEventListener('hashchange', navigate);
    window.addEventListener('reset-route', reset);
    return () => {
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('reset-route', reset);
    };
  }, [hash, back]);
  return {
    ...parseRoute(hash),
    back,
    leave: leaving && {
      cancel: () => setLeaving(undefined),
      accept: () => {
        const { nextHash, nextState } = leaving;
        history.replaceState(nextState, '', location.pathname + nextHash);
        setLeaving(undefined);
        const next = parseRoute(nextHash);
        if (next.section === 'work') setBack(workOrigin(history.state?.workOrigin) ?? '#works');
        setHash(nextHash);
        if (!next.block || next.section === 'work') window.scrollTo({ top: 0 });
      },
    },
  };
}
