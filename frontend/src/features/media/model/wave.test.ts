import { afterEach, expect, it, vi } from 'vitest';
import { clock, toVoice, voiceDuration } from './wave';

afterEach(() => vi.unstubAllGlobals());

it('rejects oversized uploads before reading the audio', async () => {
  const source = new Blob();
  Object.defineProperty(source, 'size', { value: 32 * 1024 * 1024 + 1 });
  await expect(toVoice(source, 1, false)).rejects.toThrow('voice.size');
  await expect(toVoice(new Blob(), 1, false)).rejects.toThrow('voice.empty');
});

it('caps the recorder at the configured sample count but never silently cuts an uploaded file', async () => {
  const source = new Blob(['test']);
  source.arrayBuffer = async () => new ArrayBuffer(4);
  const frames = 60 * 16000;
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      constructor(
        _channels: number,
        public length: number,
      ) {}
      async decodeAudioData() {
        return { length: frames + 1 };
      }
      createBufferSource() {
        return { connect() {}, start() {} };
      }
      async startRendering() {
        return { getChannelData: () => new Float32Array(this.length) };
      }
    },
  );
  await expect(toVoice(source, 1, false)).rejects.toThrow('voice.length');
  const clip = await toVoice(source, 1, true);
  expect(clip.type).toBe('audio/wav');
  expect(clip.size).toBe(44 + 2 * frames);
  expect(voiceDuration(clip)).toBe(60);
  expect(clock(voiceDuration(clip))).toBe('1:00');
  const uploaded = await toVoice(source, 2, false);
  expect(uploaded.size).toBe(clip.size + 2);
});
