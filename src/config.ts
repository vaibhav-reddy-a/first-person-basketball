// All gameplay tuning constants live here and ONLY here.
// The debug panel (lil-gui) binds directly to this object — read values at
// point of use, never cache them at module load.

export const CONFIG = {
  physics: {
    gravityScale: 1.0, // multiplies 9.81; raise if arcs feel floaty (solver consumes the same g)
    fixedDt: 1 / 60,
    maxSubSteps: 5, // spiral-of-death guard
    maxFrameTime: 0.25, // clamp on per-frame wall time (s)
  },

  court: {
    width: 15.24, // x extent, sideline to sideline
    length: 14.33, // z extent, baseline (z=0) to half-court line
    apron: 2.0, // walkable margin beyond the lines
    floorFriction: 0.8,
    floorRestitution: 0.866, // combines with ball via Average; bounce height ratio ≈ e²
    lineWidth: 0.05,
    keyWidth: 4.9,
    keyLength: 5.8, // baseline to free-throw line (z of the FT line)
    ftCircleRadius: 1.8,
    threePointRadius: 6.75,
    cornerThreeOffset: 0.9, // corner-3 line distance in from the sideline
    centerCircleRadius: 1.8,
  },

  hoop: {
    rimHeight: 3.05,
    rimInnerRadius: 0.2286, // radius of the opening
    rimTubeRadius: 0.021,
    rimColliderCount: 24, // spheres approximating the torus; centers at rimInnerRadius + rimTubeRadius
    rimRestitution: 0.55,
    rimFriction: 0.6,
    rimCenterZ: 1.575, // rim center distance from the baseline
    boardFaceOffset: 0.375, // rim center to backboard face
    boardWidth: 1.83,
    boardHeight: 1.07,
    boardThickness: 0.04,
    boardBottomY: 2.9,
    boardRestitution: 0.7,
    boardFriction: 0.5,
    netDepth: 0.45,
    netBottomRadius: 0.13,
    netStrands: 12,
    scoreSensorRadius: 0.17,
    scoreSensorTopOffset: 0.06, // above the rim plane
    scoreSensorBottomOffset: 0.18, // below the rim plane
  },

  ball: {
    radius: 0.1213,
    mass: 0.62,
    restitution: 0.866,
    friction: 0.6,
    linearDamping: 0, // MUST stay 0: the shot solver assumes pure ballistics
    angularDamping: 0.4,
    spawn: { x: 0.4, y: 4.0, z: 5.8 }, // M1 drop point above the free-throw line
    bounceEventMinSpeed: 0.6, // suppress micro-bounce event spam
    bounceEventCooldownTicks: 4,
    selfGrabGraceSec: 0.4, // shooter can't instantly re-grab after release
  },

  shot: {
    launchAngleNearDeg: 55, // higher arc at the rim...
    launchAngleFarDeg: 47, // ...flattening out at three-point range
    maxLaunchAngleDeg: 72,
    targetHeightEps: 0.02, // aim point above the rim plane
    depthBias: 0.03, // aim slightly past rim center, toward the back rim
    backspinRadPerSec: 12.6, // ~2 rev/s
    descentMargin: 0.1, // extra slack in the d·tanθ > 2h descending-entry check
    // Meter error e (−1.5..1.5) → launch perturbation. Early = slow + flat =
    // front rim; late = fast + high = long off the back iron.
    speedErrorScale: 0.05, // velocity multiplier per unit e
    angleErrorScaleDeg: 2.5, // launch angle delta per unit e
    yawSigmaPerErrorDeg: 1.2, // lateral gaussian scatter per |e|
    yawSigmaMoveDeg: 0.8, // baseline scatter added when moving
    yawSigmaAirDeg: 1.4, // baseline scatter added when airborne
    fallbackTossUp: 4.2, // point-blank under the rim: no ballistic solution exists
    fallbackTossForward: 0.8,
    pocket: { x: 0.12, y: -0.12, z: -0.4 }, // ball position while charging (camera space)
    release: { x: 0.14, y: 0.2, z: -0.42 }, // ball position at release (camera space)
    gatherTimeSec: 0.22, // dribble -> pocket blend at charge start
  },

  meter: {
    perfectCenter: 0.82, // perfect release point, near the top
    perfectHalfBase: 0.07, // generous when planted — penalties carry the difficulty
    goodHalfBase: 0.16,
    chargeTimeNear: 1.25, // seconds 0->1 at point blank...
    chargeTimeFar: 0.78, // ...faster at the arc
    windowShrinkFar: 0.6, // window scale at three-point range
    movePenaltyWindow: 0.75, // window scale while moving
    airPenaltyWindow: 0.6, // window scale while airborne
    moveSpeedThreshold: 0.8,
    maxError: 1.5, // |e| clamp
    contestWindowPenalty: 0.55, // window scale at a fully closed-out contest
  },

  scoring: {
    topSensorMinDownSpeed: 0.5, // must cross the top sensor descending
    scoreWindowSec: 1.0, // max top->bottom sensor delay
  },

  oob: {
    respawnDelaySec: 1.0,
    sensorMargin: 1.0, // sensor distance beyond the apron
    sensorThickness: 4.0,
    sensorHeight: 30.0,
    respawn: { x: 0, y: 1.6, z: 5.8 }, // free-throw line
  },

  player: {
    capsuleRadius: 0.3,
    capsuleHalfHeight: 0.6, // cylinder half-length; total height = 2*(hh + r) = 1.8
    eyeHeight: 1.68,
    spawn: { x: 0, z: 9.5 },
    walkSpeed: 4.2,
    sprintSpeed: 6.6,
    groundAccel: 38, // m/s² toward target velocity — "slightly weighty"
    airAccel: 8,
    jumpSpeed: 3.9, // ≈0.78m apex
    mouseSensitivity: 0.0022, // rad per px
    pitchClampDeg: 87,
    groundProbeExtra: 0.12,
    strideLength: 1.9, // meters per full bob cycle
    landedEventMinSpeed: 3.0,
  },

  arms: {
    shoulder: { x: 0.22, y: -0.2, z: -0.08 }, // camera space, x mirrored for left
    upperArmLength: 0.3,
    forearmLength: 0.28,
    limbRadius: 0.05,
    handSize: 0.095,
    poseSpringOmega: 13, // rad/s; higher = snappier pose blending
    bobAmpX: 0.02,
    bobAmpY: 0.028,
    lagTrail: 0.65, // how much of a look delta the arms initially lag behind
    lagStiffness: 90,
    lagDamping: 16,
    lagYawMax: 0.16, // radians
    lagPitchMax: 0.12,
    breatheAmp: 0.006,
    breatheHz: 0.35,
    movingSpeedThreshold: 0.5,
  },

  possession: {
    pickupRadius: 1.3, // auto-grab a FREE ball within this distance
    dribblePeriodSec: 0.8,
    dribbleTopY: 0.95, // ball center at the top of the dribble
    anchorRight: 0.38, // dribble spot relative to the player, in yaw space
    anchorForward: 0.45,
    carry: { right: 0.12, forward: 0.42, up: 0.3 }, // airborne chest cradle
    handSyncAmp: 0.12, // right-hand vertical travel following the dribble
  },

  pass: {
    lobDistance: 6.0, // beyond this, lob instead of chest pass
    chestAngleDeg: 12,
    lobAngleDeg: 40,
    leadFactor: 1.0, // how much of receiver velocity × flight time to lead
    backspinRadPerSec: 6,
    holdOffset: { x: 0.0, y: -0.22, z: -0.42 }, // ball at chest during windup (camera space)
    receiverChestOffset: 0.4, // aim height above receiver capsule center
    fallbackSpeed: 4, // degenerate solve: soft toss toward the receiver
    fallbackUp: 2.5,
  },

  bot: {
    jogSpeed: 3.2,
    capsuleRadius: 0.3,
    capsuleHalfHeight: 0.6,
    chestHeight: 1.3, // ball hold/catch height above feet
    spots: [
      // get-open destinations the bot picks from (world x/z)
      { x: 4.5, z: 4.5 },
      { x: -4.5, z: 4.5 },
      { x: 5.5, z: 2.2 },
      { x: -5.5, z: 2.2 },
      { x: 0, z: 7.5 },
    ],
    spawn: { x: 4.5, z: 4.5 },
    arriveRadius: 0.5,
    callDelaySec: 2.0, // player holding this long -> raise hand + call
    decideDelaySec: 0.9, // pause after catching before shoot/pass decision
    shootMaxDist: 7.5,
    minShootDist: 1.0, // too close to the rim for a real arc — drive out instead
    minShootZ: 2.0, // never shoot from behind/level with the board
    passBias: 1.0, // pass back only if the player is this much closer to the rim
    makeProbNear: 0.88, // shot success probability at the rim...
    makeProbFar: 0.55, // ...at three-point range
    missErrorMin: 0.35, // |e| range on a miss — rattles and lip-outs, not airballs
    missErrorMax: 0.85,
    catchRadius: 0.9, // assisted catch sphere at the chest
    grabRadius: 1.2, // loose-ball pickup reach
    shootWindupSec: 0.35,
    passWindupSec: 0.25,
    shootReleaseHeight: 1.95, // ball leaves above the head
    keepDistance: 1.1, // bot stops short of the player instead of shoving
    grabGuardSec: 0.5, // pause before re-catching after releasing
    holdForward: 0.35, // held ball distance in front of the chest
    shootPullback: 0.2, // ball pulls in toward the head during shot windup
    colliderFriction: 0.5,
    faceLerpRate: 10, // facing smoothing (fixed-step; affects launch origins)
    chaseBias: 0.5, // bot must be this much closer than the player to chase a loose ball
  },

  defender: {
    speed: 5.6, // a touch under player sprint — beatable with a move
    guardOffset: 1.5, // stands this far from the ball, toward the rim
    contestRadius: 2.2, // hand up + meter pressure inside this range
    keepDistance: 0.9, // stop-short so the kinematic body can't shove
    spawn: { x: 0, z: 3.5 },
    jerseyColor: 0x2f9e8f, // teal — reads as the other team
    minGuardZ: 0.8, // never positions behind the baseline area
    stallSec: 0.8, // blocked on offense this long -> pick a new attack spot
  },

  steal: {
    reach: 0.95, // 3D hand reach from the stealer to the ball
    defenderIntervalSec: 0.7, // defender poke attempt cadence while in reach
    defenderChance: 0.35, // base poke chance...
    idleSpeedThreshold: 0.8, // ...ramping up while the holder stands and dribbles
    idleRampPerSec: 0.12, // +chance per second of stationary dribbling
    idleChanceMax: 0.85,
    defenderMaxBallY: 1.2, // defender can only poke a low/dribbled ball
    playerDwellSec: 3.0, // stay on the carrier this long (cumulative) to take it
    playerFacingCos: 0.5, // ball must be within ~60° of view center
    blockMinBallY: 1.55, // airborne + ball above this = instant deflection (block)
    blockPokeUp: 0.3, // blocked balls go down-and-away, not up
    pokeSpeed: 2.2, // knocked-loose ball pops toward the poker...
    pokeUp: 1.2, // ...with a little hop
  },

  match: {
    targetScore: 11,
    makeItTake: true, // scorer keeps possession; false = alternate
    checkSpot: { x: 0, y: 1.2, z: 9.0 }, // check-ball position at the top
  },

  catch: {
    radius: 0.6, // catch sphere radius ("~1.2m sphere")
    ahead: 0.8, // sphere center this far in front of the camera
    heightOffset: -0.35, // below eye level — chest height
    readyRadius: 4.0, // approaching ball inside this -> READY_TO_CATCH pose
    shakeAmp: 0.035, // camera shake on catch
    shakeDurationSec: 0.18,
    spawner: {
      minDist: 6,
      maxDist: 9,
      coneDeg: 40, // spawn direction spread around player facing
      height: 1.6,
      lobAngleDeg: 52,
      courtMargin: 1.0, // clamp spawn inside the court (avoid OOB sensors)
    },
  },

  ui: {
    toastDurationSec: 1.2,
  },

  audio: {
    masterVolume: 0.5,
    bounceMinPitch: 70, // Hz at zero impact speed
    bouncePitchPerSpeed: 14, // Hz per m/s of impact
    bounceRefSpeed: 8, // impact speed mapping to full gain
    footstepVolume: 0.2,
    swishVolume: 0.9, // the make is the payoff — let it sing
  },

  debug: {
    tossRelease: { x: 0, y: 2.0, z: 5.8 }, // G-key solver toss origin (free-throw line)
    trajectoryPreviewDefault: true, // T toggles while charging
  },
};

export type GameConfig = typeof CONFIG;
