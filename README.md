# Carom

A neon, top-down paddle duel for the browser. Two paddles face each other
across a dark field; a ball ricochets between them, off the walls, and off a
pair of fixed amber pillars in the middle. First to 11 points wins, and you
must lead by 2.

Carom is a duel of angles: the paddle's motion at the moment it strikes the
ball adds **spin**, curving the ball's flight afterward — swipe through contact
to bend shots around the pillars or wrong-foot your opponent. Every paddle hit
also speeds the ball up, so rallies escalate.

Everything is drawn in code (Canvas 2D), all audio is synthesized with the Web
Audio API, and there is no backend and no network access at runtime.

## Install

```
npm ci
```

## Run in development

```
npm run dev
```

Rebuilds on change and serves the game at http://localhost:4173/.

## Production build

```
npm run build
```

Produces the complete static site in `dist/` (an `index.html` plus a bundled
`bundle.js`). Serve `dist/` as-is from any static file server:

```
npm run serve    # serves dist/ at http://localhost:4173/
```

## Controls

Keyboard only.

| Context | Keys |
| --- | --- |
| Menus | `↑`/`↓` or `W`/`S` move, `Enter`/`Space` confirm, `Esc` back |
| Solo | `W`/`S` or `↑`/`↓` move your paddle (left) |
| Versus | player one `W`/`S`, player two `↑`/`↓` |
| During a match | `Esc` or `P` pause |
| Anywhere | `M` mute, `` ` `` toggle the debug overlay |

## Debug and automation API

The game exposes `window.__carom` (see `specs/instrumentation.md`) for driving
and inspecting it from code: seeded `reset`, fixed-timestep `step(ticks)` at
120 Hz, `snapshot()`, scenario controls (`startMatch`, `serve`, `setScore`,
`setPaddle`, `setBall`, `setAiControl`), and input injection (`keyDown`,
`keyUp`, `press`). A read-only on-screen overlay of the live internal state is
toggled with the backtick key.

## Scripts

- `npm run build` — production build into `dist/`
- `npm run dev` — watch + serve for development
- `npm run serve` — serve `dist/` statically
- `npm run check` — TypeScript typecheck
- `npm run smoke` — Playwright smoke test driving the built game
- `npm run proof` — regenerate the `proof/` screenshots and rally clip

## Proof of implementation

`proof/` holds captures from the built game: the title menu, a live rally, the
match-over screen, and a short recording of a rally (`rally.webm`).
