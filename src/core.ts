// Carom — deterministic game core: state machine, physics, spin, AI, input.
// Render-free: the whole game advances only through tick() at a fixed 120 Hz.
// No canvas, no wall clock, no DOM — the renderer and shell layer on top.

import { mulberry32 } from "./rng";

export const FIELD_W = 1280;
export const FIELD_H = 720;
export const DT = 1 / 120;

export const BALL_R = 11;
export const SERVE_SPEED = 520;
export const SPEED_MULT = 1.04;
export const SPEED_CAP = 980;

export const PADDLE_W = 16;
export const PADDLE_H = 110;
export const PADDLE_HALF_H = PADDLE_H / 2;
export const PADDLE_SPEED = 720;
export const PADDLE_CY_MIN = 55;
export const PADDLE_CY_MAX = FIELD_H - 55;
export const LEFT_X0 = 48;
export const LEFT_X1 = 64;
export const RIGHT_X0 = 1216;
export const RIGHT_X1 = 1232;

export const OBSTACLES = [
  { x: 490, y: 220, hw: 10, hh: 70, w: 20, h: 140 },
  { x: 790, y: 500, hw: 10, hh: 70, w: 20, h: 140 },
] as const;

export const SPIN_IMPART = 0.85;
export const SPIN_CAP = 900;
export const SPIN_HALF_LIFE = 0.8;

export const AI_MAX_SPEED = 560;
export const AI_REACTION_S = 0.12;
export const AI_DEADZONE = 10;

export const COUNTDOWN_S = 1.0;
export const WIN_SCORE = 11;

// Trail covers ~0.133 s of recent travel (spec: on the order of 0.1–0.15 s).
export const TRAIL_TICKS = 16;

export type Screen = "title" | "howto" | "countdown" | "playing" | "paused" | "matchover";
export type Mode = "solo" | "versus";
export type Side = "left" | "right";
export type SfxName = "paddle" | "bounce" | "point" | "serve" | "menu" | "confirm";

export interface PaddleState {
  cy: number;
  vy: number;
  extVy: number; // velocity commanded via the debug API
}

export interface TrailPoint {
  x: number;
  y: number;
}

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  held: boolean;
  trail: TrailPoint[];
}

const TITLE_ITEMS = ["SOLO", "VERSUS", "HOW TO PLAY"] as const;
const PAUSE_ITEMS = ["RESUME", "RESTART", "QUIT"] as const;
const OVER_ITEMS = ["PLAY AGAIN", "MENU"] as const;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function navAction(code: string): "up" | "down" | "confirm" | "back" | null {
  switch (code) {
    case "ArrowUp":
    case "KeyW":
      return "up";
    case "ArrowDown":
    case "KeyS":
      return "down";
    case "Enter":
    case "Space":
      return "confirm";
    case "Escape":
      return "back";
    default:
      return null;
  }
}

export class Game {
  readonly version = 1;
  screen: Screen = "title";
  mode: Mode = "solo";
  scoreP1 = 0;
  scoreP2 = 0;
  winner: Side | null = null;
  muted = false;
  overlayOn = false;
  simTime = 0;
  ticks = 0;
  countdown = COUNTDOWN_S;
  countdownTicks = Math.round(COUNTDOWN_S / DT);
  serveToward: Side = "left";
  menuIndex = 0;
  pauseIndex = 0;
  overIndex = 0;
  ball: BallState = { x: FIELD_W / 2, y: FIELD_H / 2, vx: 0, vy: 0, spin: 0, held: true, trail: [] };
  paddles: Record<Side, PaddleState> = {
    left: { cy: FIELD_H / 2, vy: 0, extVy: 0 },
    right: { cy: FIELD_H / 2, vy: 0, extVy: 0 },
  };
  heldKeys = new Set<string>();

  // Debug-API driving state. While externalControl is set, paddles follow
  // extVy instead of keyboard/AI; aiControl hands the solo right paddle back.
  externalControl = false;
  aiControl = false;

  private pausedFrom: Screen = "playing";
  private rng: () => number;
  private aiHist: { t: number; y: number }[] = [];
  private sfxQueue: SfxName[] = [];

  constructor(seed = 1) {
    this.rng = mulberry32(seed);
  }

  reset(seed?: number): void {
    if (typeof seed === "number") this.rng = mulberry32(seed);
    this.screen = "title";
    this.scoreP1 = 0;
    this.scoreP2 = 0;
    this.winner = null;
    this.menuIndex = 0;
    this.pauseIndex = 0;
    this.overIndex = 0;
    this.serveToward = "left";
    this.countdown = COUNTDOWN_S;
    this.countdownTicks = Math.round(COUNTDOWN_S / DT);
    this.simTime = 0;
    this.ticks = 0;
    this.holdBallAtCenter();
    this.paddles.left = { cy: FIELD_H / 2, vy: 0, extVy: 0 };
    this.paddles.right = { cy: FIELD_H / 2, vy: 0, extVy: 0 };
    this.externalControl = false;
    this.aiControl = false;
    this.aiHist = [];
    this.heldKeys.clear();
    this.sfxQueue = [];
  }

  // ------------------------------------------------------------- input -----

  inputDown(code: string): void {
    this.heldKeys.add(code);
    if (code === "KeyM") this.muted = !this.muted;
    if (code === "Backquote") this.overlayOn = !this.overlayOn;
    const nav = navAction(code);

    switch (this.screen) {
      case "title":
        if (nav === "up") {
          this.menuIndex = (this.menuIndex + TITLE_ITEMS.length - 1) % TITLE_ITEMS.length;
          this.sfx("menu");
        } else if (nav === "down") {
          this.menuIndex = (this.menuIndex + 1) % TITLE_ITEMS.length;
          this.sfx("menu");
        } else if (nav === "confirm") {
          if (this.menuIndex === 0) this.startMatch("solo", false);
          else if (this.menuIndex === 1) this.startMatch("versus", false);
          else this.screen = "howto";
          this.sfx("confirm");
        }
        break;

      case "howto":
        if (nav === "back" || nav === "confirm") {
          this.screen = "title";
          this.sfx("menu");
        }
        break;

      case "countdown":
      case "playing":
        if (code === "Escape" || code === "KeyP") {
          this.pausedFrom = this.screen;
          this.screen = "paused";
          this.pauseIndex = 0;
          this.sfx("menu");
        }
        break;

      case "paused":
        if (nav === "up") {
          this.pauseIndex = (this.pauseIndex + PAUSE_ITEMS.length - 1) % PAUSE_ITEMS.length;
          this.sfx("menu");
        } else if (nav === "down") {
          this.pauseIndex = (this.pauseIndex + 1) % PAUSE_ITEMS.length;
          this.sfx("menu");
        } else if (nav === "confirm") {
          this.sfx("confirm");
          if (this.pauseIndex === 0) this.screen = this.pausedFrom; // resume
          else if (this.pauseIndex === 1) this.startMatch(this.mode, false); // restart
          else this.screen = "title"; // quit to menu
        } else if (nav === "back" || code === "KeyP") {
          this.screen = this.pausedFrom;
          this.sfx("menu");
        }
        break;

      case "matchover":
        if (nav === "up") {
          this.overIndex = (this.overIndex + OVER_ITEMS.length - 1) % OVER_ITEMS.length;
          this.sfx("menu");
        } else if (nav === "down") {
          this.overIndex = (this.overIndex + 1) % OVER_ITEMS.length;
          this.sfx("menu");
        } else if (nav === "confirm") {
          this.sfx("confirm");
          if (this.overIndex === 0) this.startMatch(this.mode, false);
          else this.screen = "title";
        } else if (nav === "back") {
          this.screen = "title";
          this.sfx("menu");
        }
        break;
    }
  }

  inputUp(code: string): void {
    this.heldKeys.delete(code);
  }

  // --------------------------------------------------------- simulation ----

  // One fixed 1/120 s step. Only the live field (a rally or its countdown)
  // advances; menus, pause, and match-over are untouched by stepping.
  tick(): void {
    if (this.screen !== "countdown" && this.screen !== "playing") return;
    this.ticks++;
    this.simTime += DT;

    this.stepPaddle("left");
    this.stepPaddle("right");

    const b = this.ball;
    this.aiHist.push({ t: this.simTime, y: this.screen === "playing" ? b.y : FIELD_H / 2 });
    while (this.aiHist.length > 0 && this.aiHist[0].t < this.simTime - 0.6) this.aiHist.shift();

    if (this.screen === "countdown") {
      this.countdownTicks--;
      this.countdown = Math.max(0, this.countdownTicks * DT);
      b.trail.length = 0;
      if (this.countdownTicks <= 0) this.launchBall();
      return;
    }

    this.stepBall();
  }

  private stepPaddle(side: Side): void {
    const p = this.paddles[side];
    let vy = 0;
    const aiOwns = this.mode === "solo" && side === "right" && (!this.externalControl || this.aiControl);
    if (aiOwns) {
      vy = this.aiVelocity();
    } else if (this.externalControl) {
      vy = p.extVy;
    } else {
      const up =
        side === "left"
          ? this.heldKeys.has("KeyW") || (this.mode === "solo" && this.heldKeys.has("ArrowUp"))
          : this.heldKeys.has("ArrowUp");
      const down =
        side === "left"
          ? this.heldKeys.has("KeyS") || (this.mode === "solo" && this.heldKeys.has("ArrowDown"))
          : this.heldKeys.has("ArrowDown");
      vy = (down ? PADDLE_SPEED : 0) - (up ? PADDLE_SPEED : 0);
    }
    p.vy = vy;
    p.cy = clamp(p.cy + vy * DT, PADDLE_CY_MIN, PADDLE_CY_MAX);
  }

  private aiVelocity(): number {
    const p = this.paddles.right;
    const b = this.ball;
    const tracking = this.screen === "playing" && !b.held && b.vx > 0;
    let target = FIELD_H / 2;
    if (tracking) {
      // React to where the ball was AI_REACTION_S ago; spin is not predicted.
      const t0 = this.simTime - AI_REACTION_S;
      let sample = this.aiHist[0];
      for (const h of this.aiHist) {
        if (h.t <= t0) sample = h;
        else break;
      }
      target = sample ? sample.y : b.y;
    }
    const diff = target - p.cy;
    if (Math.abs(diff) <= AI_DEADZONE) return 0;
    return clamp(diff * 8, -AI_MAX_SPEED, AI_MAX_SPEED);
  }

  private stepBall(): void {
    const b = this.ball;
    // Substep so no collision is ever tunnelled through, at any speed.
    const travel = Math.hypot(b.vx, b.vy) * DT;
    const n = clamp(Math.ceil(travel / 2.5), 1, 16);
    const dt = DT / n;

    let scorer: Side | null = null;
    for (let i = 0; i < n; i++) {
      // 1. Spin curves the flight: lateral acceleration perpendicular to the
      //    direction of travel (speed is preserved), with exponential decay.
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 0 && b.spin !== 0) {
        b.vx += (-b.vy / speed) * b.spin * dt;
        b.vy += (b.vx / speed) * b.spin * dt;
        // The acceleration is perpendicular to travel, so speed is unchanged;
        // renormalize to keep that exactly true under discrete stepping.
        const curved = Math.hypot(b.vx, b.vy);
        if (curved > 0) {
          b.vx *= speed / curved;
          b.vy *= speed / curved;
        }
        b.spin *= Math.pow(0.5, dt / SPIN_HALF_LIFE);
      }
      // 2. Advance.
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      // 3. Collisions: walls, paddles, obstacles.
      this.collideWalls();
      this.collidePaddles();
      this.collideObstacles();

      if (b.x < 0) {
        scorer = "right";
        break;
      }
      if (b.x > FIELD_W) {
        scorer = "left";
        break;
      }
    }

    b.trail.push({ x: b.x, y: b.y });
    while (b.trail.length > TRAIL_TICKS) b.trail.shift();

    if (scorer) this.point(scorer);
  }

  private collideWalls(): void {
    const b = this.ball;
    if (b.y - BALL_R < 0) {
      b.y = BALL_R;
      b.vy = Math.abs(b.vy);
      this.sfx("bounce");
    } else if (b.y + BALL_R > FIELD_H) {
      b.y = FIELD_H - BALL_R;
      b.vy = -Math.abs(b.vy);
      this.sfx("bounce");
    }
  }

  private collidePaddles(): void {
    const b = this.ball;
    if (b.vx < 0) {
      const p = this.paddles.left;
      if (this.ballHitsRect(b, LEFT_X0, p.cy - PADDLE_HALF_H, LEFT_X1 - LEFT_X0, PADDLE_H)) {
        this.paddleBounce(p, 1);
      }
    } else if (b.vx > 0) {
      const p = this.paddles.right;
      if (this.ballHitsRect(b, RIGHT_X0, p.cy - PADDLE_HALF_H, RIGHT_X1 - RIGHT_X0, PADDLE_H)) {
        this.paddleBounce(p, -1);
      }
    }
  }

  private ballHitsRect(b: BallState, rx: number, ry: number, rw: number, rh: number): boolean {
    const cx = clamp(b.x, rx, rx + rw);
    const cy = clamp(b.y, ry, ry + rh);
    const dx = b.x - cx;
    const dy = b.y - cy;
    return dx * dx + dy * dy < BALL_R * BALL_R;
  }

  private paddleBounce(paddle: PaddleState, dir: 1 | -1): void {
    const b = this.ball;
    // Reflection angle from contact point: up to 55° off horizontal.
    const offset = clamp((b.y - paddle.cy) / PADDLE_HALF_H, -1, 1);
    const theta = (offset * 55 * Math.PI) / 180;
    const speed = Math.min(Math.hypot(b.vx, b.vy) * SPEED_MULT, SPEED_CAP);
    b.vx = dir * speed * Math.cos(theta);
    b.vy = speed * Math.sin(theta);
    b.x = dir > 0 ? LEFT_X1 + BALL_R : RIGHT_X0 - BALL_R;
    // Spin from the paddle's vertical motion at contact.
    b.spin = clamp(b.spin + paddle.vy * SPIN_IMPART, -SPIN_CAP, SPIN_CAP);
    this.sfx("paddle");
  }

  private collideObstacles(): void {
    const b = this.ball;
    for (const ob of OBSTACLES) {
      const dx = b.x - ob.x;
      const dy = b.y - ob.y;
      const px = ob.hw + BALL_R - Math.abs(dx);
      const py = ob.hh + BALL_R - Math.abs(dy);
      if (px <= 0 || py <= 0) continue;
      // Push out along the shallower axis and reflect that component; speed
      // and spin are unchanged.
      if (px < py) {
        const s = dx !== 0 ? Math.sign(dx) : b.vx > 0 ? -1 : 1;
        b.x += s * px;
        b.vx = s > 0 ? Math.abs(b.vx) : -Math.abs(b.vx);
      } else {
        const s = dy !== 0 ? Math.sign(dy) : b.vy > 0 ? -1 : 1;
        b.y += s * py;
        b.vy = s > 0 ? Math.abs(b.vy) : -Math.abs(b.vy);
      }
      this.sfx("bounce");
    }
  }

  // ------------------------------------------------------- match flow ------

  private point(scorer: Side): void {
    if (scorer === "left") this.scoreP1++;
    else this.scoreP2++;
    this.sfx("point");

    const { scoreP1: s1, scoreP2: s2 } = this;
    if (Math.max(s1, s2) >= WIN_SCORE && Math.abs(s1 - s2) >= 2) {
      this.winner = s1 > s2 ? "left" : "right";
      this.screen = "matchover";
      this.overIndex = 0;
      this.holdBallAtCenter();
    } else {
      // Serve travels toward the player who was just scored on.
      this.serveToward = scorer === "left" ? "right" : "left";
      this.holdBallAtCenter();
      this.countdown = COUNTDOWN_S;
      this.countdownTicks = Math.round(COUNTDOWN_S / DT);
      this.screen = "countdown";
    }
  }

  private holdBallAtCenter(): void {
    const b = this.ball;
    b.x = FIELD_W / 2;
    b.y = FIELD_H / 2;
    b.vx = 0;
    b.vy = 0;
    b.spin = 0;
    b.held = true;
    b.trail.length = 0;
  }

  private launchBall(): void {
    const b = this.ball;
    // Within ±30° of horizontal, never perfectly flat (at least 5° of lift).
    const deg = 5 + this.rng() * 25;
    const sign = this.rng() < 0.5 ? -1 : 1;
    const rad = (deg * sign * Math.PI) / 180;
    const dir = this.serveToward === "right" ? 1 : -1;
    b.x = FIELD_W / 2;
    b.y = FIELD_H / 2;
    b.vx = dir * SERVE_SPEED * Math.cos(rad);
    b.vy = SERVE_SPEED * Math.sin(rad);
    b.spin = 0;
    b.held = false;
    b.trail.length = 0;
    this.screen = "playing";
    this.sfx("serve");
  }

  private startMatch(mode: Mode, external: boolean): void {
    this.mode = mode;
    this.scoreP1 = 0;
    this.scoreP2 = 0;
    this.winner = null;
    this.serveToward = "left"; // the first serve always travels toward player one
    this.paddles.left = { cy: FIELD_H / 2, vy: 0, extVy: 0 };
    this.paddles.right = { cy: FIELD_H / 2, vy: 0, extVy: 0 };
    this.holdBallAtCenter();
    this.countdown = COUNTDOWN_S;
    this.countdownTicks = Math.round(COUNTDOWN_S / DT);
    this.screen = "countdown";
    this.aiHist = [];
    if (external) {
      this.externalControl = true;
      this.aiControl = false;
    }
    this.sfx("confirm");
  }

  // ------------------------------------------------- debug API operations --

  apiStartMatch(mode: Mode): void {
    this.startMatch(mode, true);
  }

  apiServe(): void {
    this.externalControl = true;
    if (this.screen === "countdown") {
      this.launchBall();
    } else if (this.screen === "playing") {
      this.holdBallAtCenter();
      this.launchBall();
    }
  }

  apiSetScore(p1: number, p2: number): void {
    this.externalControl = true;
    this.scoreP1 = Math.trunc(p1);
    this.scoreP2 = Math.trunc(p2);
    this.winner = null;
  }

  apiSetPaddle(side: Side, state: { cy?: number; vy?: number }): void {
    this.externalControl = true;
    const p = this.paddles[side];
    if (typeof state.cy === "number") p.cy = clamp(state.cy, PADDLE_CY_MIN, PADDLE_CY_MAX);
    if (typeof state.vy === "number") {
      p.extVy = state.vy;
      p.vy = state.vy;
    }
  }

  apiSetBall(index: number, state: { x?: number; y?: number; vx?: number; vy?: number; spin?: number }): void {
    if (index !== 0) throw new Error(`setBall: index must be 0, got ${index}`);
    this.externalControl = true;
    const b = this.ball;
    if (typeof state.x === "number") b.x = state.x;
    if (typeof state.y === "number") b.y = state.y;
    if (typeof state.vx === "number") b.vx = state.vx;
    if (typeof state.vy === "number") b.vy = state.vy;
    if (typeof state.spin === "number") b.spin = state.spin;
    b.trail.length = 0;
    // Giving a held ball a velocity releases it into play.
    if (b.held && (typeof state.vx === "number" || typeof state.vy === "number")) {
      b.held = false;
      if (this.screen === "countdown") this.screen = "playing";
    }
  }

  apiSetAiControl(enabled: boolean): void {
    if (this.mode === "solo") this.aiControl = enabled;
  }

  // ------------------------------------------------------------- output ----

  sfx(name: SfxName): void {
    this.sfxQueue.push(name);
  }

  drainSfx(): SfxName[] {
    const out = this.sfxQueue;
    this.sfxQueue = [];
    return out;
  }

  snapshot(): Record<string, unknown> {
    const b = this.ball;
    return {
      version: this.version,
      screen: this.screen,
      mode: this.mode,
      score: { p1: this.scoreP1, p2: this.scoreP2 },
      winner: this.winner,
      muted: this.muted,
      paddles: {
        left: { cy: this.paddles.left.cy, vy: this.paddles.left.vy },
        right: { cy: this.paddles.right.cy, vy: this.paddles.right.vy },
      },
      ball: {
        x: b.x,
        y: b.y,
        vx: b.vx,
        vy: b.vy,
        speed: Math.hypot(b.vx, b.vy),
        spin: b.spin,
        held: b.held,
      },
      simTime: this.simTime,
    };
  }
}
