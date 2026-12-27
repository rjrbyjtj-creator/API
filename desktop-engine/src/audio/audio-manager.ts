/** Engine-side state of the microphone and speaker. The media itself lives in the media host. */
import type { EventBus } from "../events/event-bus.js";

export class AudioInputManager {
  private active = false;
  muted = false;
  constructor(private readonly events: EventBus) {}
  get isActive(): boolean { return this.active; }
  started(): void { if (!this.active) { this.active = true; this.events.emit("AUDIO_INPUT_STARTED", { muted: this.muted }); } }
  stopped(reason: string): void { if (this.active) { this.active = false; this.events.emit("AUDIO_INPUT_STOPPED", { reason }); } }
}

export class AudioOutputManager {
  private playing = false;
  constructor(private readonly events: EventBus) {}
  get isPlaying(): boolean { return this.playing; }
  /** A second "start" while playing is ignored: there is only ever one output stream. */
  started(source: string): void { if (!this.playing) { this.playing = true; this.events.emit("AUDIO_OUTPUT_STARTED", { source }); } }
  stopped(interrupted: boolean): void { if (this.playing) { this.playing = false; this.events.emit("AUDIO_OUTPUT_STOPPED", { interrupted }); } }
}
