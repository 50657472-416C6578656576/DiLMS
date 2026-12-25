// Three permanent, bidirectional slots: microphone, camera or screen, and
// the optional screen soundtrack. Only the teacher offers. replaceTrack()
// keeps this layout stable, so simultaneous controls never cause offer glare.
export type Tracks = [
  MediaStreamTrack | null,
  MediaStreamTrack | null,
  MediaStreamTrack | null,
];
export type Signal =
  | { type: "offer" | "answer"; sdp: string }
  | { type: "ice"; candidate: RTCIceCandidateInit };

export class Peer {
  private pc: RTCPeerConnection;
  private queue = Promise.resolve();
  private candidates: RTCIceCandidateInit[] = [];
  private closed = false;
  private timer?: number;

  constructor(
    readonly id: string,
    private teacher: boolean,
    config: RTCConfiguration,
    private tracks: () => Tracks,
    private send: (signal: Signal) => void,
    private status: (text: string) => void,
    private streams: (remote: MediaStream, sound: MediaStream) => void,
    private fail: () => void,
  ) {
    const pc = (this.pc = new RTCPeerConnection({
      ...config,
      bundlePolicy: "max-bundle",
    }));
    this.timer = window.setTimeout(fail, 25000);
    pc.onconnectionstatechange = () => {
      if (this.closed) return;
      if (pc.connectionState === "connected") {
        window.clearTimeout(this.timer);
        this.status("На связи");
      } else if (pc.connectionState === "failed") {
        this.fail();
      } else if (pc.connectionState === "disconnected") {
        this.status("Связь прервалась…");
        window.clearTimeout(this.timer);
        this.timer = window.setTimeout(fail, 8000);
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (!this.closed && candidate?.candidate)
        this.send({ type: "ice", candidate: candidate.toJSON() });
    };
    if (teacher) {
      this.run(async () => {
        for (const kind of ["audio", "video", "audio"]) pc.addTransceiver(kind);
        await this.attach();
        await this.describe();
      });
    }
  }

  private run(task: () => Promise<void>) {
    // Keep ICE ordered with setRemoteDescription and serialize sender updates.
    this.queue = this.queue
      .then(() => {
        if (!this.closed) return task();
      })
      .catch(() => {
        if (!this.closed) this.fail();
      });
  }

  private async attach() {
    const tracks = this.tracks();
    await Promise.all(
      this.pc
        .getTransceivers()
        .map((slot, i) => slot.sender.replaceTrack(tracks[i])),
    );
  }

  replace() {
    this.run(() => this.attach());
  }

  private async describe() {
    await this.pc.setLocalDescription();
    if (!this.closed)
      this.send({
        type: this.teacher ? "offer" : "answer",
        sdp: this.pc.localDescription!.sdp,
      });
  }

  receive(signal: Signal) {
    this.run(async () => {
      const pc = this.pc;
      if (signal.type === "ice") {
        if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate);
        else this.candidates.push(signal.candidate);
        return;
      }
      if (
        pc.remoteDescription ||
        signal.type !== (this.teacher ? "answer" : "offer")
      )
        return;
      await pc.setRemoteDescription(signal);
      if (this.closed) return;
      const slots = pc.getTransceivers();
      const [mic, video, sound] = slots.map((slot) => slot.receiver.track);
      if (
        slots.length !== 3 ||
        mic.kind !== "audio" ||
        video.kind !== "video" ||
        sound.kind !== "audio"
      ) {
        this.fail();
        return;
      }
      this.streams(new MediaStream([mic, video]), new MediaStream([sound]));
      if (!this.teacher) {
        for (const slot of slots) slot.direction = "sendrecv";
        await this.attach();
        await this.describe();
      }
      for (const candidate of this.candidates)
        await pc.addIceCandidate(candidate);
      this.candidates = [];
    });
  }

  close() {
    this.closed = true;
    window.clearTimeout(this.timer);
    for (const receiver of this.pc.getReceivers()) receiver.track.stop();
    this.pc.close();
  }
}
