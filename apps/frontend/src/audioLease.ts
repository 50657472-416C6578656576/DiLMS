// Distributed within this browser profile, including other tabs of the studio.
// Never queue for permission: an old click must not start a later microphone session.
export class AudioBusy extends Error {}

export function claimAudio(kind: "voice" | "call"): Promise<() => void> {
  const hint =
    kind === "call"
      ? "Завершите запись, прослушивание или другой звонок и повторите вход."
      : "Для приватности записи сначала завершите звонок или прослушивание в других окнах студии.";
  if (!navigator.locks) {
    return Promise.reject(
      new AudioBusy(
        "Для безопасного доступа к микрофону нужен современный браузер и защищённое соединение.",
      ),
    );
  }
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request("dilms-audio", { ifAvailable: true }, (lock) => {
        if (!lock) {
          reject(new AudioBusy(hint));
          return;
        }
        return new Promise<void>((release) => resolve(release));
      })
      .catch(() =>
        reject(new AudioBusy("Браузер не разрешил зарезервировать микрофон.")),
      );
  });
}
