import { AudioEngine } from './audio/AudioEngine';
import { Ball } from './ball/Ball';
import { Court } from './court/Court';
import { Hoop } from './court/Hoop';
import { Engine } from './engine/Engine';
import { PlayerController } from './player/PlayerController';
import { Catching } from './player/Catching';
import { Possession } from './player/Possession';
import { Shooting } from './player/Shooting';
import { HUD } from './ui/HUD';

async function main(): Promise<void> {
  const canvas = document.getElementById('app');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('missing #app canvas');

  const engine = await Engine.create(canvas);
  const player = new PlayerController();
  const ball = new Ball();
  const shooting = new Shooting(player, ball);
  engine.register(new Court());
  engine.register(new Hoop());
  engine.register(player);
  engine.register(ball);
  engine.register(shooting);
  engine.register(new Possession(player, ball, shooting));
  engine.register(new Catching(player, ball));
  engine.register(new HUD());
  engine.register(new AudioEngine());
  await engine.start();

  document.getElementById('loading')?.remove();
}

main().catch((err: unknown) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) el.textContent = `failed to start: ${String(err)}`;
});
