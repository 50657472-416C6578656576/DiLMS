import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeVoice,
  prepareVoice,
  recordVoice,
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
  const file = await prepareVoice(new Blob(["local"]), false);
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

test("rejects long imports, empty clips, unsupported audio and large files before upload", async () => {
  const over = decoded(new Float32Array(16_000 * voiceSeconds + 1));
  assert.throws(() => encodeVoice(over, false), /до 2 минут/);
  assert.equal(encodeVoice(over, true).size, 3840044);
  assert.throws(() => encodeVoice(decoded([]), false), /прочитать/);
  await assert.rejects(prepareVoice(new Blob(), false), /пустая/);
  await assert.rejects(
    prepareVoice({ size: 10 * 1024 * 1024 + 1 }, false),
    /10 МБ/,
  );
  await assert.rejects(prepareVoice(new Blob(["invalid"]), false), /прочитать/);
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
  const recording = recordVoice(scope.signal, assert.fail);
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
    recordVoice(new AbortController().signal, assert.fail),
    /unavailable/,
  );
  assert.equal(track.live, false);
});

for (const reason of ["manual", "navigation", "timeout"]) {
  test(
    "stops the stream on " + reason + " and includes the final recorder data",
    async (t) => {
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
      const result = recordVoice(scope.signal, (stop) => {
        finish = stop;
      });
      await Promise.resolve();
      assert.equal(track.live, true);
      if (reason === "manual") finish();
      else if (reason === "navigation") scope.abort();
      else {
        t.mock.timers.tick(119999);
        assert.equal(track.live, true);
        t.mock.timers.tick(1);
      }
      assert.equal(track.live, false);
      const clip = await result;
      assert.equal(clip.type, "audio/mp4");
      assert.equal(await clip.text(), "firstlast");
    },
  );
}
