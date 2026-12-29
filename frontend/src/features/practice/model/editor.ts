import { tr } from '../../../shared/i18n';
import { RequestError, message } from '../../../shared/api/client';

export interface Snapshot<A> {
  version: number;
  value: A;
  editable: boolean;
  receipts: string[];
}
export interface Command<A> {
  kind: 'draft' | 'attempt';
  key: string;
  version: number;
  value: A;
  files: File[];
}
interface Channels<A> {
  write: (
    command: Command<A>,
  ) => Promise<{ version: number; editable: boolean; correct?: boolean | null }>;
  check: () => Promise<Snapshot<A>>;
  saved: (attempt: boolean, correct?: boolean | null) => void;
  denied: () => void;
}
type Phase =
  'clean' | 'dirty' | 'saving' | 'sending' | 'unknown' | 'conflict' | 'offline' | 'error' | 'closed';
interface View<A> {
  value: A;
  phase: Phase;
  details: string;
  other: Snapshot<A> | null;
  blocked: boolean;
  unsaved: boolean;
  files: File[];
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// One editor owns a complete snapshot until the server confirms the command or rejects it.
export class Editor<A> {
  private base: Snapshot<A>;
  private state: View<A>;
  private listeners = new Set<() => void>();
  private current: Command<A> | undefined;
  private inFlight: Promise<void> | undefined;
  private waiting: Snapshot<A> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private maxTimer: ReturnType<typeof setTimeout> | undefined;
  private submitRequested = false;
  private retries = 0;
  private retryAt = 0;
  private disposed = false;
  private composing = false;
  constructor(
    snapshot: Snapshot<A>,
    private io: Channels<A>,
  ) {
    this.base = snapshot;
    this.state = {
      value: snapshot.value,
      phase: snapshot.editable ? 'clean' : 'closed',
      details: '',
      other: null,
      blocked: false,
      unsaved: false,
      files: [],
    };
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  view = () => this.state;
  get awaitingReceipt() {
    return this.current?.kind === 'attempt';
  }
  private update(patch: Partial<View<A>>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.state.unsaved =
      !!this.current ||
      this.submitRequested ||
      !!this.state.files.length ||
      !equal(this.state.value, this.base.value);
    this.listeners.forEach((notify) => notify());
  }
  private clearTimers() {
    clearTimeout(this.timer);
    clearTimeout(this.maxTimer);
    this.timer = undefined;
    this.maxTimer = undefined;
  }
  dispose = () => {
    this.disposed = true;
    this.clearTimers();
    this.listeners.clear();
  };
  compose = (active: boolean) => {
    this.composing = active;
    if (active) this.clearTimers();
    else void this.flush();
  };
  attach = (files: File[]) => {
    if (!this.state.blocked) this.update({ files });
  };
  edit = (value: A, immediate = false) => {
    if (this.state.blocked || this.disposed || !this.base.editable) return;
    this.update({ value });
    if (this.state.other || this.current) return;
    this.update({ phase: 'dirty', details: '' });
    if (this.composing) return;
    if (immediate) {
      void this.flush();
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(this.flush, 300);
    this.maxTimer ??= setTimeout(this.flush, 650);
  };
  synchronize = (next: Snapshot<A>) => {
    if (this.disposed || next.version < this.base.version) return;
    // A suspended step removes the input before the browser can deliver compositionend.
    if (!next.editable) this.composing = false;
    if (this.current) {
      if (!this.waiting || next.version >= this.waiting.version) this.waiting = next;
      return;
    }
    const known = this.state.other ?? this.base;
    if (
      next.version < known.version ||
      (next.version === known.version && next.editable === known.editable)
    )
      return;
    if (this.state.unsaved) {
      this.submitRequested = false;
      this.clearTimers();
      this.update({ phase: 'conflict', other: next, blocked: !next.editable });
    } else this.load(next);
  };
  private load(snapshot: Snapshot<A>) {
    this.base = snapshot;
    this.update({
      phase: snapshot.editable ? 'clean' : 'closed',
      other: null,
      details: '',
      value: snapshot.value,
      blocked: !snapshot.editable,
      files: [],
    });
  }
  resolve = (mine: boolean) => {
    const other = this.state.other;
    if (!other || (mine && !other.editable)) return;
    if (!mine) {
      this.load(other);
      return;
    }
    this.base = other;
    this.update({ phase: 'dirty', details: '', other: null, blocked: false });
    void this.flush();
  };
  confirmedVersion = async () => {
    await this.flush();
    if (
      this.disposed ||
      this.current ||
      this.submitRequested ||
      this.state.other ||
      !this.base.editable ||
      !equal(this.state.value, this.base.value)
    ) {
      throw new RequestError(422, 'draft.pending', tr('Дождитесь сохранения ответа.'));
    }
    return this.base.version;
  };
  submit = () => {
    if (
      this.submitRequested ||
      this.state.blocked ||
      this.state.other ||
      !this.base.editable ||
      this.disposed
    )
      return this.inFlight;
    this.submitRequested = true;
    this.update({ blocked: true });
    return this.flush();
  };
  flush = () => {
    if (this.inFlight) return this.inFlight;
    if (this.disposed || this.composing || this.state.other || !this.base.editable || this.current)
      return;
    this.clearTimers();
    this.inFlight = this.drain().finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  };
  private async drain() {
    while (!this.disposed && !this.composing && !this.state.other && this.base.editable) {
      const changed = !equal(this.base.value, this.state.value);
      if (!changed && !this.submitRequested && !this.current) {
        this.update({ phase: 'clean', details: '', blocked: false });
        return;
      }
      if (!navigator.onLine) {
        this.update({ phase: 'offline', details: tr('Ответ остался в этой вкладке.') });
        return;
      }
      const kind = changed ? 'draft' : 'attempt';
      this.current ??= {
        kind,
        version: this.base.version,
        value: this.state.value,
        key: crypto.randomUUID(),
        files: kind === 'draft' ? [] : this.state.files,
      };
      const command = this.current;
      this.update({ phase: command.kind === 'attempt' ? 'sending' : 'saving', details: '' });
      try {
        const result = await this.io.write(command);
        if (this.disposed) return;
        this.commit(command, result.version, result.editable, result.correct);
      } catch (error) {
        if (!this.disposed) await this.fail(error);
        if (!this.current && this.state.phase === 'dirty') continue;
        return;
      }
    }
  }
  private commit(command: Command<A>, version: number, editable: boolean, correct?: boolean | null) {
    this.current = undefined;
    this.retries = 0;
    const attempt = command.kind === 'attempt';
    if (attempt) this.submitRequested = false;
    this.base = { version, value: command.value, editable, receipts: [] };
    // A recovered submission only consumed the files present when it was sent.
    const files = attempt && this.state.files === command.files ? [] : this.state.files;
    const dirty = !equal(this.state.value, command.value);
    const conflict = !editable && (dirty || files.length > 0);
    this.update({
      phase: conflict ? 'conflict' : editable ? (dirty ? 'dirty' : 'clean') : 'closed',
      other: conflict ? this.base : null,
      blocked: !editable || this.submitRequested,
      details: '',
      files,
    });
    const incoming = this.waiting;
    this.waiting = undefined;
    if (incoming) this.synchronize(incoming);
    this.io.saved(attempt, correct);
  }
  private async fail(error: unknown) {
    if (error instanceof RequestError && !error.uncertain) {
      this.current = undefined;
      this.submitRequested = false;
      if (error.denied) {
        this.io.denied();
        return;
      }
      this.update({ phase: 'error', blocked: false, details: message(error) });
      if (error.status === 409) {
        this.update({ blocked: true });
        await this.reconcile();
      }
      return;
    }
    this.retryAt = Date.now() + (error instanceof RequestError ? error.retryAfter : 0);
    this.update({
      phase: navigator.onLine ? 'unknown' : 'offline',
      details: message(error),
      blocked: this.submitRequested && this.current?.kind === 'draft',
    });
    await this.reconcile();
    if (this.current?.kind === 'draft' && this.retries < 3 && !this.disposed) {
      const wait = Math.max(this.retryAt - Date.now(), 1000 * 2 ** this.retries++);
      this.timer = setTimeout(() => void this.retry(), wait);
    }
  }
  private async reconcile() {
    if (!navigator.onLine || this.disposed) return false;
    try {
      const latest = await this.io.check();
      if (this.disposed) return false;
      if (this.current?.kind === 'attempt' && latest.receipts.includes(this.current.key)) {
        const ownVersion = this.current.version + 1;
        this.commit(this.current, ownVersion, latest.editable);
        if (!this.state.unsaved) this.load(latest);
        else if (latest.version > ownVersion || !latest.editable)
          this.update({ other: latest, phase: 'conflict', blocked: !latest.editable });
      } else if (!this.current && !this.submitRequested) {
        this.update({ other: latest, phase: 'conflict', blocked: !latest.editable });
      } else this.synchronize(latest);
      return true;
    } catch (error) {
      if (error instanceof RequestError && error.denied) this.io.denied();
      return false;
    }
  }
  retry = async (manual = true) => {
    if (this.inFlight || this.disposed || this.state.other) return;
    this.clearTimers();
    if (this.retryAt > Date.now()) {
      this.timer = setTimeout(() => void this.retry(), this.retryAt - Date.now());
      return;
    }
    this.inFlight = (async () => {
      if ((this.current || this.state.blocked) && !(await this.reconcile())) return;
      if (!manual && this.current?.kind === 'attempt') return;
      if (!this.state.other) await this.drain();
    })().finally(() => {
      this.inFlight = undefined;
    });
    await this.inFlight;
  };
}
