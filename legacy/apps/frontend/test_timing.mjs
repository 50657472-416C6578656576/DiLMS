import assert from "node:assert/strict";
import test from "node:test";
import {
  elapsed,
  minutes,
  readClock,
  reset,
  toggle,
} from "./src/timing/clock.ts";
import {
  accepted,
  autosave,
  begin,
  conflict,
  edit,
  editor,
  failed,
  keepLocal,
  patch,
  receive,
  roomSnapshot,
} from "./src/timing/notes.ts";

const lesson = (note_version = 0, fields = {}) =>
  roomSnapshot({
    material_id: 17,
    note_version,
    summary: "",
    profile_progress: { continuation: "Unit 1", revision: "" },
    ...fields,
  });
const profile = (version, notes) => ({ version, values: { notes } });

test("timer survives sleep, reload and pause without rounding away short runs", () => {
  const running = toggle(reset, 1000);
  const resumed = readClock(JSON.stringify(running));
  assert.equal(elapsed(resumed, 3_601_001), 3_600_001);
  const paused = toggle(resumed, 3_601_999);
  assert.equal(
    elapsed(readClock(JSON.stringify(paused)), 9_000_000),
    3_600_999,
  );
  assert.equal(elapsed(toggle(paused, 10_000_000), 10_000_001), 3_601_000);
  assert.equal(elapsed(running, 800), 0);
  assert.equal(minutes(0), "00:00");
  assert.equal(minutes(3601), "60:01");
  assert.equal(minutes(7200), "120:00");
  for (const data of [
    null,
    "{",
    "null",
    "{}",
    '{"started":0,"accumulated":-1}',
    '{"started":"x","accumulated":0}',
  ])
    assert.deepEqual(readClock(data), reset);
});

test("one POST per editor, latest keystrokes land on the acknowledged note version", () => {
  let state = begin(edit(editor(lesson()), "summary", "First"));
  const request = state.sending;
  state = edit(state, "private_note", "Private");
  state = edit(state, "summary", "First draft");
  assert.equal(begin(state).sending, request);
  assert.deepEqual(request.patch, { summary: "First" });
  state = accepted(state, lesson(1, { summary: "First" }));
  state = receive(state, lesson()); // a pre-write snapshot arrives late
  assert.deepEqual(begin(state).sending.patch, {
    summary: "First draft",
    private_note: "Private",
  });
  assert.equal(begin(state).sending.base.version, 1);
  state = accepted(
    begin(state),
    lesson(2, { summary: "First draft", private_note: "Private" }),
  );
  assert.deepEqual(patch(state), {});
  assert.equal(state.saved, true);
});

test("undoing a pending change sends a clearing patch, even after a lost response", () => {
  let state = begin(edit(editor(lesson()), "private_note", "Temporary"));
  state = edit(state, "private_note", "");
  const committed = lesson(1, { private_note: "Temporary" });
  assert.deepEqual(patch(accepted(state, committed)), { private_note: "" });
  state = failed(state, "Offline", true);
  assert.deepEqual(patch(state), { private_note: "" });
  assert.equal(state.error, "Offline");
  state = receive(state, committed);
  assert.equal(conflict(state), undefined);
  assert.deepEqual(begin(state).sending, {
    base: committed,
    patch: { private_note: "" },
  });
});

test("a confirmed retry preserves a trailing space for continued typing", () => {
  let state = begin(edit(editor(profile(5, "")), "notes", "A word "));
  state = failed(state, "Offline", true);
  assert.equal(state.retry, true);
  assert.deepEqual(begin(state).sending.patch, { notes: "A word " });
  state = receive(state, profile(6, "A word"));
  assert.equal(state.text.notes, "A word ");
  assert.equal(state.saved, true);
  assert.equal(state.error, undefined);
  assert.deepEqual(patch(state), {});
});

test("a lost response cannot be mistaken for an unrelated tab's write", () => {
  let state = begin(edit(editor(lesson()), "summary", "First"));
  state = edit(state, "summary", "Latest");
  state = failed(state, "Offline", true);
  state = receive(state, lesson(1, { summary: "Elsewhere" }));
  assert.equal(conflict(state), "text");
  assert.equal(begin(state).sending, undefined);
  assert.equal(state.text.summary, "Latest");
  state = keepLocal(state);
  assert.equal(state.manual, true);
  assert.equal(autosave(state).sending, undefined);
  assert.equal(begin(state).sending.base.version, 1);
  assert.deepEqual(begin(state).sending.patch, { summary: "Latest" });
});

test("an earlier success cannot hide a newer external note or a moved topic", () => {
  let state = begin(edit(editor(lesson()), "summary", "First"));
  state = edit(state, "private_note", "Here");
  const remote = lesson(2, { summary: "Elsewhere" });
  state = receive(state, remote);
  state = accepted(state, lesson(1, { summary: "First" }));
  assert.equal(conflict(state), "text");
  assert.equal(state.remote, remote);
  assert.deepEqual(patch(keepLocal(state)), { private_note: "Here" });
  state = receive(state, lesson(0, { material_id: 42 }));
  assert.equal(conflict(state), "material");
  assert.equal(keepLocal(state), state);
  assert.equal(begin(state).sending, undefined);
});

test("profile progress changed while an unrelated note was in flight", () => {
  let state = begin(edit(editor(lesson()), "summary", "New"));
  state = edit(state, "continuation", "Unit 2");
  const remote = lesson(1, {
    summary: "New",
    profile_progress: { continuation: "Unit 3", revision: "" },
  });
  state = accepted(state, remote);
  assert.equal(conflict(state), "progress");
  assert.equal(begin(state).sending, undefined);
  const confirmed = begin(keepLocal(state)).sending;
  assert.equal(confirmed.base.progress.continuation, "Unit 3");
  assert.deepEqual(confirmed.patch, { continuation: "Unit 2" });
});

test("own progress update forms the base of queued work", () => {
  let state = begin(edit(editor(lesson()), "continuation", "Unit 2"));
  state = edit(state, "continuation", "Unit 2 plus homework");
  state = accepted(
    state,
    lesson(1, {
      continuation: "Unit 2",
      profile_progress: { continuation: "Unit 2", revision: "" },
    }),
  );
  assert.equal(conflict(state), undefined);
  const next = begin(state).sending;
  assert.equal(next.base.progress.continuation, "Unit 2");
  assert.deepEqual(next.patch, { continuation: "Unit 2 plus homework" });
});

test("profile fields tolerate unrelated changes and keep both texts for a true conflict", () => {
  let state = edit(editor(profile(1, "Previous")), "notes", "Mine");
  state = receive(state, profile(2, "Previous"));
  assert.equal(conflict(state), undefined);
  state = begin(state);
  state = receive(state, profile(3, "Theirs"));
  state = failed(state, "409", false);
  assert.equal(conflict(state), "text");
  assert.equal(state.text.notes, "Mine");
  assert.equal(state.remote.values.notes, "Theirs");
  assert.equal(begin(state).sending, undefined);
  state = keepLocal(state);
  assert.equal(state.manual, true);
  assert.equal(autosave(state).sending, undefined);
  assert.equal(begin(state).sending.base.values.notes, "Theirs");
  assert.equal(begin(state).sending.patch.notes, "Mine");
});
