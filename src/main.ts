import { Ball } from './ball/Ball';
import { Court } from './court/Court';
import { Hoop } from './court/Hoop';
import { Engine } from './engine/Engine';

async function main(): Promise<void> {
  const canvas = document.getElementById('app');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('missing #app canvas');

  const engine = await Engine.create(canvas);
  engine.register(new Court());
  engine.register(new Hoop());
  engine.register(new Ball());
  await engine.start();

  document.getElementById('loading')?.remove();
}

main().catch((err: unknown) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) el.textContent = `failed to start: ${String(err)}`;
});
