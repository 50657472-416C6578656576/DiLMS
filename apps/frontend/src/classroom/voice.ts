export const voiceFileMB = 32;
const rate = 16_000;

// Preview and upload always share this canonical PCM16 mono WAV.
export const voiceSeconds = (audio: Blob) => (audio.size - 44) / (2 * rate);

export function voiceClock(seconds: number) {
  const whole = Math.ceil(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function encodeVoice(
  buffer: AudioBuffer,
  recorded: boolean,
  minutes: number,
) {
  // Only the microphone can add a padded frame at its automatic stop.
  const limit = rate * minutes * 60;
  if (!recorded && buffer.length > limit)
    throw new Error(`Выберите аудиофайл длительностью до ${minutes} мин.`);
  const frames = Math.min(buffer.length, limit);
  if (!frames || !buffer.numberOfChannels || buffer.sampleRate !== rate)
    throw new Error("Не удалось прочитать запись. Попробуйте ещё раз.");

  const bytes = new ArrayBuffer(44 + 2 * frames);
  const wav = new DataView(bytes);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      wav.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, "RIFF");
  wav.setUint32(4, bytes.byteLength - 8, true);
  tag(8, "WAVEfmt ");
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, rate, true);
  wav.setUint32(28, rate * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  tag(36, "data");
  wav.setUint32(40, frames * 2, true);

  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i),
  );
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    const sample = Math.max(-1, Math.min(1, sum / channels.length));
    wav.setInt16(
      44 + 2 * i,
      Math.round(sample * (sample < 0 ? 32768 : 32767)),
      true,
    );
  }
  return new Blob([bytes], { type: "audio/wav" });
}

export async function prepareVoice(
  source: Blob,
  recorded: boolean,
  minutes: number,
) {
  if (!source.size) throw new Error("Запись пустая. Попробуйте ещё раз.");
  // Input formats vary in bitrate. The recorder is already bounded by time.
  if (!recorded && source.size > voiceFileMB * 1024 * 1024)
    throw new Error(`Выберите аудиофайл размером до ${voiceFileMB} МБ.`);
  let buffer: AudioBuffer;
  try {
    // decodeAudioData also resamples the complete clip to the context rate.
    const context = new OfflineAudioContext(1, 1, rate);
    buffer = await context.decodeAudioData(await source.arrayBuffer());
  } catch {
    throw new Error(
      "Не удалось прочитать аудио. Попробуйте записать ещё раз или выбрать WAV или MP3.",
    );
  }
  return encodeVoice(buffer, recorded, minutes);
}

export async function recordVoice(
  signal: AbortSignal,
  minutes: number,
  onStart: (stop: () => void) => void,
): Promise<Blob | undefined> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    // Permission might have been granted after cancellation or navigation.
    if (signal.aborted) return;
    // Let the browser select a supported container (including MP4 on Safari).
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
      release();
    };
    const timeout = setTimeout(stop, minutes * 60_000);
    signal.addEventListener("abort", stop);
    try {
      return await new Promise<Blob>((resolve, reject) => {
        recorder.ondataavailable = ({ data }) => chunks.push(data);
        recorder.onerror = () => reject(new Error("Recording failed"));
        recorder.onstop = () =>
          resolve(new Blob(chunks, { type: recorder.mimeType }));
        recorder.start();
        onStart(stop);
      });
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
    }
  } finally {
    release();
  }
}
