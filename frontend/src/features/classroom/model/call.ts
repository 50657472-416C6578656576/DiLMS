import { tr } from '../../../shared/i18n';
import { api, read } from '../../../shared/api/client';
import { claimDevice, stop } from '../../../shared/lib/device';
import { socketUrl } from './events';
import type { Live } from './updates';

function stringField(data: object, key: string): string | undefined {
  const value: unknown = Reflect.get(data, key);
  return typeof value === 'string' ? value : undefined;
}
export function parseFrame(value: unknown) {
  if (typeof value !== 'string' || new TextEncoder().encode(value).length > 32768) return;
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    return;
  }
  if (!data || typeof data !== 'object' || !('type' in data)) return;
  const { type } = data;
  if (type === 'ping') return { type } as const;
  if (!('peer' in data)) return;
  const peer = data.peer;
  if (peer !== null && (typeof peer !== 'string' || !/^[a-f0-9]{32}$/.test(peer))) return;
  if (type === 'ready' || type === 'peer') return { type, peer } as const;
  if (!peer) return;
  if (
    (type === 'offer' || type === 'answer') &&
    'sdp' in data &&
    typeof data.sdp === 'string' &&
    data.sdp.startsWith('v=0')
  )
    return { type, peer, sdp: data.sdp } as const;
  if (type === 'ice' && 'candidate' in data && data.candidate && typeof data.candidate === 'object') {
    const c = data.candidate;
    const candidate = stringField(c, 'candidate');
    const sdpMid = stringField(c, 'sdpMid') ?? null;
    const sdpMLineIndex =
      'sdpMLineIndex' in c && typeof c.sdpMLineIndex === 'number' ? c.sdpMLineIndex : null;
    if (!candidate?.startsWith('candidate:') || (sdpMid === null && sdpMLineIndex === null)) return;
    const usernameFragment = stringField(c, 'usernameFragment') ?? null;
    return { type, peer, candidate: { candidate, sdpMid, sdpMLineIndex, usernameFragment } } as const;
  }
  if (
    type === 'media' &&
    'mic' in data &&
    typeof data.mic === 'boolean' &&
    'camera' in data &&
    typeof data.camera === 'boolean' &&
    'screen' in data &&
    typeof data.screen === 'boolean' &&
    'sound' in data &&
    typeof data.sound === 'boolean'
  )
    return {
      type,
      peer,
      mic: data.mic,
      camera: data.camera,
      screen: data.screen,
      sound: data.sound,
    } as const;
  return undefined;
}

export type MediaState = { mic: boolean; camera: boolean; screen: boolean };
type Device = keyof MediaState;

export class VideoCall {
  private socket?: WebSocket;
  private pc: RTCPeerConnection | undefined;
  private tracks: Partial<Record<Device, MediaStreamTrack>> = {};
  private joining: Pick<MediaState, 'mic' | 'camera'> | undefined;
  private remote: MediaStream | undefined;
  private peer: string | null = null;
  private config?: RTCConfiguration;
  private queued: RTCIceCandidateInit[] = [];
  private release?: () => void;
  private timer?: number;
  private closed = false;
  constructor(
    private room: Live,
    private local: HTMLVideoElement,
    private other: HTMLVideoElement,
    private status: (value: string) => void,
    private media: (state: MediaState) => void,
    private ended: () => void,
    private peerMedia?: (state: MediaState | undefined) => void,
  ) {}
  private send(data: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(data));
  }
  private heartbeat() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.close(), 20_000);
  }
  async start(audio: boolean, video: boolean) {
    this.joining = { mic: audio, camera: video };
    this.release = await claimDevice();
    if (this.closed) {
      this.release();
      return;
    }
    if (this.joining.mic || this.joining.camera) await this.acquire(this.joining);
    if (this.closed) return;
    this.joining = undefined;
    this.broadcast();
    const { ticket, config } = await read(
      api.POST('/api/v2/lessons/{lesson_id}/calls/join', {
        params: { path: { lesson_id: this.room.lesson.id } },
        body: { epoch: this.room.classroom.epoch },
      }),
    );
    if (this.closed) return;
    this.config = config;
    const socket = new WebSocket(socketUrl('calls/' + this.room.lesson.id));
    this.socket = socket;
    this.heartbeat();
    socket.onopen = () => this.send({ ticket });
    socket.onclose = () => this.close();
    socket.onerror = () => this.close();
    let processing = Promise.resolve();
    socket.onmessage = (event) => {
      this.heartbeat();
      processing = processing.then(() => this.receive(event.data)).catch(() => this.close());
    };
  }
  private async receive(data: unknown) {
    if (this.closed) return;
    const frame = parseFrame(data);
    if (!frame) return;
    if (frame.type === 'ping') {
      this.send({ type: 'pong' });
      return;
    }
    if (frame.type === 'peer' || frame.type === 'ready') {
      await this.connect(frame.peer);
      return;
    }
    const pc = this.pc;
    if (!pc || frame.peer !== this.peer) return;
    if (frame.type === 'ice') {
      if (!pc.remoteDescription) this.queued.push(frame.candidate);
      else await pc.addIceCandidate(frame.candidate);
    }
    if (frame.type === 'offer' || frame.type === 'answer') {
      if ((frame.type === 'offer') !== (this.room.role === 'student')) return;
      await pc.setRemoteDescription({ type: frame.type, sdp: frame.sdp });
      for (const candidate of this.queued.splice(0)) await pc.addIceCandidate(candidate);
      if (frame.type === 'offer') {
        // Reuse the transceivers from the offer. Locally pre-created transceivers
        // need separate media sections and cannot send in this answer.
        for (const channel of pc.getTransceivers()) {
          const track = channel.receiver.track.kind === 'video' ? this.video() : this.tracks.mic;
          channel.direction = 'sendrecv';
          await channel.sender.replaceTrack(track ?? null);
        }
        await pc.setLocalDescription(await pc.createAnswer());
        this.send({ type: 'answer', peer: this.peer, sdp: pc.localDescription?.sdp });
      }
    }
    if (frame.type === 'media') {
      this.peerMedia?.({ mic: frame.mic, camera: frame.camera, screen: frame.screen });
      this.status(
        frame.screen
          ? tr('Собеседник показывает экран')
          : frame.mic
            ? tr('Звонок подключён')
            : tr('Микрофон собеседника выключен'),
      );
    }
  }
  private async connect(peer: string | null) {
    this.peerMedia?.(undefined);
    this.pc?.close();
    this.pc = undefined;
    this.queued = [];
    this.peer = peer;
    stop(this.remote);
    this.other.srcObject = null;
    if (!peer) {
      this.status(tr('Ждём собеседника'));
      return;
    }
    this.status(tr('Согласуем подключение…'));
    const remote = new MediaStream();
    this.remote = remote;
    const pc = new RTCPeerConnection(this.config);
    this.pc = pc;
    pc.ontrack = (event) => {
      if (this.pc !== pc || this.closed) return;
      remote.addTrack(event.track);
      if (this.other.srcObject !== remote) this.other.srcObject = remote;
    };
    pc.onicecandidate = (event) => {
      if (event.candidate?.candidate)
        this.send({ type: 'ice', peer, candidate: event.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc || this.closed) return;
      if (pc.connectionState === 'failed') this.close();
      if (pc.connectionState === 'connected') {
        this.status(tr('Звонок подключён'));
        this.broadcast();
      }
    };
    if (this.room.role === 'teacher') {
      for (const kind of ['audio', 'video']) {
        const track = kind === 'video' ? this.video() : this.tracks.mic;
        pc.addTransceiver(track ?? kind, { direction: 'sendrecv' });
      }
      await pc.setLocalDescription(await pc.createOffer());
      this.send({ type: 'offer', sdp: pc.localDescription?.sdp, peer });
    }
  }
  private video() {
    return this.tracks.screen ?? this.tracks.camera;
  }
  private broadcast() {
    if (this.closed) return;
    const active = (track?: MediaStreamTrack) => track?.readyState === 'live' && track.enabled;
    const state = {
      mic: active(this.tracks.mic),
      camera: active(this.tracks.camera),
      screen: active(this.tracks.screen),
    };
    const video = this.video();
    const preview = this.local.srcObject;
    if (!(preview instanceof MediaStream) || preview.getVideoTracks()[0] !== video)
      this.local.srcObject = video ? new MediaStream([video]) : null;
    this.media(state);
    if (this.peer) this.send({ type: 'media', peer: this.peer, ...state, sound: false });
  }
  private async acquire(request: Partial<MediaState>) {
    const stream = request.screen
      ? await navigator.mediaDevices.getDisplayMedia({ video: true })
      : await navigator.mediaDevices.getUserMedia({ audio: !!request.mic, video: !!request.camera });
    if (this.closed) return stop(stream);
    // Permission prompts can outlive a change of mind. Never attach a deselected track.
    const selected: { kind: Device; track: MediaStreamTrack }[] = [];
    for (const kind of ['mic', 'camera', 'screen'] as const) {
      if (!request[kind]) continue;
      const tracks = kind === 'mic' ? stream.getAudioTracks() : stream.getVideoTracks();
      const track = tracks.find((track) => track.readyState === 'live' && track.enabled);
      if (!track) {
        stop(stream);
        throw new Error('Missing media track');
      }
      selected.push({ kind, track });
    }
    for (const track of stream.getTracks())
      if (!selected.some((item) => item.track === track)) track.stop();
    for (const { kind, track } of selected) {
      this.tracks[kind] = track;
      track.onended = () => {
        if (this.tracks[kind] !== track || this.closed) return;
        void this.toggle(kind, false).catch(() => this.status(tr('Проверьте доступ к устройствам.')));
      };
    }
  }
  private drop(kind: Device) {
    this.tracks[kind]?.stop();
    delete this.tracks[kind];
  }
  async toggle(kind: Device, on: boolean) {
    if (this.closed) return;
    if (this.joining) {
      if (kind !== 'screen') this.joining[kind] = on;
      return;
    }
    if (on === !!this.tracks[kind]) return;
    if (on) await this.acquire({ [kind]: true });
    else this.drop(kind);
    if (this.closed) return;
    const channel = kind === 'mic' ? 'audio' : 'video';
    const sender = this.pc
      ?.getTransceivers()
      .find((item) => item.receiver.track.kind === channel)?.sender;
    if (this.tracks.camera) this.tracks.camera.enabled = !this.tracks.screen;
    try {
      await sender?.replaceTrack((kind === 'mic' ? this.tracks.mic : this.video()) ?? null);
    } catch (error) {
      if (on) this.drop(kind);
      if (kind === 'screen' && !on) this.drop('camera');
      if (this.tracks.camera) this.tracks.camera.enabled = !this.tracks.screen;
      throw error;
    } finally {
      this.broadcast();
    }
  }
  close = () => {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.pc?.close();
    this.socket?.close();
    for (const track of Object.values(this.tracks)) track.stop();
    stop(this.remote);
    this.local.srcObject = this.other.srcObject = null;
    this.release?.();
    this.ended();
  };
}
