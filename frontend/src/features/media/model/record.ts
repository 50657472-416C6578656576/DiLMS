import { claimDevice, stop } from '../../../shared/lib/device';

export async function record(
  signal: AbortSignal,
  minutes: number,
  started: (finish: () => void) => void,
) {
  const unlock = await claimDevice();
  if (signal.aborted) {
    unlock();
    return;
  }
  // The permission prompt can stay open after cancellation. A late stream
  // belongs to this request only, even if a new recording has already started.
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let timer: number | undefined;
  function finish() {
    if (recorder?.state === 'recording') recorder.stop();
    stop(stream);
    stream = undefined;
  }
  function cancel() {
    finish();
    unlock();
  }
  signal.addEventListener('abort', cancel, { once: true });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (signal.aborted) return;
    const device = new MediaRecorder(stream);
    recorder = device;
    const chunks: Blob[] = [];
    return await new Promise<Blob>((resolve, reject) => {
      device.ondataavailable = ({ data }) => chunks.push(data);
      device.onerror = () => reject(new Error('Recording failed'));
      device.onstop = () => resolve(new Blob(chunks, { type: device.mimeType }));
      device.start();
      timer = window.setTimeout(finish, minutes * 60_000);
      started(finish);
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    finish();
    if (!signal.aborted) unlock();
  }
}
