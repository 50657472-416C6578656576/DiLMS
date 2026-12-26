import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { createLexicon, search } from "./src/vocabulary/lexicon.ts";
import {
  speakEnglish,
  stopPronunciation,
} from "./src/vocabulary/pronunciation.ts";

test("local results are shared only within this dictionary and never trigger external fallback", async () => {
  const calls = [];
  const request = async (path, body) => {
    calls.push([path, body]);
    return {
      entries: body.external
        ? [{ term: body.term, definition: "A test entry." }]
        : [],
    };
  };
  const lookup = createLexicon(request);
  assert.deepEqual(calls, []);
  const first = lookup.local("catch up");
  const second = lookup.local("CATCH UP");
  assert.equal(first, second);
  assert.deepEqual(await first, []);
  assert.deepEqual(await lookup.local("catch up"), []);
  assert.deepEqual(calls, [["lexicon/lookup", { term: "catch up" }]]);
  const external = await lookup.external("catch up");
  assert.equal(external[0].definition, "A test entry.");
  assert.deepEqual(calls[1], [
    "lexicon/lookup",
    { term: "catch up", external: true },
  ]);
  assert.deepEqual(await lookup.local("catch up"), []);
  await createLexicon(request).local("catch up");
  assert.equal(calls.length, 3);
});

test("local and external errors are independent and a failure can be retried", async () => {
  let tries = 0;
  const lookup = createLexicon(async (_, body) => {
    if (body.external) throw new Error("offline");
    if (!tries++) throw new Error("busy");
    return { entries: [{ term: body.term, translation: "привет" }] };
  });
  await assert.rejects(lookup.local("hello"), /busy/);
  const local = await lookup.local("hello");
  await assert.rejects(lookup.external("hello"), /offline/);
  assert.equal(await lookup.local("hello"), local);
  assert.equal(tries, 2);
});

test("discarded input cancels the debounce and a late response cannot replace newer suggestions", async () => {
  const calls = [];
  const shown = [];
  let resolveFirst;
  const started = new Promise((resolve) => {
    resolveFirst = resolve;
  });
  let finish;
  const lookup = async (term) => {
    calls.push(term);
    if (term === "cat")
      return new Promise((resolve) => {
        finish = resolve;
        resolveFirst();
      });
    return [{ term }];
  };
  search(lookup, "ca", 400, (result) => shown.push(result))();
  const cancel = search(lookup, "cat", 0, (result) => shown.push(result));
  await started;
  cancel();
  await new Promise((resolve) =>
    search(lookup, "catch up", 0, (result) => {
      shown.push(result);
      resolve();
    }),
  );
  finish([{ term: "cat" }]);
  await flush();
  assert.deepEqual(calls, ["cat", "catch up"]);
  assert.deepEqual(shown, [[{ term: "catch up" }]]);
});

function speech(t) {
  function mock(name, value) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  const state = {
    voices: [
      { lang: "en-GB", localService: false },
      { lang: "ru-RU", localService: true },
      { lang: "en-US", localService: true },
    ],
    spoken: [],
    errors: [],
    releases: 0,
    stops: 0,
    claim: async () => () => state.releases++,
  };
  const synth = new EventTarget();
  synth.getVoices = () => state.voices;
  synth.speak = (utterance) => state.spoken.push(utterance);
  synth.cancel = () => state.stops++;
  mock("window", Object.assign(new EventTarget(), { speechSynthesis: synth }));
  mock("document", new EventTarget());
  mock("navigator", { locks: {} });
  mock(
    "SpeechSynthesisUtterance",
    class {
      constructor(text) {
        this.text = text;
      }
    },
  );
  t.after(stopPronunciation);
  state.start = (text = "take a break") =>
    speakEnglish(text, state.claim, (message) => state.errors.push(message));
  return state;
}

test("speech picks only an on-device English voice and releases the audio lease on completion", async (t) => {
  const state = speech(t);
  const stop = state.start();
  await flush();
  assert.equal(state.spoken.length, 1);
  const utterance = state.spoken[0];
  assert.equal(utterance.text, "take a break");
  assert.equal(utterance.voice, state.voices[2]);
  assert.equal(utterance.lang, "en-US");
  assert.equal(state.releases, 0);
  utterance.onend();
  stop();
  assert.deepEqual(state.errors, [""]);
  assert.equal(state.releases, 1);
  assert.equal(state.stops, 0);
});

test("no remote synthesis without a local English voice, even after deferred voice discovery", async (t) => {
  const state = speech(t);
  const remote = state.voices[0];
  state.voices = [];
  state.start();
  await flush();
  assert.equal(state.releases, 0);
  state.voices = [remote];
  window.speechSynthesis.dispatchEvent(new Event("voiceschanged"));
  assert.equal(state.spoken.length, 0);
  assert.match(state.errors[0], /английский голос/);
  assert.equal(state.releases, 1);
});

test("an active call or recording blocks speech, cancellation while acquiring the lease cannot play later", async (t) => {
  const state = speech(t);
  state.claim = async () => {
    throw new Error("busy");
  };
  state.start();
  await flush();
  assert.match(state.errors[0], /звонок/);
  let grant;
  state.claim = () =>
    new Promise((resolve) => {
      grant = resolve;
    });
  const cancel = state.start();
  cancel();
  grant(() => state.releases++);
  await flush();
  assert.equal(state.releases, 1);
  assert.equal(state.spoken.length, 0);
});

test("starting another word, hiding the page and synthesis errors each release exactly one lease", async (t) => {
  const state = speech(t);
  const stopFirst = state.start("quick");
  await flush();
  state.start("slow");
  await flush();
  stopFirst();
  assert.equal(state.stops, 1);
  assert.equal(state.spoken[0].onend, null);
  state.spoken[1].onerror();
  assert.equal(state.releases, 2);
  assert.match(state.errors[1], /озвучить/);
  state.start("fast");
  await flush();
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(state.releases, 3);
  assert.equal(state.stops, 2);
});

test("a missing speech engine leaves the dictionary usable", async (t) => {
  const state = speech(t);
  window.speechSynthesis = undefined;
  state.start();
  assert.match(state.errors[0], /недоступна/);
  assert.deepEqual(state.spoken, []);
  assert.equal(state.releases, 0);
});
