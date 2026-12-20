import type {NoteRecord} from '../../model/types';
import {EnhancedWorld} from './enhanced';
import {NativeWorld} from './native';

export interface WorldActions {
  open(id: string): Promise<void>;
  excerpt(id: string): Promise<string>;
  report(message: string): void;
  status(text: string, back: boolean, next: boolean): void;
  zoom(percent: number): void;
  fallback(): void;
  create(): void;
}

type Mode = 'native' | 'enhanced';

// Keep the two renderers isolated: no shared camera, mutable D3 objects or
// hidden simulation running behind the visible one.
export class WorldCanvas {
  private readonly switcher: HTMLElement;
  private readonly buttons = new Map<Mode, HTMLButtonElement>();
  private records?: NoteRecord[];
  private renderer!: NativeWorld | EnhancedWorld;
  private mode?: Mode;
  constructor(private readonly stage: HTMLElement, private readonly actions: WorldActions) {
    const doc = stage.ownerDocument;
    this.switcher = doc.createElement('div');
    this.switcher.className = 'brain-world-switch';
    this.switcher.setAttribute('role', 'group');
    this.switcher.setAttribute('aria-label', '知识世界渲染方式');
    for (const [mode, label] of [['native', '原生'], ['enhanced', '增强']] as const) {
      const button = doc.createElement('button');
      button.className = 'brain-button';
      button.type = 'button';
      button.textContent = label;
      button.onclick = () => {
        try { this.select(mode); }
        catch (error) { console.error('TheMind 3D', error); actions.fallback(); }
      };
      this.buttons.set(mode, button);
      this.switcher.append(button);
    }
    this.select('native');
    stage.append(this.switcher);
  }
  private select(mode: Mode): void {
    if (mode === this.mode) return;
    this.renderer?.destroy();
    this.renderer = mode === 'native'
      ? new NativeWorld(this.stage, this.actions)
      : new EnhancedWorld(this.stage, this.actions);
    this.mode = mode;
    for (const [id, button] of this.buttons) button.setAttribute('aria-pressed', String(id === mode));
    if (this.records) this.renderer.update(this.records);
  }
  update(records: NoteRecord[]): void {
    this.records = records;
    this.renderer.update(records);
  }
  travel(step: -1 | 1): void { this.renderer.travel(step); }
  go(id: string): void { this.renderer.go(id); }
  open(id?: string): void { this.renderer.open(id); }
  zoom(direction: -1 | 1): void { this.renderer.zoom(direction); }
  rename(from: string, to: string): void { this.renderer.rename(from, to); }
  destroy(): void {
    this.switcher.remove();
    this.renderer.destroy();
  }
}
