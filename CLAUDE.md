# First-Person Basketball

A first-person half-court basketball shootaround that runs in the browser. Low-poly, primitive-geometry art, flat colors, no external assets of any kind (models or audio). Target: 60fps in Chrome on an M-series Mac.

## Stack

- **Three.js** — rendering
- **@dimforge/rapier3d-compat** — physics (WASM, async init)
- **Vite** — dev server / bundler
- **TypeScript** — strict mode, no framework
- **lil-gui** — debug panel only

## Commands

```sh
npm run dev        # Vite dev server
npm run build      # production build
npx tsc --noEmit   # type-check (run after every milestone)
```

## Project structure

```
src/
  main.ts            # bootstrap: async engine init, system registration
  config.ts          # ALL gameplay tuning constants — the only place they live
  engine/            # renderer, physics world, fixed-timestep loop, event bus, input
  player/            # FPS controller, procedural arms, shooting, catching
  ball/              # ball rigidbody + state machine, pure ballistic shot solver
  bot/               # friendly bot: body, FSM, shooting/catching via shared systems
  court/             # floor, painted lines, hoop (backboard, rim colliders, net visual, sensors)
  ui/                # DOM-overlay HUD: shot meter, toasts, score, stats, controls, debug panel
  audio/             # WebAudio-synthesized sounds, driven entirely by events
```

## Hard rules

1. **All gameplay tuning constants live in `src/config.ts` only.** If a magic number appears anywhere else, stop and move it. The debug panel (lil-gui) binds directly to the config object, so values must be read at point of use, never cached at module load.
2. **Physics runs on a fixed 60Hz timestep** with an accumulator (clamped to avoid spiral-of-death). Rendering interpolates dynamic-body transforms between the previous and current physics state using the accumulator alpha. No ball/physics math may depend on frame rate.
3. The ball is **always a real physics projectile**. The shot meter perturbs launch velocity — it never teleports the ball or fakes outcomes.
4. No copyrighted assets. Everything is generated geometry and synthesized audio.
5. Module boundaries are contracts: modules communicate via the typed event bus and the interfaces in the approved architecture plan. Subagents own exactly one directory and may not edit files outside it.

## Milestones

- [x] **M1 — Skeleton:** Vite + TS project, render loop, fixed-timestep physics, half court with lines, hoop (backboard + rim colliders + visual net), a bouncing ball retaining ~75% bounce height. *(Committed; bounce-feel and rim-rattle verification by user pending. Debug keys: R = reset drop, G = perfect solver toss from FT line.)*
- [x] **M2 — Player:** pointer-lock mouse look, WASD + Shift sprint + Space jump, capsule rigidbody with weighty acceleration; procedural arms with sway, bob, rotational lag. *(Also delivered early by parallel subagents: full ui/HUD shell and audio/ synth module, both event/HUD_STATE-driven.)*
- [x] **M3 — Possession:** auto-pickup near loose ball, held pose, auto-dribble (hand syncs with kinematic bounce).
- [x] **M4 — Shooting** (built in main session, review-subagent pass applied before commit): hold-LMB shot meter, timing → accuracy via the analytic solver, distance/movement-scaled meter, HUD toasts, swish detection, 2/3-point scoring incl. corner threes, trajectory preview (T). **Feel-tuning iteration with the user is ongoing — this stays open for tuning until the user signs off on feel.**
- [x] **M5 — Catching:** catch volume in front of camera, ready/catch poses, screen shake, debug ball spawner (B).
- [x] **M6 — Bot + passing:** E to pass (chest/lob by distance, lead if moving), bot FSM (GET_OPEN → CALL_FOR_BALL → CATCH → DECIDE → SHOOT/PASS_BACK + CHASE), bot uses same solver (shared `ball/shotMath.ts`) + assisted catch, rebound chasing with landing prediction. Review-subagent pass applied before commit.
- [x] **M7 — Polish:** lil-gui debug panel (P, binds CONFIG live — only point-of-use values listed), audio pass (master compressor, swishVolume key, quieter footsteps), TEAMMATE/OPPONENT score toasts. Synthesized sounds, session stats, and the controls overlay (H) existed from M2.

## Phase 2 milestones (user-requested expansion, 2026-06-11)

- [x] **M8 — Mode framework:** main/pause menu (Esc), engine pause with WAIT_LOCK resume, GameMode contract + SandboxMode, ActorId widening, Bot id/setActive/reset, PlayerController.reset.
- [x] **M9 — Defenders:** guarding AI on the player→rim line, close-outs, hand-up contest inside contestRadius feeding a 0..1 contest level that shrinks the shot-meter windows (meter.contestWindowPenalty); "Practice vs Defender" sandbox menu entry; defender plays no offense until M10 match rules. Bot aim fixes landed alongside (no shooting from behind the board/under the rim; drives to nearest legal spot; gentler miss model).
- [x] **M10 — 1v1 match mode:** player vs the defender, first-to-11 (CONFIG.match), check-ball at the top after makes (make-it-take-it), live role flips on rebounds/steals, defender offense (fetch → drive → shoot via shared pipeline, competitive rebounding gated off sandbox), match scoreboard HUD, win screen via menu title. Defender made ball-aware the same session (positions between ball and rim, whoever attacks).
- [x] **M10.5 — Steals (user-requested):** pokes knock the ball loose (Ball.knockLoose + ball:stolen event). Defender jabs low/dribbled balls in reach (cadence × chance, can't strip a lifted shot); player steals by facing the carried ball in reach for playerDwellSec. CONFIG.steal.
- [x] **M11 — 2v2:** player + teammate vs two defenders. Marks (def1→player, def2→teammate), on-ball press + pokes vs own mark, sag off-ball, 'support' spacing role for the non-carrier, teammate help defense (Bot.setOpponents → ball-line guard), team possession rules in Match2v2. **Steal root-cause fixed alongside:** defense positioning held the ball at guardOffset 1.5m > 0.95m poke reach — on-ball defense now presses to the ball; reach is horizontal with the low-ball gate.

After each milestone: `npx tsc --noEmit`, commit with a descriptive message, tick the checkbox above, and tell the user what to test in the browser.

## Process notes

- Milestone 4 (shooting) and physics tuning are **never** parallelized to subagents.
- Parallel subagents are used only for independent modules with frozen interfaces (court polish, ui/, audio/, bot visual body), each confined to its own directory.
- A review subagent runs after M4 and M6 checking for: physics outside the fixed timestep, hardcoded tuning constants, frame-rate-dependent math, module-boundary violations.

## Plan amendments (approved 2026-06-11)

- Rim collider centers sit on a circle of radius `rimInnerRadius + rimTubeRadius` (0.2496m) — the tube centerline of a torus whose opening is 0.2286m. The visual torus uses the same two config values.
- Rim collider count defaults to **24** (`CONFIG.hoop.rimColliderCount`).
- Out-of-bounds rule: sensor ring beyond the apron (plus under-floor catcher) emits `ball:outOfBounds`; the ball respawns at the free-throw line after `CONFIG.oob.respawnDelaySec` (1s) and emits `ball:respawned`. Both events are in the `GameEvents` map.

## Status

M2 committed. Frozen contracts: `src/engine/types.ts` (GameEvents, EngineContext, GameSystem), `src/engine/hudState.ts` (HudState — gameplay writes, ui reads), `src/ball/Ball.ts` (BallApi), `src/ball/shotSolver.ts` (pure solver). The arms pose data/FSM live in `src/player/ArmPoses.ts` + `Arms.ts`; clips carry `release`/`attach` event keys for M4/M5 timing via `Arms.playClip(name, onEvent)`. Subagent wishlist (config keys for M7 debug panel): ui.meterHeightPx, ui.toastFadeSec, ui.streakHotThreshold; audio.swishVolume, per-surface impact volumes, audio.landedRefSpeed, audio.footstepRefSpeed, audio.respawnBlipVolume. M3–M5 committed. M4 feel pass 1 applied (forgiving meter baseline, dotted preview, ball-tracking dribble hand, cupped shot poses) — user signed off "fine for now", further feel tuning deferred until after M5+. Audio polish deferred to M7 at user request. M6 committed (BotBody by subagent against `src/bot/types.ts` BotBodyApi; review subagent caught backwards facing math, render-rate facing feeding launch origins, off-position bot shot solve — all fixed pre-commit). HUD possession indicator added at user request. Known M6 deliberate choices: passes don't score (phase 1), airborne passing allowed, bot scores excluded from player scoreboard. Bot behavior fix passes committed (positional shoot/pass decision, DRIVE state, turn snapping, windup facing, no shooting from behind the board).

**All milestones complete** (M1–M7 phase 1, M8–M11 phase 2 + M10.5 steals). Menu modes: Sandbox Shootaround, Practice vs Defender, 1v1 Match, 2v2 Match. Open items for future sessions: defenders don't pass to each other on offense (carrier attacks solo); G-key debug shot still scores in match modes (debug tool); two kinematic bodies (teammate/defenders) can briefly overlap in crowds; corner-3 scoring rule handled but not visually distinct on the floor. Pending user verification: steal press fix, 2v2 feel, M7 debug panel/audio.

## Related projects

- **Unity port**: `~/first-person-basketball-unity` — full Unity 6 (URP) C# port of all milestones, runtime-built world, two-tier visuals (procedural + Mixamo upgrade path). See its README for setup. Written 2026-06-12 without a local Unity install; pending first-compile verification by the user.
