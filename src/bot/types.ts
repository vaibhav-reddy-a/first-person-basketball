import type * as THREE from 'three';

/**
 * Frozen contract between Bot (FSM/gameplay, main session) and BotBody
 * (visuals). The body is purely visual: Bot positions/rotates `group` and
 * calls setPose/update; the body never touches physics or the event bus.
 */
export type BotPose = 'idle' | 'jog' | 'call' | 'hold' | 'catch' | 'shoot';

export interface BotBodyApi {
  /** Root object; Bot adds it to the scene and drives its transform. */
  readonly group: THREE.Group;
  /** Switch the procedural pose (transitions should blend, not snap). */
  setPose(pose: BotPose): void;
  /** Advance procedural animation. speedH drives the jog cycle. */
  update(dt: number, speedH: number): void;
}
