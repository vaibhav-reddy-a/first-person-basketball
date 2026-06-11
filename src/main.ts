import { AudioEngine } from './audio/AudioEngine';
import { Ball } from './ball/Ball';
import { Bot } from './bot/Bot';
import { Defender } from './bot/Defender';
import { Court } from './court/Court';
import { Hoop } from './court/Hoop';
import { Engine } from './engine/Engine';
import { Match1v1 } from './modes/Match1v1';
import { Match2v2 } from './modes/Match2v2';
import { ModeManager } from './modes/ModeManager';
import { SandboxMode } from './modes/SandboxMode';
import { PlayerController } from './player/PlayerController';
import { Catching } from './player/Catching';
import { Passing } from './player/Passing';
import { Possession } from './player/Possession';
import { Shooting } from './player/Shooting';
import { DebugPanel } from './ui/DebugPanel';
import { HUD } from './ui/HUD';

async function main(): Promise<void> {
  const canvas = document.getElementById('app');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('missing #app canvas');

  const engine = await Engine.create(canvas);
  const player = new PlayerController();
  const ball = new Ball();
  const bot = new Bot(player, ball);
  const defender = new Defender(player, bot, ball, 'def1', 'player');
  const defender2 = new Defender(player, bot, ball, 'def2', 'bot');
  const shooting = new Shooting(player, ball);
  const passing = new Passing(player, ball, bot, shooting);
  shooting.blockedBy = () => passing.active;
  shooting.contestLevel = () =>
    Math.max(defender.contestLevel(), defender2.contestLevel());
  engine.register(new Court());
  engine.register(new Hoop());
  engine.register(player);
  engine.register(ball);
  engine.register(shooting);
  engine.register(passing);
  engine.register(new Possession(player, ball, shooting, passing));
  engine.register(new Catching(player, ball));
  engine.register(bot);
  engine.register(defender);
  engine.register(defender2);
  engine.register(
    new ModeManager(engine, { player, ball, teammate: bot, defender, defender2 }, [
      new SandboxMode(false),
      new SandboxMode(true),
      new Match1v1(),
      new Match2v2(),
    ]),
  );
  engine.register(new HUD());
  engine.register(new DebugPanel());
  engine.register(new AudioEngine());
  await engine.start();

  document.getElementById('loading')?.remove();
}

main().catch((err: unknown) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) el.textContent = `failed to start: ${String(err)}`;
});
