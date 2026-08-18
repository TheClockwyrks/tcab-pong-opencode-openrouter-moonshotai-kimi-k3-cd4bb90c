// Carom — synthesized audio. All sounds are made with the Web Audio API at
// runtime (no audio files), and every failure path is swallowed so the game
// always runs even where audio cannot start.

import type { SfxName } from "./core";

export class Synth {
  private ctx: AudioContext | null = null;
  private failed = false;

  // Called from a user gesture handler: browsers block audio before that.
  unlock(): void {
    if (this.ctx || this.failed) return;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) {
        this.failed = true;
        return;
      }
      this.ctx = new AC();
      void this.ctx.resume().catch(() => {});
    } catch {
      this.failed = true;
    }
  }

  play(name: SfxName): void {
    if (!this.ctx) return;
    try {
      switch (name) {
        case "paddle":
          this.blip({ type: "square", f0: 300, f1: 540, dur: 0.09, gain: 0.16 });
          break;
        case "bounce":
          this.blip({ type: "triangle", f0: 200, f1: 150, dur: 0.07, gain: 0.12 });
          break;
        case "point":
          this.blip({ type: "sawtooth", f0: 460, f1: 150, dur: 0.28, gain: 0.16 });
          this.blip({ type: "triangle", f0: 230, f1: 110, dur: 0.3, gain: 0.1, delay: 0.05 });
          break;
        case "serve":
          this.blip({ type: "sine", f0: 430, f1: 760, dur: 0.08, gain: 0.12 });
          break;
        case "menu":
          this.blip({ type: "sine", f0: 660, f1: 660, dur: 0.04, gain: 0.07 });
          break;
        case "confirm":
          this.blip({ type: "sine", f0: 740, f1: 990, dur: 0.07, gain: 0.1 });
          break;
      }
    } catch {
      // Never let audio break the game.
    }
  }

  private blip(opts: { type: OscillatorType; f0: number; f1: number; dur: number; gain: number; delay?: number }): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.f0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.f1), t0 + opts.dur);
    gain.gain.setValueAtTime(opts.gain, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + opts.dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + opts.dur + 0.02);
  }
}
