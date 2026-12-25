import { api, ApiError } from "../api";
import { AudioBusy, claimAudio } from "../audioLease";
import { Peer, type Signal, type Tracks } from "./peer";

export type Room = { lid: number; epoch: number; teacher: boolean };
type MediaState = {
  mic: boolean;
  camera: boolean;
  screen: boolean;
  sound: boolean;
};
type Device = "mic" | "camera" | "screen";
export type View = {
  status: string;
  local?: MediaStream;
  remote?: MediaStream;
  sound?: MediaStream;
  own?: MediaState;
  other?: MediaState;
  pending?: Device;
  warning?: string;
};
type Message =
  | { type: "ping" }
  | { type: "ready" }
  | { type: "peer"; peer: string | null }
  | ({ peer: string } & (Signal | ({ type: "media" } & MediaState)));

const networkError = "Связь прервалась. Проверьте сеть и подключитесь снова.";
const stop = (stream?: MediaStream) =>
  stream?.getTracks().forEach((track) => track.stop());
const videoOptions = {
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 24 },
};

export class CallSession {
  private ws?: WebSocket;
  private peer?: Peer;
  private ended = false;
  private release?: () => void;
  private mic?: MediaStreamTrack;
  private camera?: MediaStreamTrack;
  private screen?: MediaStream;
  private timer?: number;
  private pending = false;
  private waiting: string;

  constructor(
    private room: Room,
    private update: (patch: Partial<View>) => void,
    private done: (error?: string) => void,
  ) {
    this.waiting = room.teacher ? "Ждём ученика" : "Ждём преподавателя";
  }

  async enter(withMedia: boolean) {
    try {
      if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) {
        this.close(
          "Для звонка нужен современный браузер с доступом к устройствам по HTTPS.",
        );
        return;
      }
      const release = await claimAudio("call");
      if (this.ended) return release();
      this.release = release;
      if (withMedia) {
        await this.acquire();
        if (this.ended) return;
        this.changed();
      }
      this.update({ status: "Подключаемся…" });
      this.watch();
      const { ticket, config } = await api<{
        ticket: string;
        config: RTCConfiguration;
      }>(`room/${this.room.lid}/call/join`, { epoch: this.room.epoch });
      if (this.ended) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = (this.ws = new WebSocket(
        `${protocol}//${location.host}/ws/call/${this.room.lid}/`,
      ));
      ws.onopen = () => this.send({ ticket });
      ws.onclose = ({ code }) =>
        this.close(
          code === 4403
            ? "Доступ к звонку завершён. Обновите урок."
            : networkError,
        );
      ws.onmessage = ({ data }) => {
        if (this.ended) return;
        try {
          this.receive(JSON.parse(data), config);
        } catch {
          this.close(networkError);
        }
      };
    } catch (error) {
      this.close(
        error instanceof AudioBusy || error instanceof ApiError
          ? error.message
          : error instanceof DOMException
            ? "Не удалось включить камеру и микрофон. Проверьте разрешения браузера или войдите без них."
            : networkError,
      );
    }
  }

  private watch() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.close(networkError), 20000);
  }

  private send(message: object) {
    if (this.ended) return;
    if (this.ws?.readyState !== WebSocket.OPEN) return this.close(networkError);
    this.ws.send(JSON.stringify(message));
  }

  private receive(message: Message, config: RTCConfiguration) {
    if (message.type === "ping") {
      this.watch();
      this.send({ type: "pong" });
    } else if (message.type === "ready") {
      this.watch();
      this.update({ status: this.waiting, own: this.media() });
    } else if (message.type === "peer") {
      this.peer?.close();
      this.peer = undefined;
      const id = message.peer;
      this.update({
        status: id ? "Устанавливаем связь…" : this.waiting,
        other: undefined,
        remote: undefined,
        sound: undefined,
      });
      if (!id) return;
      this.peer = new Peer(
        id,
        this.room.teacher,
        config,
        () => this.tracks(),
        (signal) => this.send({ ...signal, peer: id }),
        (status) => this.update({ status }),
        (remote, sound) => this.update({ remote, sound }),
        () =>
          this.close(
            "Не удалось установить медиасвязь. Проверьте сеть и повторите вход.",
          ),
      );
      this.send({ type: "media", peer: id, ...this.media() });
    } else if (this.peer && message.peer === this.peer.id) {
      if (message.type === "media") this.update({ other: message });
      else this.peer.receive(message);
    }
  }

  private tracks(): Tracks {
    return [
      this.mic ?? null,
      this.screen?.getVideoTracks()[0] ?? this.camera ?? null,
      this.screen
        ?.getAudioTracks()
        .find((track) => track.readyState === "live") ?? null,
    ];
  }

  private media(): MediaState {
    return {
      mic: !!this.mic,
      camera: !!this.camera && !this.screen,
      screen: !!this.screen,
      sound: !!this.tracks()[2],
    };
  }

  private changed() {
    if (this.ended) return;
    if (this.camera) this.camera.enabled = !this.screen;
    const [, video] = this.tracks();
    this.update({
      own: this.media(),
      local: video ? new MediaStream([video]) : undefined,
    });
    for (const key of ["mic", "camera"] as const) {
      const track = this[key];
      if (track)
        track.onended = () => {
          if (this[key] !== track || this.ended) return;
          this[key] = undefined;
          this.changed();
        };
    }
    if (this.peer) {
      this.peer.replace();
      this.send({ type: "media", peer: this.peer.id, ...this.media() });
    }
  }

  private endScreen() {
    stop(this.screen);
    this.screen = undefined;
    this.changed();
  }

  private async acquire(key?: "mic" | "camera") {
    const audio = key !== "camera";
    const video = key !== "mic";
    const stream = await navigator.mediaDevices.getUserMedia({
      audio,
      video: video && videoOptions,
    });
    if (this.ended) return stop(stream);
    const mic = audio ? stream.getAudioTracks()[0] : undefined;
    const camera = video ? stream.getVideoTracks()[0] : undefined;
    if (
      (audio && mic?.readyState !== "live") ||
      (video && camera?.readyState !== "live")
    ) {
      stop(stream);
      throw new DOMException();
    }
    for (const track of stream.getTracks()) {
      if (track !== mic && track !== camera) track.stop();
    }
    if (mic) this.mic = mic;
    if (camera) this.camera = camera;
  }

  async toggle(key: Device) {
    if (this.ended) return;
    this.update({ warning: undefined });
    if (key === "screen" && this.screen) return this.endScreen();
    if (key !== "screen" && this[key]) {
      this[key]?.stop();
      this[key] = undefined;
      this.changed();
      return;
    }
    // An unanswered permission prompt must never prevent stopping another device.
    if (this.pending) return;
    this.pending = true;
    this.update({ pending: key });
    try {
      if (key === "screen") {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        if (this.ended) return stop(stream);
        const [display] = stream.getVideoTracks();
        if (display?.readyState !== "live") {
          stop(stream);
          throw new DOMException();
        }
        this.screen = stream;
        display.onended = () => {
          if (this.screen === stream) this.endScreen();
        };
        for (const track of stream.getAudioTracks())
          track.onended = () => {
            if (this.screen === stream) this.changed();
          };
      } else {
        await this.acquire(key);
      }
      this.changed();
    } catch {
      if (!this.ended)
        this.update({
          warning:
            key === "screen"
              ? "Показ экрана не начат. Выберите окно или вкладку и разрешите показ."
              : "Не удалось включить устройство. Проверьте разрешения браузера.",
        });
    } finally {
      this.pending = false;
      if (!this.ended) this.update({ pending: undefined });
    }
  }

  close(error?: string) {
    if (this.ended) return;
    this.ended = true;
    window.clearTimeout(this.timer);
    this.peer?.close();
    this.ws?.close();
    this.mic?.stop();
    this.camera?.stop();
    stop(this.screen);
    this.release?.();
    this.done(error);
  }
}
