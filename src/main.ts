// Carom — browser shell: canvas, animation loop, keyboard, audio, and the
// window.__carom debugging and automation API (see specs/instrumentation.md).

import { Game, DT, type Mode, type Side } from "./core";
import { render } from "./renderer";
import { Synth } from "./audio";

const game = new Game(Date.now() % 2147483647);
const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const synth = new Synth();

// Stepping is driven by the animation loop until a debug call switches the
// game to manual stepping (reset/step), where only step() moves the sim.
let autoStep = true;
let acc = 0;
let lastT = performance.now();

function resize(): void {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.round(window.innerHeight * dpr));
}
window.addEventListener("resize", resize);
resize();

window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
  synth.unlock();
  if (e.repeat) return; // held state already registered; ignore auto-repeat
  game.inputDown(e.code);
});
window.addEventListener("keyup", (e) => {
  game.inputUp(e.code);
});

function frame(t: number): void {
  let dt = (t - lastT) / 1000;
  lastT = t;
  if (dt > 0.25) dt = 0.25;
  if (autoStep) {
    acc += dt;
    while (acc >= DT) {
      game.tick();
      acc -= DT;
    }
  }
  for (const s of game.drainSfx()) {
    if (!game.muted) synth.play(s);
  }
  render(game, ctx, canvas.width, canvas.height);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ------------------------------------------------------- window.__carom ----

type SideName = Side;

const api = {
  version: 1,

  reset(options?: { seed?: number }): void {
    autoStep = false;
    acc = 0;
    game.reset(options && typeof options.seed === "number" ? options.seed : undefined);
  },

  step(ticks: number): void {
    if (!Number.isInteger(ticks) || ticks < 0) {
      throw new Error(`step(ticks): ticks must be a non-negative integer, got ${ticks}`);
    }
    autoStep = false;
    acc = 0;
    for (let i = 0; i < ticks; i++) game.tick();
  },

  setAutoStep(enabled: boolean): void {
    autoStep = Boolean(enabled);
    acc = 0;
    lastT = performance.now();
  },

  snapshot(): Record<string, unknown> {
    return game.snapshot();
  },

  startMatch(mode: Mode): void {
    if (mode !== "solo" && mode !== "versus") {
      throw new Error(`startMatch(mode): mode must be "solo" or "versus", got ${JSON.stringify(mode)}`);
    }
    game.apiStartMatch(mode);
  },

  serve(): void {
    game.apiServe();
  },

  setScore(p1: number, p2: number): void {
    if (typeof p1 !== "number" || typeof p2 !== "number" || !Number.isFinite(p1) || !Number.isFinite(p2)) {
      throw new Error("setScore(p1, p2): scores must be finite numbers");
    }
    game.apiSetScore(p1, p2);
  },

  setPaddle(side: SideName, state: { cy?: number; vy?: number }): void {
    if (side !== "left" && side !== "right") {
      throw new Error(`setPaddle(side, state): side must be "left" or "right", got ${JSON.stringify(side)}`);
    }
    game.apiSetPaddle(side, state ?? {});
  },

  setBall(index: number, state: { x?: number; y?: number; vx?: number; vy?: number; spin?: number }): void {
    game.apiSetBall(index, state ?? {});
  },

  setAiControl(enabled: boolean): void {
    game.apiSetAiControl(Boolean(enabled));
  },

  keyDown(code: string): void {
    game.inputDown(code);
  },

  keyUp(code: string): void {
    game.inputUp(code);
  },

  press(code: string): void {
    game.inputDown(code);
    game.inputUp(code);
  },
};

(window as unknown as { __carom: typeof api }).__carom = api;
