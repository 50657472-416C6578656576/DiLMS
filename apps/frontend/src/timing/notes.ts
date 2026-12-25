import type { Room } from "../types";

export type Text = Record<string, string>;
export type Snapshot = {
  values: Text;
  version: number;
  material?: number;
  progress?: Text;
};
export type Write = { base: Snapshot; patch: Text };
export type Editor = {
  base: Snapshot;
  remote: Snapshot;
  text: Text;
  sending?: Write;
  uncertain?: Text;
  error?: string;
  retry?: boolean;
  manual?: boolean;
  saved?: boolean;
};

export function roomSnapshot(room: Room): Snapshot {
  return {
    version: room.note_version,
    material: room.material_id,
    progress: room.profile_progress,
    values: {
      summary: room.summary,
      private_note: room.private_note ?? "",
      continuation: room.continuation ?? "",
      revision: room.revision ?? "",
    },
  };
}

export function editor(remote: Snapshot): Editor {
  return { base: remote, remote, text: {} };
}

// Keep the raw input (including a trailing space) under the cursor. Only send
// changed fields, comparing them the same way as Django's trimmed values.
export function patch({ base, text, uncertain }: Editor): Text {
  return Object.fromEntries(
    Object.entries(text).filter(
      ([key, value]) =>
        value.trim() !== base.values[key] || uncertain?.[key] !== undefined,
    ),
  );
}

export function conflict(state: Editor) {
  const { base, remote, sending } = state;
  if (sending) return;
  const keys = Object.keys(patch(state));
  if (!keys.length) return;
  if (base.material !== remote.material) return "material";
  if (
    keys.some(
      (key) =>
        base.progress?.[key] !== remote.progress?.[key] &&
        state.text[key].trim() !== remote.progress?.[key] &&
        state.text[key].trim() !== remote.values[key],
    )
  )
    return "progress";
  // A lesson versions all its notes together. Profile fields use independent
  // compare-and-set operations, even when the profile's version has changed.
  if (
    base.material !== undefined
      ? base.version !== remote.version
      : keys.some((key) => base.values[key] !== remote.values[key])
  )
    return "text";
}

export function receive(state: Editor, remote: Snapshot): Editor {
  if (
    state.remote.material === remote.material &&
    remote.version < state.remote.version
  )
    return state;
  if (state.sending) return { ...state, remote };
  // The POST may have committed even though we lost its response. Only count
  // the exact next revision with the expected fields as that acknowledgement.
  const { base, uncertain } = state;
  if (
    uncertain &&
    base.material === remote.material &&
    remote.version === base.version + 1 &&
    Object.keys(base.values).every(
      (key) =>
        remote.values[key] === (uncertain[key]?.trim() ?? base.values[key]),
    )
  )
    return accepted({ ...state, sending: { base, patch: uncertain } }, remote);
  const keys = Object.keys(patch(state));
  if (
    keys.length &&
    (state.base.material !== remote.material ||
      (state.uncertain && state.base.version === remote.version) ||
      keys.some((key) => state.text[key].trim() !== remote.values[key]))
  )
    return { ...state, remote };

  const text = Object.fromEntries(
    Object.entries(state.text).filter(
      ([key, value]) =>
        value !== remote.values[key] && value.trim() === remote.values[key],
    ),
  );
  return {
    ...editor(remote),
    text,
    saved:
      !!keys.length ||
      (state.saved &&
        state.base.material === remote.material &&
        state.base.version === remote.version),
  };
}

export function edit(state: Editor, key: string, value: string): Editor {
  return receive(
    { ...state, text: { ...state.text, [key]: value }, saved: false },
    state.remote,
  );
}

export function keepLocal(state: Editor): Editor {
  if (state.sending || state.base.material !== state.remote.material)
    return state;
  return { ...editor(state.remote), text: patch(state), manual: true };
}

// A queued timeout or reconnect must respect a just-resolved conflict, too.
export function autosave(state: Editor): Editor {
  if (state.manual || (state.error && !state.retry)) return state;
  return begin(state);
}

export function begin(state: Editor): Editor {
  if (state.sending || conflict(state)) return state;
  const changes = patch(state);
  if (!Object.keys(changes).length) return state;
  return {
    ...state,
    sending: { base: state.base, patch: changes },
    error: undefined,
    retry: false,
    manual: false,
  };
}

export function accepted(state: Editor, result: Snapshot): Editor {
  const sent = state.sending;
  if (!sent) return state;
  const base = { ...result };
  // Editing "what to review" during a slow save of the summary must not
  // implicitly accept a concurrent change to that field on the profile.
  if (result.progress && sent.base.progress) {
    base.progress = { ...result.progress };
    for (const key of Object.keys(result.progress)) {
      if (
        state.text[key] !== undefined &&
        state.text[key].trim() !== result.values[key] &&
        sent.patch[key]?.trim() !== result.progress[key]
      )
        base.progress[key] = sent.base.progress[key];
    }
  }
  const remote =
    state.remote.material !== result.material ||
    state.remote.version > result.version
      ? state.remote
      : result;
  return receive({ base, remote, text: state.text, saved: true }, remote);
}

export function failed(state: Editor, error: string, retry: boolean): Editor {
  // A network failure may have happened after the commit. Even if the user
  // undid a change in flight we still need confirmation of the final value.
  return receive(
    {
      ...state,
      uncertain: retry ? state.sending?.patch : state.uncertain,
      sending: undefined,
      error,
      retry,
    },
    state.remote,
  );
}
