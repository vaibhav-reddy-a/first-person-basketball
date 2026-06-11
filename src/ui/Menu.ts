/**
 * Main/pause menu overlay. Pure DOM, pointer-events enabled (it sits above
 * the canvas and the pointer is unlocked whenever it shows). Knows nothing
 * about gameplay: it renders entries and fires callbacks.
 */

export interface MenuEntry {
  id: string;
  label: string;
  enabled: boolean;
  note?: string;
}

export interface MenuCallbacks {
  onSelect(modeId: string): void;
  onResume(): void;
}

export class Menu {
  private root!: HTMLElement;
  private titleEl!: HTMLElement;
  private resumeBtn!: HTMLButtonElement;

  constructor(
    private readonly entries: MenuEntry[],
    private readonly callbacks: MenuCallbacks,
  ) {}

  mount(): void {
    const style = document.createElement('style');
    style.textContent = MENU_CSS;
    document.head.appendChild(style);

    this.root = document.createElement('div');
    this.root.className = 'menu-root';

    const panel = document.createElement('div');
    panel.className = 'menu-panel';

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'menu-title';
    this.titleEl.textContent = 'FIRST-PERSON BASKETBALL';
    panel.appendChild(this.titleEl);

    this.resumeBtn = document.createElement('button');
    this.resumeBtn.className = 'menu-btn menu-btn--resume';
    this.resumeBtn.textContent = 'RESUME';
    this.resumeBtn.addEventListener('click', () => this.callbacks.onResume());
    panel.appendChild(this.resumeBtn);

    for (const e of this.entries) {
      const btn = document.createElement('button');
      btn.className = 'menu-btn';
      btn.textContent = e.label;
      if (e.note) {
        const note = document.createElement('span');
        note.className = 'menu-note';
        note.textContent = e.note;
        btn.appendChild(note);
      }
      btn.disabled = !e.enabled;
      btn.addEventListener('click', () => {
        if (e.enabled) this.callbacks.onSelect(e.id);
      });
      panel.appendChild(btn);
    }

    const hint = document.createElement('div');
    hint.className = 'menu-hint';
    hint.textContent = 'Esc opens this menu in game';
    panel.appendChild(hint);

    this.root.appendChild(panel);
    document.body.appendChild(this.root);
  }

  show(kind: 'main' | 'pause', title?: string): void {
    this.resumeBtn.style.display = kind === 'pause' ? '' : 'none';
    this.titleEl.textContent =
      title ?? (kind === 'pause' ? 'PAUSED' : 'FIRST-PERSON BASKETBALL');
    this.root.classList.add('visible');
  }

  hide(): void {
    this.root.classList.remove('visible');
  }
}

const MENU_CSS = `
.menu-root {
  position: fixed; inset: 0; z-index: 20;
  display: none;
  align-items: center; justify-content: center;
  background: rgba(10, 13, 18, 0.62);
  font-family: system-ui, -apple-system, sans-serif;
  -webkit-user-select: none; user-select: none;
}
.menu-root.visible { display: flex; }
.menu-panel {
  display: flex; flex-direction: column; gap: 10px;
  min-width: 320px; padding: 28px 32px;
  background: rgba(18, 22, 28, 0.92);
  border-radius: 14px;
  text-align: center;
}
.menu-title {
  margin-bottom: 14px;
  color: #f5f0e6;
  font-size: 17px; font-weight: 700; letter-spacing: 0.22em;
}
.menu-btn {
  position: relative;
  padding: 12px 18px;
  border: 0; border-radius: 9px;
  background: #2b333d; color: #e8eaed;
  font: 600 14px/1 system-ui; letter-spacing: 0.08em;
  cursor: pointer;
  transition: background 0.12s ease, transform 0.06s ease;
}
.menu-btn:hover:not(:disabled) { background: #3a4654; transform: translateY(-1px); }
.menu-btn:disabled { opacity: 0.38; cursor: default; }
.menu-btn--resume { background: #3c6fd1; }
.menu-btn--resume:hover { background: #4b7ee0; }
.menu-note {
  position: absolute; right: 12px; top: 50%;
  transform: translateY(-50%);
  font-size: 10px; letter-spacing: 0.1em; color: #9aa4b0;
}
.menu-hint {
  margin-top: 12px;
  font-size: 12px; color: #8e98a4;
}
`;
