export function wav(samples: Float32Array) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const data = new DataView(buffer);
  const ascii = (offset: number, value: string) =>
    Array.from(value).forEach((letter, i) => data.setUint8(offset + i, letter.charCodeAt(0)));
  ascii(0, 'RIFF');
  data.setUint32(4, buffer.byteLength - 8, true);
  ascii(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, 16000, true);
  data.setUint32(28, 32000, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  ascii(36, 'data');
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) =>
    data.setInt16(
      44 + 2 * i,
      Math.round(Math.max(-1, Math.min(1, value)) * (value < 0 ? 32768 : 32767)),
      true,
    ),
  );
  return new File([buffer], 'answer.wav', { type: 'audio/wav' });
}

export async function toVoice(source: Blob) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const sound = await context.decodeAudioData(await source.arrayBuffer());
  if (sound.duration > 600) throw Error('voice.length');
  const render = new OfflineAudioContext(1, sound.length, 16000);
  const track = render.createBufferSource();
  track.buffer = sound;
  track.connect(render.destination);
  track.start();
  return wav((await render.startRendering()).getChannelData(0));
}
