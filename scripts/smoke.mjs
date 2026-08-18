// Smoke test: serves dist/ and drives the built game in headless Chromium via
// the window.__carom API, asserting the behaviors the spec pins down.
import { chromium } from "playwright";
import { startServer } from "../serve.mjs";

const { url, close } = await startServer("dist", 4173);

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name} ${detail}`);
  }
}

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();

const consoleErrors = [];
page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(`console: ${m.text()}`);
});

await page.goto(url);
await page.waitForFunction(() => window.__carom && window.__carom.version === 1);

const snap = () => page.evaluate(() => window.__carom.snapshot());

// --- title on load -----------------------------------------------------------
{
  const s = await snap();
  check("loads to title", s.screen === "title", JSON.stringify(s));
  check("version field", s.version === 1);
  check("muted false initially", s.muted === false);
  check("winner null", s.winner === null);
}

// --- menu navigation via injected input --------------------------------------
await page.evaluate(() => window.__carom.press("ArrowDown"));
await page.evaluate(() => window.__carom.press("ArrowDown"));
await page.evaluate(() => window.__carom.press("Enter")); // HOW TO PLAY
{
  const s = await snap();
  check("howto reached", s.screen === "howto", s.screen);
}
await page.evaluate(() => window.__carom.press("Escape"));
{
  const s = await snap();
  check("esc back to title", s.screen === "title", s.screen);
}

// --- start solo from the menu (keyboard path, deterministic after reset) ------
await page.evaluate(() => {
  const c = window.__carom;
  c.reset({ seed: 7 });
  c.press("Enter"); // SOLO is the first menu item
});
{
  const s = await snap();
  check("solo match opens on countdown", s.screen === "countdown" && s.mode === "solo", `${s.screen}/${s.mode}`);
  check("ball held at center", s.ball.held && s.ball.x === 640 && s.ball.y === 360, JSON.stringify(s.ball));
}

// --- countdown launches the serve in 1.0 s of ticks ---------------------------
await page.evaluate(() => window.__carom.step(120));
{
  const s = await snap();
  check("serve launched after 120 ticks", s.screen === "playing" && !s.ball.held, s.screen);
  check("serve speed 520", Math.abs(s.ball.speed - 520) < 1e-9, String(s.ball.speed));
  check("first serve toward player one", s.ball.vx < 0, `vx=${s.ball.vx}`);
  const deg = Math.abs((Math.atan2(s.ball.vy, Math.abs(s.ball.vx)) * 180) / Math.PI);
  check("serve angle within 30deg of horizontal", deg >= 4 && deg <= 31, `deg=${deg}`);
  check("simTime advances", Math.abs(s.simTime - 1.0) < 1e-6, String(s.simTime));
}

// --- keyboard moves the left paddle in solo -----------------------------------
{
  const before = (await snap()).paddles.left.cy;
  await page.evaluate(() => {
    const c = window.__carom;
    c.keyDown("KeyW");
    c.step(30); // 0.25 s * 720 px/s = 180 px
    c.keyUp("KeyW");
  });
  const after = (await snap()).paddles.left.cy;
  check("W moves left paddle up", Math.abs(before - after - 180) < 1e-6, `${before} -> ${after}`);
}

// --- determinism: same seed, same sequence -> same state ----------------------
const runScenario = () =>
  page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 42 });
    c.startMatch("versus");
    c.step(120); // auto serve
    c.setPaddle("left", { cy: 300, vy: 500 });
    c.step(600);
    return c.snapshot();
  });
const r1 = await runScenario();
const r2 = await runScenario();
check("deterministic replay", JSON.stringify(r1) === JSON.stringify(r2));

// --- paddle bounce: angle, speed-up, spin from paddle motion ------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 1 });
    c.startMatch("versus");
    c.serve();
    // Paddle sweeps down at 600 px/s; it reaches cy≈400 when the ball (posed
    // at y=420) arrives ~0.43 s later, so contact happens mid-sweep.
    c.setPaddle("left", { cy: 140, vy: 600 });
    c.setPaddle("right", { cy: 360, vy: 0 });
    c.setBall(0, { x: 300, y: 420, vx: -520, vy: 0, spin: 0 });
    let contact = null;
    for (let i = 0; i < 120 && !contact; i++) {
      c.step(1);
      const s = c.snapshot();
      if (s.ball.vx > 0) contact = s.ball;
    }
    return contact;
  });
  check("ball bounced off left paddle", !!r && r.vx > 0);
  if (r) {
    check("speed multiplied by 1.04", Math.abs(r.speed - 520 * 1.04) < 1e-6, String(r.speed));
    check("spin imparted by moving paddle", r.spin > 500 && r.spin <= 612.0001, `spin=${r.spin}`);
    const deg = (Math.atan2(r.vy, r.vx) * 180) / Math.PI;
    check("bounce angle reflects contact offset", deg > 5 && deg <= 55.01, `deg=${deg}`);
  }
}

// --- spin curves the flight (lateral acceleration, speed preserved) -----------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 1 });
    c.startMatch("versus");
    c.serve();
    c.setPaddle("left", { cy: 665, vy: 0 });
    c.setPaddle("right", { cy: 665, vy: 0 });
    c.setBall(0, { x: 640, y: 360, vx: 500, vy: 0, spin: 900 });
    const y0 = c.snapshot().ball.y;
    c.step(30);
    const s = c.snapshot().ball;
    return { s, y0 };
  });
  check("spin curves flight", r.s.y > r.y0 + 5, `y ${r.y0} -> ${r.s.y}`);
  check("speed preserved under spin", Math.abs(r.s.speed - 500) < 1e-9, String(r.s.speed));
}

// --- obstacle bounce preserves speed and spin ---------------------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 1 });
    c.startMatch("versus");
    c.serve();
    c.setPaddle("left", { cy: 665, vy: 0 });
    c.setPaddle("right", { cy: 665, vy: 0 });
    // Head straight into obstacle A's right face.
    c.setBall(0, { x: 600, y: 220, vx: -400, vy: 0, spin: 300 });
    let bounced = null;
    for (let i = 0; i < 240 && !bounced; i++) {
      c.step(1);
      const s = c.snapshot().ball;
      if (s.vx > 0) bounced = s;
    }
    return bounced;
  });
  check("obstacle reflects the ball", !!r && r.vx > 0);
  if (r) {
    check("obstacle preserves speed", Math.abs(r.speed - 400) < 1e-9, String(r.speed));
    check("obstacle preserves spin (only decay)", r.spin > 200 && r.spin <= 300.0001, `spin=${r.spin}`);
  }
}

// --- scoring, serve toward receiver, match over -------------------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 2 });
    c.startMatch("versus");
    c.setScore(9, 10);
    c.serve();
    c.setPaddle("left", { cy: 665, vy: 0 });
    c.setPaddle("right", { cy: 665, vy: 0 });
    c.setBall(0, { x: 1100, y: 360, vx: 980, vy: 0, spin: 0 });
    let s;
    for (let i = 0; i < 60; i++) {
      c.step(12);
      s = c.snapshot();
      if (s.screen === "countdown") break;
    }
    const afterGoal = s;
    // 10-10: deuce — no winner yet. Next point goes to p2 as well (11-10, no win).
    c.step(120); // launch serve (toward player one, who was scored on)
    const serveDir = c.snapshot().ball.vx;
    return { afterGoal, serveDir };
  });
  check("point increments score", r.afterGoal.score.p1 === 10 && r.afterGoal.score.p2 === 10, JSON.stringify(r.afterGoal.score));
  check("deuce: no winner at 10-10", r.afterGoal.winner === null);
  // P1 just scored (ball crossed the right edge), so P2 was scored on: the
  // serve must travel toward player two.
  check("serve toward the scored-on player", r.serveDir > 0, `vx=${r.serveDir}`);
}

// --- win condition ------------------------------------------------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 3 });
    c.startMatch("versus");
    c.setScore(10, 4);
    c.serve();
    c.setPaddle("left", { cy: 665, vy: 0 });
    c.setPaddle("right", { cy: 665, vy: 0 });
    c.setBall(0, { x: 1100, y: 360, vx: 980, vy: 0, spin: 0 });
    let s;
    for (let i = 0; i < 60; i++) {
      c.step(12);
      s = c.snapshot();
      if (s.screen === "matchover") break;
    }
    return s;
  });
  check("match over at 11 with 2-point lead", r.screen === "matchover" && r.winner === "left", `${r.screen} winner=${r.winner}`);
}

// --- match-over menu navigation ----------------------------------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.press("Enter"); // PLAY AGAIN is selected by default
    const again = c.snapshot().screen;
    // Finish instantly via the pause menu is not available here; go back:
    c.press("Escape"); // pause the fresh match, then quit to title
    c.press("ArrowDown");
    c.press("ArrowDown");
    c.press("Enter"); // QUIT
    return { again, title: c.snapshot().screen };
  });
  check("PLAY AGAIN starts a new match", r.again === "countdown", r.again);
  check("pause menu quit returns to title", r.title === "title", r.title);
}

// --- pause freezes; step() has no effect on menus/pause -----------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 4 });
    c.startMatch("versus");
    c.step(200);
    c.press("KeyP");
    const before = c.snapshot();
    c.step(240); // must be a no-op while paused
    const after = c.snapshot();
    const resumeScreen = (c.press("Escape"), c.snapshot().screen);
    return { before, after, resumeScreen };
  });
  check("P pauses", r.before.screen === "paused", r.before.screen);
  check("step() is a no-op while paused", JSON.stringify(r.before) === JSON.stringify(r.after));
  check("esc resumes play", r.resumeScreen === "playing", r.resumeScreen);
}

// --- mute ---------------------------------------------------------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.press("KeyM");
    const on = c.snapshot().muted;
    c.press("KeyM");
    return { on, off: c.snapshot().muted };
  });
  check("M toggles mute", r.on === true && r.off === false, JSON.stringify(r));
}

// --- AI control handover in solo ----------------------------------------------
{
  const r = await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 5 });
    c.startMatch("solo");
    c.serve();
    c.setAiControl(true);
    c.setPaddle("left", { cy: 360, vy: 0 });
    c.setPaddle("right", { cy: 360, vy: 0 });
    c.setBall(0, { x: 700, y: 180, vx: 450, vy: 0, spin: 0 });
    c.step(90); // 0.75 s: AI should have moved up toward the ball
    const s = c.snapshot();
    return { cy: s.paddles.right.cy, screen: s.screen };
  });
  check("AI tracks the approaching ball", r.cy < 330, `cy=${r.cy} (${r.screen})`);
}

// --- step validation ----------------------------------------------------------
{
  const msg = await page.evaluate(() => {
    const c = window.__carom;
    const errs = [];
    for (const bad of [-1, 1.5, NaN]) {
      try {
        c.step(bad);
        errs.push("no-throw");
      } catch {
        errs.push("threw");
      }
    }
    c.step(0); // legal
    return errs;
  });
  check("step() rejects invalid ticks", msg.every((m) => m === "threw"), msg.join(","));
}

// --- auto step / real time ----------------------------------------------------
{
  const r = await page.evaluate(async () => {
    const c = window.__carom;
    c.reset({ seed: 6 });
    c.startMatch("versus");
    c.setAutoStep(true);
    const t0 = c.snapshot().simTime;
    await new Promise((res) => setTimeout(res, 700));
    const t1 = c.snapshot().simTime;
    c.setAutoStep(false);
    const t2 = c.snapshot().simTime;
    await new Promise((res) => setTimeout(res, 250));
    const t3 = c.snapshot().simTime;
    return { t0, t1, t2, t3 };
  });
  check("auto step advances in real time", r.t1 - r.t0 > 0.4, `${r.t0} -> ${r.t1}`);
  check("manual stepping freezes the clock", r.t3 === r.t2, `${r.t2} -> ${r.t3}`);
}

check("no console/page errors", consoleErrors.length === 0, consoleErrors.join(" | "));

await browser.close();
await close();

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nall smoke checks passed");
