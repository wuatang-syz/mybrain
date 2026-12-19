import {renamePath, VAULT_ROOT} from '../../graph/directory';
import type {Position} from '../../graph/world-layout';

export interface Viewpoint {
  id: string;
  eye: Position;
  target: Position;
}
export class WorldHistory {
  private items: Viewpoint[] = [];
  private index = -1;
  get current(): Viewpoint | undefined {
    return this.items[this.index];
  }
  get canBack(): boolean {
    return this.index > 0;
  }
  get canNext(): boolean {
    return this.index + 1 < this.items.length;
  }
  visit(next: Viewpoint, replace = false): void {
    if (replace && this.current) this.items[this.index] = next;
    else {
      this.items.splice(this.index + 1, Infinity, next);
      if (this.items.length > 100) this.items.shift();
      this.index = this.items.length - 1;
    }
  }
  travel(step: -1 | 1): Viewpoint | undefined {
    if (!this.items[this.index + step]) return;
    this.index += step;
    return this.current;
  }
  rename(from: string, to: string): void {
    for (const entry of this.items) entry.id = renamePath(entry.id, from, to);
  }
  prune(valid: (id: string) => boolean, home: Viewpoint): void {
    const current = this.current;
    this.items = this.items.filter((item) => item.id === VAULT_ROOT || item === current || valid(item.id));
    this.index = current ? this.items.indexOf(current) : -1;
    if (!current || !valid(current.id)) this.visit(home, true);
  }
}

// Native graph click events can be pointerup events with detail=0. Match by path instead.
export class WorldClicks {
  private pending?: {id: string; timer: ReturnType<typeof setTimeout>};
  constructor(
    private readonly focus: (id: string) => void,
    private readonly open: (id: string) => void
  ) {}
  hit(id: string): void {
    const second = this.pending?.id === id;
    this.clear();
    if (second) {
      this.open(id);
      return;
    }
    this.pending = {
      id,
      timer: setTimeout(() => {
        this.pending = undefined;
        this.focus(id);
      }, 260),
    };
  }
  clear(): void {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
  }
}
