import { tr } from '../i18n';
import { RequestError } from '../api/client';
export function claimDevice() {
  const blocked = new RequestError(
    409,
    'device.busy',
    tr('Устройства заняты в другой вкладке или браузер не поддерживает блокировку.'),
  );
  if (!navigator.locks) return Promise.reject(blocked);
  return new Promise<() => void>((resolve, reject) => {
    void navigator.locks
      .request('dilms-media', { ifAvailable: true }, (lock) => {
        if (!lock) {
          reject(blocked);
          return;
        }
        return new Promise<void>((release) => resolve(release));
      })
      .catch(reject);
  });
}
export function stop(media?: MediaStream) {
  media?.getTracks().forEach((track) => track.stop());
}
