# First-Person Basketball

A first-person basketball game that runs entirely in the browser — **zero external assets**: every model is generated geometry, every sound is synthesized WebAudio, and the ball is always a real physics projectile.

**Play modes:** free shootaround with a passing teammate · practice vs an active defender · 1v1 to 11 (make-it-take-it, live steals) · full **2v2** with help defense.

## Highlights

- **Real ballistics** — an analytic shot solver computes launch velocity; the hold-to-shoot meter perturbs it based on timing, distance, movement, and defender contest level. Nothing is faked or teleported.
- **Fixed-timestep physics** (Rapier WASM, 60 Hz with interpolated rendering) — gameplay is frame-rate independent.
- **AI players** built on a shared FSM: get-open/call-for-ball offense, rebound chasing with landing prediction, on-ball defense with close-outs, contests, pokes and steals, plus off-ball marks and help rotation in 2v2.
- **Procedural everything** — court, hoop with rim colliders and net, first-person arms with sway/bob/lag, synthesized bounce/swish/crowd audio driven by a typed event bus.
- **Single source of tuning truth** — every gameplay constant lives in `src/config.ts`, live-editable in-game via the debug panel.

## Controls

| Input | Action |
|---|---|
| WASD / Shift / Space | Move / sprint / jump |
| Mouse (pointer lock) | Look |
| Hold LMB | Shot meter — release at the sweet spot |
| E | Pass (chest or lob, leads a moving teammate) |
| T / B / R | Trajectory preview / spawn ball / reset |
| P / H / Esc | Debug panel / controls overlay / menu |

## Run it

```bash
npm install
npm run dev        # Vite dev server
npm run build      # production build
```

Requires a WebGL2 browser; targets 60 fps.

## Stack

Three.js · @dimforge/rapier3d-compat · TypeScript (strict) · Vite · lil-gui — no game engine, no framework.

## License

MIT © Vaibhav Reddy A
