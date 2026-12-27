import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeVoice,
  prepareVoice,
  recordVoice,
  voiceClock,
  voiceFileMB,
  voiceSeconds,
} from "./src/classroom/voice.ts";

function decoded(...channels) {
  return {
    numberOfChannels: channels.length,
    sampleRate: 16_000,
    length: channels[0].length,
    getChannelData: (index) => channels[index],
  };
}

function mockGlobal(t, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  });
}

test("stereo preview uses the same canonical PCM16 bytes sent to Django", async (t) => {
  mockGlobal(
    t,
    "OfflineAudioContext",
    class {
      constructor(...params) {
        assert.deepEqual(params, [1, 1, 16000]);
      }
      async decodeAudioData(bytes) {
        assert.ok(bytes.byteLength);
        return decoded([-2, 1, 1, 0], [-1, -1, 1, 1]);
      }
    },
  );
  const file = await prepareVoice(new Blob(["local"]), false, 10);
  assert.equal(file.type, "audio/wav");
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.length, 52);
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.readUInt32LE(4), 44);
  assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(bytes.readUInt32LE(16), 16);
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert.equal(bytes.readUInt32LE(28), 32000);
  assert.equal(bytes.readUInt16LE(32), 2);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString("ascii", 36, 40), "data");
  assert.equal(bytes.readUInt32LE(40), 8);
  assert.deepEqual(
    [44, 46, 48, 50].map((i) => bytes.readInt16LE(i)),
    [-32768, 0, 32767, 16384],
  );
});

test("imports are never trimmed and microphone padding stops at the teacher's limit", () => {
  for (const minutes of [1, 3, 10]) {
    const frames = 16_000 * 60 * minutes;
    const over = decoded(new Float32Array(frames + 1));
    assert.throws(
      () => encodeVoice(over, false, minutes),
      new RegExp(`до ${minutes} мин`),
    );
    const clip = encodeVoice(over, true, minutes);
    assert.equal(clip.size, 44 + 2 * frames);
    assert.equal(voiceSeconds(clip), minutes * 60);
    assert.equal(voiceClock(voiceSeconds(clip)), `${minutes}:00`);
  }
  assert.equal(voiceClock(0), "0:00");
  assert.equal(voiceClock(59), "0:59");
  assert.equal(voiceClock(60.01), "1:01");
});

test("ten minutes of WAV or recorder data can exceed the old 10 MB limit", async (t) => {
  const buffer = decoded(new Float32Array(16_000 * 600));
  mockGlobal(
    t,
    "OfflineAudioContext",
    class {
      async decodeAudioData() {
        return buffer;
      }
    },
  );
  const source = {
    size: 19_200_044,
    arrayBuffer: async () => new ArrayBuffer(1),
  };
  assert.equal((await prepareVoice(source, false, 10)).size, source.size);
  assert.equal(
    (await prepareVoice({ ...source, size: 40 * 1024 * 1024 }, true, 10)).size,
    source.size,
  );
  await assert.rejects(prepareVoice(source, false, 9), /до 9 мин/);
});

test("rejects empty clips, unsupported audio and large imports before upload", async () => {
  assert.throws(() => encodeVoice(decoded([]), false, 1), /прочитать/);
  await assert.rejects(prepareVoice(new Blob(), false, 1), /пустая/);
  await assert.rejects(
    prepareVoice({ size: voiceFileMB * 1024 * 1024 + 1 }, false, 10),
    new RegExp(`${voiceFileMB} МБ`),
  );
  await assert.rejects(
    prepareVoice(new Blob(["invalid"]), false, 1),
    /прочитать/,
  );
});

function microphone(t) {
  const track = {
    live: true,
    stop() {
      this.live = false;
    },
  };
  const stream = { getTracks: () => [track] };
  mockGlobal(t, "navigator", {
    mediaDevices: {
      async getUserMedia(constraints) {
        assert.deepEqual(constraints, { audio: true });
        return stream;
      },
    },
  });
  return track;
}

test("leaving while permission is pending releases the late microphone without starting", async (t) => {
  const track = microphone(t);
  const scope = new AbortController();
  const recording = recordVoice(scope.signal, 10, assert.fail);
  scope.abort();
  assert.equal(await recording, undefined);
  assert.equal(track.live, false);
});

test("failure to construct or start a recorder never leaves a live track", async (t) => {
  const track = microphone(t);
  mockGlobal(
    t,
    "MediaRecorder",
    class {
      start() {
        throw new Error("unavailable");
      }
    },
  );
  await assert.rejects(
    recordVoice(new AbortController().signal, 10, assert.fail),
    /unavailable/,
  );
  assert.equal(track.live, false);
});

for (const [reason, minutes] of [
  ["manual", 2],
  ["navigation", 5],
  ["timeout", 1],
  ["timeout", 10],
]) {
  test(`stops the stream on ${reason} with a ${minutes} min limit and includes the final recorder data`, async (t) => {
    const track = microphone(t);
    const scope = new AbortController();
    mockGlobal(
      t,
      "MediaRecorder",
      class {
        mimeType = "audio/mp4";
        start() {
          this.state = "recording";
          this.ondataavailable({ data: new Blob(["first"]) });
        }
        stop() {
          this.state = "inactive";
          this.ondataavailable({ data: new Blob(["last"]) });
          this.onstop();
        }
      },
    );
    let finish;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const result = recordVoice(scope.signal, minutes, (stop) => {
      finish = stop;
    });
    await Promise.resolve();
    assert.equal(track.live, true);
    if (reason === "manual") finish();
    else if (reason === "navigation") scope.abort();
    else {
      t.mock.timers.tick(minutes * 60_000 - 1);
      assert.equal(track.live, true);
      t.mock.timers.tick(1);
    }
    assert.equal(track.live, false);
    const clip = await result;
    assert.equal(clip.type, "audio/mp4");
    assert.equal(await clip.text(), "firstlast");
  });
}
