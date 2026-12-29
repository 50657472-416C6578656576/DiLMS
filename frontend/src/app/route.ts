import { useEffect, useRef, useState } from 'react';
import { canLeave, hasUnsavedChanges } from '../shared/lib/navigation';

const monthPattern = /^\d{4}-(0[1-9]|1[012])$/;
const sections = new Set([
  'today',
  'settings',
  'students',
  'inbox',
  'connections',
  'drafts',
  'library',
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
  if (section === 'vocabulary' && (raw === undefined || target) && third === undefined)
    return { ...home, section: 'words', id: target };
  if ((section === 'drafts' || section === 'homework') && target && third === undefined)
    return { ...home, section, id: target };
  if (section === 'vocabulary' && raw === 'quick' && third === undefined)
    return { ...home, section: 'quick' };
  if (section === 'vocabulary' && raw === 'word' && id(third) && fourth === undefined)
    return { ...home, section: 'words', block: id(third) };
  if ((section === 'words' || section === 'vocabulary') && target && id(third) && fourth === undefined)
    return { ...home, section: 'words', id: target, block: id(third) };
  if (section === 'work' && raw === undefined) return { ...home, section: 'works' };
  if (section === 'bookmarks' && target && third === undefined) return { ...home, section, id: target };
  if (sections.has(section) && raw === undefined) return { ...home, section };
  if (section === 'work' && target && id(third) && fourth === undefined)
    return { ...home, section, id: target, block: id(third) };
  if (
    section === 'works' &&
    target &&
    third &&
    ['pending', 'all', 'homework', 'warmup'].includes(third) &&
    fourth === undefined
  )
    return { ...home, section, id: target, action: third };
  if (
    section === 'works' &&
    raw &&
    ['done', 'all', 'homework', 'warmup'].includes(raw) &&
    third === undefined
  )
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
export function workOrigin(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('#')) return;
  const { section } = parseRoute(value);
  return section === 'works' || section === 'practice' || section === 'inbox' ? value : undefined;
}

function lessonOrigin(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('#')) return;
  return parseRoute(value).section === 'bookmarks' ? value : workOrigin(value);
}

function position() {
  const value: unknown = history.state?.routeIndex;
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

export function useRoute() {
  const [leave, setLeave] = useState<{ cancel: () => void; accept: () => void }>();
  const index = useRef(position() ?? 0);
  const [hash, setHash] = useState(() => normalizeHash(location.hash));
  const [back, setBack] = useState(() =>
    parseRoute(hash).section === 'lesson'
      ? (lessonOrigin(history.state?.lessonOrigin) ?? '')
      : (workOrigin(history.state?.workOrigin) ?? '#works'),
  );
  useEffect(() => {
    const navigate = () => {
      const requested = location.hash;
      const nextHash = normalizeHash(requested);
      const next = parseRoute(nextHash);
      const prev = parseRoute(hash);
      const target = position() ?? index.current + 1;
      const changed =
        prev.section !== next.section ||
        prev.id !== next.id ||
        prev.month !== next.month ||
        prev.day !== next.day ||
        prev.action !== next.action ||
        (prev.section === 'work' && prev.block !== next.block);
      function cancel() {
        setLeave(undefined);
        if (requested !== location.hash) return;
        window.dispatchEvent(new CustomEvent('studio-route-decision', { detail: hash }));
        // A refused Back must not overwrite the previous filter or selected calendar day.
        if (target !== index.current) history.go(index.current - target);
        else history.pushState({ routeIndex: index.current }, '', location.pathname + hash);
      }
      function accept() {
        if (requested !== location.hash) return;
        setLeave(undefined);
        const state = { ...history.state, routeIndex: target };
        index.current = target;
        if (next.section === 'work') {
          state.workOrigin = workOrigin(state.workOrigin) ?? workOrigin(hash) ?? '#works';
          setBack(state.workOrigin);
        } else if (next.section === 'lesson') {
          state.lessonOrigin =
            lessonOrigin(state.lessonOrigin) ??
            lessonOrigin(hash) ??
            (prev.section === 'lesson' && prev.id === next.id ? lessonOrigin(back) : undefined);
          setBack(state.lessonOrigin ?? '');
        }
        history.replaceState(state, '', location.pathname + nextHash);
        window.dispatchEvent(new CustomEvent('studio-route-decision', { detail: nextHash }));
        setHash(nextHash);
        if (nextHash !== hash && (!next.block || next.section === 'work')) window.scrollTo({ top: 0 });
      }
      if (changed && prev.section === 'lesson' && hasUnsavedChanges()) {
        setLeave({ cancel, accept });
        return;
      }
      if (changed && !canLeave()) cancel();
      else accept();
    };
    const reset = () => {
      setLeave(undefined);
      setBack('#works');
      setHash('');
      history.replaceState({ routeIndex: index.current }, '');
    };
    // A navigation can finish between the initial render and this subscription.
    if (normalizeHash(location.hash) !== hash) navigate();
    else if (!hash && location.hash) history.replaceState(null, '', location.pathname);
    if (position() === undefined)
      history.replaceState({ ...history.state, routeIndex: index.current }, '');
    window.addEventListener('hashchange', navigate);
    window.addEventListener('reset-route', reset);
    return () => {
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('reset-route', reset);
    };
  }, [hash, back]);
  return { ...parseRoute(hash), back, leave };
}
