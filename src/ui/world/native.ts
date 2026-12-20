import ForceGraph3D, {type ForceGraph3DInstance} from '3d-force-graph';
import {Vector3} from 'three';
import type {TrackballControls} from 'three/examples/jsm/controls/TrackballControls.js';
import {VAULT_ROOT} from '../../graph/directory';
import type {NoteRecord} from '../../model/types';
import type {WorldActions} from './index';
import {nativeData, type NativeNote} from './native-data';
import {WorldClicks, WorldHistory, type Viewpoint} from './navigation';

function mountGraph(host: HTMLElement): ForceGraph3DInstance {
  const scope = window as Window & {scene?: unknown};
  const old = Object.getOwnPropertyDescriptor(scope, 'scene');
  try {
    return new ForceGraph3D(host);
  } finally {
    if (old) Object.defineProperty(scope, 'scene', old);
    else delete scope.scene;
  }
}

export class NativeWorld {
  private readonly host: HTMLElement;
  private readonly graph: ForceGraph3DInstance;
  private readonly controls: TrackballControls;
  private readonly observer: ResizeObserver;
  private readonly visibility: IntersectionObserver;
  private readonly history = new WorldHistory();
  private readonly clicks: WorldClicks;
  private records?: NoteRecord[];
  private notes = new Map<string, NativeNote>();
  private titles = new Map<string, string>();
  private home?: Viewpoint;
  private empty?: HTMLElement;
  private pending?: string;
  private follow?: NativeNote;
  private disposed = false;

  constructor(stage: HTMLElement, private readonly actions: WorldActions) {
    const doc = stage.ownerDocument;
    const host = this.host = doc.createElement('div');
    host.className = 'brain-starfield brain-native-world';
    stage.append(host);
    this.clicks = new WorldClicks(id => this.go(id), id => this.open(id));
    // Match the large-graph example. Dimensions adapt to the containing leaf.
    // No force, mesh, line, lighting, control or camera overrides on startup.
    this.graph = mountGraph(host)
      .width(Math.max(1, stage.clientWidth))
      .height(Math.max(1, stage.clientHeight))
      .nodeAutoColorBy('user')
      .nodeLabel(node => {
        const note = node as NativeNote;
        const label = doc.createElement('span');
        label.textContent = note.user + ': ' + note.title;
        return label;
      })
      .onNodeClick(node => this.clicks.hit(String(node.id)))
      .onEngineTick(this.tick);
    this.controls = this.graph.controls() as TrackballControls;
    this.controls.addEventListener('change', this.changed);
    this.controls.addEventListener('start', this.release);
    this.graph.renderer().domElement.addEventListener('webglcontextlost', this.lost);
    this.observer = new ResizeObserver(() => {
      if (!this.disposed && stage.clientWidth && stage.clientHeight) {
        this.graph.width(stage.clientWidth).height(stage.clientHeight);
      }
    });
    this.observer.observe(stage);
    this.visibility = new IntersectionObserver(([entry]) => {
      if (this.disposed || !entry) return;
      if (entry.isIntersecting) this.graph.resumeAnimation();
      else this.graph.pauseAnimation();
    });
    this.visibility.observe(host);
  }

  private lost = () => { if (!this.disposed) this.actions.fallback(); };
  private release = () => { this.follow = undefined; };
  private snapshot(id: string): Viewpoint {
    return {id, eye: this.graph.camera().position.clone(), target: this.controls.target.clone()};
  }
  private changed = () => {
    if (!this.home || this.disposed) return;
    const distance = this.graph.camera().position.distanceTo(this.controls.target);
    this.actions.zoom(100 * new Vector3().copy(this.home.eye).distanceTo(this.home.target) / Math.max(0.1, distance));
  };
  private tick = () => {
    if (this.disposed || !this.notes.size) return;
    if (!this.home) {
      // Capture the library's actual opening camera after graphData is bound.
      this.home = this.snapshot(VAULT_ROOT);
      this.history.visit(this.home, true);
      this.changed();
    }
    if (this.pending) {
      const id = this.pending;
      this.pending = undefined;
      this.go(id);
    }
    if (this.follow) {
      const delta = this.point(this.follow).sub(this.controls.target);
      this.graph.camera().position.add(delta);
      this.controls.target.add(delta);
    }
  };
  private point(n: NativeNote): Vector3 {
    return new Vector3(n.x, n.y, n.z);
  }
  update(records: NoteRecord[]): void {
    if (this.records?.length === records.length && records.every((r, i) => r === this.records![i])) return;
    this.records = records;
    this.clicks.clear();
    const data = nativeData(records);
    this.notes = new Map(data.nodes.map(n => [n.id, n]));
    this.titles = new Map(records.map(r => [r.id, r.title]));
    if (this.home) this.history.prune(id => this.titles.has(id), this.home);
    this.follow = this.notes.get(this.history.current?.id ?? VAULT_ROOT);
    this.graph.graphData(data);
    this.empty?.remove();
    if (!data.nodes.length) {
      this.home = undefined;
      const el = this.empty = this.host.ownerDocument.createElement('div');
      el.className = 'brain-empty';
      el.textContent = '还没有笔记';
      const button = el.ownerDocument.createElement('button');
      button.textContent = '新建笔记';
      button.onclick = this.actions.create;
      el.append(button);
      this.host.append(el);
    }
    this.status();
  }

  private status(): void {
    const id = this.history.current?.id;
    const title = id && id !== VAULT_ROOT ? this.titles.get(id) : '';
    const count = this.graph.graphData().links.length;
    this.actions.status((title ? title + ' · ' : '') + this.notes.size + ' 篇笔记 · ' + count + ' 条引用',
      this.history.canBack, this.history.canNext);
  }
  private remember(): void {
    if (this.history.current) this.history.visit(this.snapshot(this.history.current.id), true);
  }
  private move(view: Viewpoint): void {
    this.graph.cameraPosition(view.eye, view.target);
    this.changed();
    this.status();
  }
  go(id: string): void {
    if (!this.home) { this.pending = id; return; }
    const note = this.notes.get(id);
    let view = this.home;
    if (id !== VAULT_ROOT) {
      const group = note ? [note] : [...this.notes.values()].filter(n => n.id.startsWith(id + '/'));
      if (!group.length) { this.actions.report('此文件夹暂无笔记'); return; }
      const target = new Vector3();
      for (const n of group) target.add(this.point(n));
      target.divideScalar(group.length);
      const eye = this.graph.camera().position.clone().sub(this.controls.target);
      let distance = 100;
      if (!note) {
        for (const n of group) distance = Math.max(distance, 3 * this.point(n).distanceTo(target));
        distance *= Math.max(1, this.host.clientHeight / Math.max(1, this.host.clientWidth));
      }
      view = {id, eye: eye.setLength(distance).add(target), target};
    }
    this.follow = note;
    this.remember();
    this.history.visit(view, this.history.current?.id === id);
    this.move(view);
  }
  travel(step: -1 | 1): void {
    this.remember();
    const view = this.history.travel(step);
    if (view) { this.release(); this.move(view); }
  }
  zoom(direction: -1 | 1): void {
    const target = this.controls.target;
    const eye = this.graph.camera().position.clone().sub(target).multiplyScalar(direction > 0 ? 0.8 : 1.25);
    this.graph.cameraPosition(eye.add(target), target);
    this.changed();
  }
  open(id = this.history.current?.id): void {
    if (id && this.notes.has(id)) void this.actions.open(id);
  }
  rename(from: string, to: string): void { this.history.rename(from, to); }
  destroy(): void {
    this.disposed = true;
    this.clicks.clear();
    this.observer.disconnect();
    this.visibility.disconnect();
    this.controls.removeEventListener('change', this.changed);
    this.controls.removeEventListener('start', this.release);
    const renderer = this.graph.renderer();
    renderer.domElement.removeEventListener('webglcontextlost', this.lost);
    this.graph._destructor();
    renderer.forceContextLoss();
    this.host.remove();
  }
}
