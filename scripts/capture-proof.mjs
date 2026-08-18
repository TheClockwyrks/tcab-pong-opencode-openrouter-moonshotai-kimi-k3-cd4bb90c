// Capture the proof-of-implementation artifacts into proof/ (see
// specs/proof.md): title.png, gameplay.png, game-over.png, rally.webm.
// Each is captured from the built game served from dist/, driven through the
// window.__carom API. Run `npm run build` first (this script rebuilds nothing).
import { chromium } from "playwright";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { startServer } from "../serve.mjs";

const PROOF = new URL("../proof/", import.meta.url).pathname;
const RAW = `${PROOF}.video-raw/`;
await mkdir(PROOF, { recursive: true });
await rm(RAW, { recursive: true, force: true });

const { url, close } = await startServer("dist", 4173);
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const vp = { width: 1280, height: 720 };

const errors = [];
async function newPage(context) {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__carom && window.__carom.version === 1);
  return page;
}

// --- proof/title.png: the title menu on load ---------------------------------
{
  const ctx = await browser.newContext({ viewport: vp });
  const page = await newPage(ctx);
  await page.waitForTimeout(400); // a few frames rendered
  await page.screenshot({ path: `${PROOF}title.png` });
  await ctx.close();
  console.log("proof/title.png");
}

// --- proof/gameplay.png: live rally mid-match --------------------------------
{
  const ctx = await browser.newContext({ viewport: vp });
  const page = await newPage(ctx);
  await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 9 });
    c.startMatch("versus");
    c.setScore(4, 3);
    c.serve();
    c.setPaddle("left", { cy: 540, vy: 0 });
    c.setPaddle("right", { cy: 300, vy: 0 });
    c.setBall(0, { x: 560, y: 420, vx: 620, vy: -230, spin: 480 });
    c.step(34); // ~0.28 s of real physics: curved flight, visible trail
  });
  await page.waitForTimeout(200); // let the posed state render
  await page.screenshot({ path: `${PROOF}gameplay.png` });
  await ctx.close();
  console.log("proof/gameplay.png");
}

// --- proof/game-over.png: match-over screen after a finished match -----------
{
  const ctx = await browser.newContext({ viewport: vp });
  const page = await newPage(ctx);
  await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 5 });
    c.startMatch("versus");
    c.setScore(10, 7);
    c.serve();
    // Drive a real point: ball posed beyond reach of the right paddle.
    c.setPaddle("right", { cy: 160, vy: 0 });
    c.setBall(0, { x: 1080, y: 500, vx: 980, vy: 90, spin: 0 });
    for (let i = 0; i < 60; i++) {
      c.step(12);
      if (c.snapshot().screen === "matchover") break;
    }
  });
  const s = await page.evaluate(() => window.__carom.snapshot());
  if (s.screen !== "matchover") throw new Error(`expected matchover, got ${s.screen}`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${PROOF}game-over.png` });
  await ctx.close();
  console.log("proof/game-over.png");
}

// --- proof/rally.webm: a few seconds of live rally ---------------------------
{
  const ctx = await browser.newContext({
    viewport: vp,
    recordVideo: { dir: RAW, size: vp },
  });
  const page = await newPage(ctx);
  await page.evaluate(() => {
    const c = window.__carom;
    c.reset({ seed: 11 });
    c.startMatch("versus");
    c.serve();
    c.setAutoStep(true); // real-time play for the recording
  });
  // Drive both paddles with simple trackers so the rally runs long enough to
  // show the ball accelerating across several paddle hits.
  const t0 = Date.now();
  while (Date.now() - t0 < 9000) {
    const s = await page.evaluate(() => window.__carom.snapshot());
    if (s.screen === "countdown") {
      await page.evaluate(() => window.__carom.serve());
    } else if (s.screen === "playing") {
      const b = s.ball;
      const vys = ["left", "right"].map((side) => {
        const p = s.paddles[side];
        const toward = side === "right" ? b.vx > 0 : b.vx < 0;
        const target = toward ? b.y : 360;
        const diff = target - p.cy;
        if (Math.abs(diff) < 14) return 0;
        return Math.max(-680, Math.min(680, diff * 10));
      });
      await page.evaluate(([l, r]) => {
        const c = window.__carom;
        c.setPaddle("left", { vy: l });
        c.setPaddle("right", { vy: r });
      }, vys);
    }
    await page.waitForTimeout(90);
  }
  await ctx.close(); // closing the context flushes the video
  const files = (await readdir(RAW)).filter((f) => f.endsWith(".webm"));
  if (files.length !== 1) throw new Error(`expected one webm in ${RAW}, got ${files.join(",")}`);
  await rename(`${RAW}${files[0]}`, `${PROOF}rally.webm`);
  await rm(RAW, { recursive: true, force: true });
  console.log("proof/rally.webm");
}

await browser.close();
await close();

if (errors.length) {
  console.error("page errors during capture:", errors);
  process.exit(1);
}
console.log("proof captures complete");
