// Carom — Canvas 2D renderer. Everything is drawn in code: no assets, no
// fonts to download (system monospace only), no runtime fetches.

import {
  Game,
  FIELD_W,
  FIELD_H,
  BALL_R,
  PADDLE_W,
  PADDLE_H,
  LEFT_X0,
  RIGHT_X0,
  OBSTACLES,
  COUNTDOWN_S,
  SPIN_CAP,
} from "./core";

export const COLORS = {
  bg: "#0b0e14",
  p1: "#3ae7c4",
  p2: "#ff5c8a",
  ball: "#f2f5f7",
  obstacle: "#ffb454",
  net: "#243044",
  text: "#e6edf3",
  dim: "#8a94a6",
};

const MONO = `"SF Mono","Cascadia Code","Cascadia Mono","JetBrains Mono","Fira Code",Consolas,"Liberation Mono",Menlo,monospace`;

const TITLE_ITEMS = ["SOLO", "VERSUS", "HOW TO PLAY"];
const PAUSE_ITEMS = ["RESUME", "RESTART", "QUIT"];
const OVER_ITEMS = ["PLAY AGAIN", "MENU"];

type Ctx = CanvasRenderingContext2D;

// Rounded-rect path (kept dependency-free rather than relying on roundRect).
function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const q = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + q, y);
  ctx.arcTo(x + w, y, x + w, y + h, q);
  ctx.arcTo(x + w, y + h, x, y + h, q);
  ctx.arcTo(x, y + h, x, y, q);
  ctx.arcTo(x, y, x + w, y, q);
  ctx.closePath();
}

// Monospace letter-spaced text, centered on x. Returns the total width so
// callers can position companion glyphs (selection arrows) around it.
function drawText(
  ctx: Ctx,
  str: string,
  cx: number,
  y: number,
  px: number,
  color: string,
  opts: { spacing?: number; glow?: number; glowColor?: string; bold?: boolean; align?: "center" | "left" } = {},
): number {
  const spacing = opts.spacing ?? 0;
  ctx.font = `${opts.bold ? "bold " : ""}${px}px ${MONO}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const widths = [...str].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (str.length - 1);
  let x = (opts.align ?? "center") === "center" ? cx - total / 2 : cx;
  ctx.save();
  ctx.fillStyle = color;
  if (opts.glow) {
    ctx.shadowBlur = opts.glow;
    ctx.shadowColor = opts.glowColor ?? color;
  }
  for (let i = 0; i < str.length; i++) {
    ctx.fillText(str[i], x, y);
    x += widths[i] + spacing;
  }
  ctx.restore();
  return total;
}

function glowRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, color: string, blur: number): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.fillStyle = color;
  rr(ctx, x, y, w, h, r);
  ctx.fill();
  rr(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.shadowBlur = 0;
  // Bright core highlight.
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = "#ffffff";
  rr(ctx, x + w * 0.22, y + h * 0.06, w * 0.56, h * 0.88, Math.min(r, w * 0.28));
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------- field ----

function drawNet(ctx: Ctx, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = COLORS.net;
  ctx.lineWidth = 4;
  ctx.setLineDash([16, 20]);
  ctx.beginPath();
  ctx.moveTo(640, 26);
  ctx.lineTo(640, FIELD_H - 26);
  ctx.stroke();
  ctx.restore();
}

function drawObstacles(ctx: Ctx, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  for (const ob of OBSTACLES) {
    glowRect(ctx, ob.x - ob.w / 2, ob.y - ob.h / 2, ob.w, ob.h, 10, COLORS.obstacle, 14);
  }
  ctx.restore();
}

function drawPaddles(ctx: Ctx, game: Game, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  glowRect(ctx, LEFT_X0, game.paddles.left.cy - PADDLE_H / 2, PADDLE_W, PADDLE_H, 8, COLORS.p1, 16);
  glowRect(ctx, RIGHT_X0, game.paddles.right.cy - PADDLE_H / 2, PADDLE_W, PADDLE_H, 8, COLORS.p2, 16);
  ctx.restore();
}

// The motion trail: a tapered, fading streak tracing the last ~0.13 s of
// travel — widest and brightest at the ball, gone at the oldest end.
function drawTrail(ctx: Ctx, game: Game, alpha: number): void {
  const pts = game.ball.trail;
  if (pts.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 1; i < pts.length; i++) {
    const t = i / (pts.length - 1); // 0 at oldest, 1 at newest
    ctx.strokeStyle = COLORS.ball;
    ctx.globalAlpha = alpha * Math.pow(t, 1.6) * 0.5;
    ctx.lineWidth = Math.max(0.5, BALL_R * 2 * 0.85 * t);
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBall(ctx: Ctx, game: Game, alpha: number): void {
  const b = game.ball;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = COLORS.ball;
  ctx.shadowBlur = 18;
  ctx.fillStyle = COLORS.ball;
  ctx.beginPath();
  ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawField(ctx: Ctx, game: Game, alpha: number): void {
  drawNet(ctx, alpha);
  drawObstacles(ctx, alpha);
  drawTrail(ctx, game, alpha);
  drawPaddles(ctx, game, alpha);
  drawBall(ctx, game, alpha);
}

// Numeric scores near the top: player one at x=520, player two at x=760,
// tops near y=40, ~76 px monospace digits.
function drawScores(ctx: Ctx, game: Game, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  const pad = (n: number) => String(n).padStart(2, "0");
  ctx.font = `bold 76px ${MONO}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = COLORS.text;
  ctx.shadowColor = "rgba(230, 237, 243, 0.35)";
  ctx.shadowBlur = 10;
  ctx.fillText(pad(game.scoreP1), 520, 40);
  ctx.fillText(pad(game.scoreP2), 760, 40);
  ctx.restore();
}

function drawModeLabel(ctx: Ctx, game: Game, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  drawText(ctx, game.mode.toUpperCase(), 32, 36, 18, COLORS.dim, { spacing: 6, align: "left" });
  ctx.restore();
}

// --------------------------------------------------------------- menus -----

function drawMenuRow(
  ctx: Ctx,
  label: string,
  cx: number,
  y: number,
  px: number,
  selected: boolean,
): void {
  if (selected) {
    const w = drawText(ctx, label, cx, y, px, COLORS.text, { spacing: 8, glow: 12, glowColor: COLORS.p1 });
    drawText(ctx, "▶", cx - w / 2 - 46, y + 1, px * 0.62, COLORS.p1, { glow: 10 });
    drawText(ctx, "◀", cx + w / 2 + 46, y + 1, px * 0.62, COLORS.p1, { glow: 10 });
  } else {
    drawText(ctx, label, cx, y, px, COLORS.dim, { spacing: 8 });
  }
}

function drawTitle(ctx: Ctx, game: Game): void {
  drawField(ctx, game, 0.35);
  drawText(ctx, "CAROM", 640, 238, 148, COLORS.p1, { spacing: 14, bold: true, glow: 34, glowColor: COLORS.p1 });
  drawText(ctx, "NEON PADDLE DUEL", 640, 342, 24, COLORS.dim, { spacing: 12 });
  for (let i = 0; i < TITLE_ITEMS.length; i++) {
    drawMenuRow(ctx, TITLE_ITEMS[i], 640, 432 + i * 52, 30, i === game.menuIndex);
  }
  drawText(ctx, "▲ ▼  MOVE      ENTER  SELECT      M  MUTE", 640, 678, 15, COLORS.dim, { spacing: 3 });
}

function drawHowTo(ctx: Ctx, game: Game): void {
  drawField(ctx, game, 0.18);
  drawText(ctx, "HOW TO PLAY", 640, 128, 44, COLORS.p1, { spacing: 10, bold: true, glow: 22, glowColor: COLORS.p1 });
  const line = (y: number, a: string, b: string = "", accent = false) => {
    const color = accent ? COLORS.text : COLORS.dim;
    drawText(ctx, b ? `${a}  ${b}` : a, 640, y, 21, color, { spacing: 3, ...(accent ? { glow: 8, glowColor: COLORS.p1 } : {}) });
  };
  line(210, "FIRST TO 11 — WIN BY 2", "", true);
  line(262, "SOLO", "W / S  OR  ↑ / ↓  MOVE");
  line(300, "VERSUS", "P1  W / S   ·   P2  ↑ / ↓");
  line(338, "PAUSE", "ESC / P   ·   MUTE  M");
  line(392, "SWIPE YOUR PADDLE AS YOU STRIKE TO CURVE THE BALL", "", true);
  line(430, "EVERY PADDLE HIT ADDS SPEED — THE RALLY KEEPS RISING");
  line(468, "BANK SHOTS OFF THE AMBER PILLARS");
  drawText(ctx, "ESC  BACK", 640, 668, 15, COLORS.dim, { spacing: 3 });
}

function drawHud(ctx: Ctx, game: Game): void {
  drawScores(ctx, game, 1);
  drawModeLabel(ctx, game, 1);
}

function drawCountdown(ctx: Ctx, game: Game): void {
  drawField(ctx, game, 1);
  drawHud(ctx, game);
  // Shrinking ring around the held ball marks time to serve.
  const f = Math.max(0, Math.min(1, game.countdown / COUNTDOWN_S));
  const b = game.ball;
  ctx.save();
  ctx.strokeStyle = COLORS.p1;
  ctx.globalAlpha = 0.25 + 0.55 * (1 - f);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(b.x, b.y, 26 + 44 * f, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  drawText(ctx, String(Math.max(1, Math.ceil(game.countdown))), 640, 232, 96, COLORS.text, {
    bold: true,
    glow: 16,
  });
  drawText(ctx, "GET READY", 640, 300, 20, COLORS.dim, { spacing: 8 });
}

function drawPlaying(ctx: Ctx, game: Game): void {
  drawField(ctx, game, 1);
  drawHud(ctx, game);
}

function dimLayer(ctx: Ctx, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = `rgba(11, 14, 20, ${alpha})`;
  ctx.fillRect(0, 0, FIELD_W, FIELD_H);
  ctx.restore();
}

function drawPaused(ctx: Ctx, game: Game): void {
  drawField(ctx, game, 1);
  drawHud(ctx, game);
  dimLayer(ctx, 0.72);
  drawText(ctx, "PAUSED", 640, 236, 46, COLORS.text, { spacing: 12, bold: true, glow: 14, glowColor: COLORS.text });
  for (let i = 0; i < PAUSE_ITEMS.length; i++) {
    drawMenuRow(ctx, PAUSE_ITEMS[i], 640, 336 + i * 48, 26, i === game.pauseIndex);
  }
  drawText(ctx, "ESC  RESUME      M  MUTE", 640, 668, 15, COLORS.dim, { spacing: 3 });
}

function drawMatchOver(ctx: Ctx, game: Game): void {
  drawField(ctx, game, 0.22);
  dimLayer(ctx, 0.45);
  // Panel.
  ctx.save();
  ctx.fillStyle = "rgba(17, 23, 36, 0.94)";
  ctx.strokeStyle = COLORS.net;
  ctx.lineWidth = 1.5;
  rr(ctx, 360, 150, 560, 420, 18);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const winnerColor = game.winner === "left" ? COLORS.p1 : COLORS.p2;
  const winnerText =
    game.mode === "solo"
      ? game.winner === "left"
        ? "YOU WIN"
        : "AI WINS"
      : game.winner === "left"
        ? "PLAYER ONE WINS"
        : "PLAYER TWO WINS";
  drawText(ctx, "MATCH OVER", 640, 208, 20, COLORS.dim, { spacing: 10 });
  drawText(ctx, winnerText, 640, 268, 42, winnerColor, { spacing: 8, bold: true, glow: 24, glowColor: winnerColor });
  drawText(ctx, `${game.scoreP1} — ${game.scoreP2}`, 640, 342, 40, COLORS.text, { spacing: 6 });
  for (let i = 0; i < OVER_ITEMS.length; i++) {
    drawMenuRow(ctx, OVER_ITEMS[i], 640, 446 + i * 48, 26, i === game.overIndex);
  }
}

// ----------------------------------------------------------- debug overlay -

function drawOverlay(ctx: Ctx, game: Game): void {
  const b = game.ball;
  const speed = Math.hypot(b.vx, b.vy);
  const f = (n: number) => n.toFixed(1);
  const lines: [string, string][] = [
    ["screen", `${game.screen}   mode ${game.mode}`],
    ["score", `${String(game.scoreP1).padStart(2, "0")} - ${String(game.scoreP2).padStart(2, "0")}`],
    ["ball", `x ${f(b.x)}  y ${f(b.y)}`],
    ["", `vx ${f(b.vx)}  vy ${f(b.vy)}`],
    ["", `speed ${f(speed)}  spin ${f(b.spin)}${b.held ? "  held" : ""}`],
    ["pad L", `cy ${f(game.paddles.left.cy)}  vy ${f(game.paddles.left.vy)}`],
    ["pad R", `cy ${f(game.paddles.right.cy)}  vy ${f(game.paddles.right.vy)}`],
    ["sim", `${f(game.simTime)} s  tick ${game.ticks}`],
  ];
  const pw = 368;
  const ph = 52 + lines.length * 24 + 16;
  const px = FIELD_W - pw - 20;
  const py = 20;
  ctx.save();
  ctx.fillStyle = "rgba(5, 9, 16, 0.86)";
  ctx.strokeStyle = COLORS.net;
  ctx.lineWidth = 1;
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeRect(px, py, pw, ph);
  drawText(ctx, "CAROM DEBUG", px + 14, py + 18, 13, COLORS.text, { align: "left", spacing: 3 });
  ctx.textBaseline = "middle";
  ctx.font = `14px ${MONO}`;
  lines.forEach(([k, v], i) => {
    const ly = py + 44 + i * 24;
    ctx.fillStyle = COLORS.obstacle;
    ctx.textAlign = "left";
    if (k) ctx.fillText(k, px + 14, ly);
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(v, px + 78, ly);
  });
  // Spin meter along the bottom of the panel.
  const mw = pw - 28;
  const sy = py + ph - 8;
  ctx.fillStyle = COLORS.net;
  ctx.fillRect(px + 14, sy - 2, mw, 4);
  ctx.fillStyle = COLORS.p1;
  const frac = (b.spin / SPIN_CAP) * 0.5 * mw;
  ctx.fillRect(px + 14 + mw / 2 + Math.min(0, frac), sy - 2, Math.abs(frac), 4);
  ctx.restore();
}

// ----------------------------------------------------------------- entry ---

export function render(game: Game, ctx: Ctx, vw: number, vh: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, vw, vh);

  // Fit the fixed 1280x720 field into the window, letterboxed and centered.
  const s = Math.min(vw / FIELD_W, vh / FIELD_H);
  const ox = (vw - FIELD_W * s) / 2;
  const oy = (vh - FIELD_H * s) / 2;
  ctx.setTransform(s, 0, 0, s, ox, oy);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, FIELD_W, FIELD_H);
  ctx.clip();

  switch (game.screen) {
    case "title":
      drawTitle(ctx, game);
      break;
    case "howto":
      drawHowTo(ctx, game);
      break;
    case "countdown":
      drawCountdown(ctx, game);
      break;
    case "playing":
      drawPlaying(ctx, game);
      break;
    case "paused":
      drawPaused(ctx, game);
      break;
    case "matchover":
      drawMatchOver(ctx, game);
      break;
  }

  if (game.overlayOn) drawOverlay(ctx, game);
  ctx.restore();
}
