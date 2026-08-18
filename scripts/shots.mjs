// Visual check: capture every screen to /tmp/opencode/shots for eyeballing.
import { chromium } from "playwright";
import { startServer } from "../serve.mjs";

const { url, close } = await startServer("dist", 4174);
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.error("pageerror:", e.message));
await page.goto(url);
await page.waitForFunction(() => window.__carom);
await page.waitForTimeout(300);

await page.screenshot({ path: "/tmp/opencode/shots/01-title.png" });

await page.evaluate(() => {
  const c = window.__carom;
  c.press("ArrowDown");
  c.press("ArrowDown");
  c.press("Enter");
});
await page.waitForTimeout(150);
await page.screenshot({ path: "/tmp/opencode/shots/02-howto.png" });

await page.evaluate(() => {
  const c = window.__carom;
  c.reset({ seed: 3 }); // back to title with the selection on SOLO
  c.press("Enter");
  c.step(18); // partway through the countdown
});
await page.waitForTimeout(150);
await page.screenshot({ path: "/tmp/opencode/shots/03-countdown.png" });

await page.evaluate(() => {
  const c = window.__carom;
  c.reset({ seed: 9 });
  c.startMatch("versus");
  c.setScore(4, 3);
  c.serve();
  c.setPaddle("left", { cy: 540, vy: 0 });
  c.setPaddle("right", { cy: 300, vy: 0 });
  c.setBall(0, { x: 560, y: 420, vx: 620, vy: -230, spin: 480 });
  c.step(34);
});
await page.waitForTimeout(150);
await page.screenshot({ path: "/tmp/opencode/shots/04-gameplay.png" });

await page.evaluate(() => window.__carom.press("Backquote"));
await page.waitForTimeout(100);
await page.screenshot({ path: "/tmp/opencode/shots/05-overlay.png" });

await page.evaluate(() => window.__carom.press("KeyP"));
await page.waitForTimeout(100);
await page.screenshot({ path: "/tmp/opencode/shots/06-paused.png" });

await page.evaluate(() => {
  const c = window.__carom;
  c.press("Escape");
  c.reset({ seed: 5 });
  c.startMatch("versus");
  c.setScore(10, 7);
  c.serve();
  c.setPaddle("right", { cy: 160, vy: 0 });
  c.setBall(0, { x: 1080, y: 500, vx: 980, vy: 90, spin: 0 });
  for (let i = 0; i < 40; i++) {
    c.step(12);
    if (c.snapshot().screen === "matchover") break;
  }
});
await page.waitForTimeout(150);
await page.screenshot({ path: "/tmp/opencode/shots/07-matchover.png" });

await browser.close();
await close();
console.log("shots done");
