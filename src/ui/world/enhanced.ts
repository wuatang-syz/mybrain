import ForceGraph3D, {type ForceGraph3DInstance} from '3d-force-graph';
import {Vector3, type PerspectiveCamera} from 'three';
import type {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {forceData, layoutWorld, type Body, type World} from '../../graph/world-layout';
import {updateBounds} from '../../graph/world-clusters';
import {VAULT_ROOT} from '../../graph/directory';
import type {NoteRecord} from '../../model/types';
import {WorldClicks, WorldHistory, type Viewpoint} from './navigation';
import {StarOverlay} from './overlay';
import {WorldNetwork} from './network';

import type {WorldActions} from './index';
const coords = ({x, y, z}: {x: number; y: number; z: number}) => ({x, y, z});

const elevation = 0.48;
// Bound the four sides of the perspective frustum over a complete orbit.
// The maximum projection of a rotating horizontal vector is its length.
function orbitDistance(world: World, fov: number, aspect: number) {
  const c = 1 / Math.hypot(1, elevation),
    s = c * elevation;
  const yScale = 1.07 / Math.tan((fov * Math.PI) / 360),
    xScale = yScale / Math.max(0.01, aspect);
  const side = Math.hypot(c, xScale);
  let distance = 40;
  for (const n of [...world.folders, ...world.stars]) {
    const r = Math.hypot(n.x, n.z);
    distance = Math.max(
      distance,
      s * n.y + side * r,
      (s + yScale * c) * n.y + Math.abs(c - yScale * s) * r,
      (s - yScale * c) * n.y + (c + yScale * s) * r
    );
  }
  return distance;
}

function createGraph(mount: HTMLElement): ForceGraph3DInstance {
  // three-render-objects exposes a debugging scene on window. Keep it local to our pane.
  const scope = window as Window & {scene?: unknown};
  const old = Object.getOwnPropertyDescriptor(scope, 'scene');
  try {
    return new ForceGraph3D(mount, {controlType: 'orbit', rendererConfig: {antialias: true, alpha: true}});
  } finally {
    if (old) Object.defineProperty(scope, 'scene', old);
    else delete scope.scene;
  }
}

export class EnhancedWorld {
  private readonly host: HTMLElement;
  private readonly graph: ForceGraph3DInstance;
  private readonly camera: PerspectiveCamera;
  private readonly orbit: OrbitControls;
  private readonly overlay: StarOverlay;
  private readonly history = new WorldHistory();
  private readonly clicks: WorldClicks;
  private readonly preview: HTMLElement;
  private readonly back: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly rotate: HTMLButtonElement;
  private ready = false;
  private tracking?: Vector3;
  private readonly observer: ResizeObserver;

  private readonly visibility: IntersectionObserver;
  private world!: World;

  private hovered?: Body;
  private hoverTimer?: ReturnType<typeof setTimeout>;
  private frame?: number;
  private flight?: number;
  private opening = new Set<string>();
  private records?: NoteRecord[];
  private empty?: HTMLElement;
  private destroyed = false;
  private wasVisible = true;
  private autoFit = true;
  private overviewDistance = 100;
  private network?: WorldNetwork;
  constructor(
    private readonly stage: HTMLElement,
    private readonly actions: WorldActions
  ) {
    const doc = stage.ownerDocument;
    const element = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string, parent = stage) => {
      const el = doc.createElement(tag);
      el.className = name;
      parent.append(el);
      return el;
    };
    const host = (this.host = element('div', 'brain-starfield'));

    const mount = element('div', 'brain-world-scene', host);
    this.graph = createGraph(mount)
      .width(Math.max(1, stage.clientWidth))
      .height(Math.max(1, stage.clientHeight))
      .showNavInfo(false)
      .enableNodeDrag(false)
      .enablePointerInteraction(false)
      // Keep all three native D3 forces. The GPU buffers below render the
      // resulting positions in two draw calls instead of one mesh per note.
      .nodeVisibility(false)
      .linkVisibility(false)
      .onEngineTick(() => this.syncLayout())
      .onEngineStop(() => this.syncLayout())
      .backgroundColor('#000011');
    this.camera = this.graph.camera() as PerspectiveCamera;
    this.camera.near = 0.1;
    this.camera.fov = 52;
    this.camera.far = 1e6;
    this.camera.updateProjectionMatrix();
    this.orbit = this.graph.controls() as OrbitControls;
    this.orbit.minDistance = 5;
    this.orbit.autoRotateSpeed = 0.32;
    this.orbit.enableDamping = false;
    this.orbit.addEventListener('change', this.changed);
    this.orbit.addEventListener('start', this.interrupt);
    this.overlay = new StarOverlay(element('canvas', 'brain-world-layer', host));
    const nav = element('div', 'brain-world-nav', host);
    const command = (label: string, text: string, action: () => void) => {
      const b = element('button', 'brain-button', nav);
      b.type = 'button';
      b.textContent = text;
      b.setAttribute('aria-label', label);
      b.onclick = action;
      return b;
    };
    this.back = command('后退', '←', () => this.travel(-1));
    this.next = command('前进', '→', () => this.travel(1));
    command('返回全景', '全景', () => this.go(VAULT_ROOT));
    this.rotate = command('自动旋转', '旋转', () => {
      this.cancelFlight();
      this.spin(!this.orbit.autoRotate);
    });
    this.spin(!doc.defaultView!.matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.preview = element('div', 'brain-world-preview', host);
    this.preview.hidden = true;
    this.clicks = new WorldClicks(
      (id) => this.go(id),
      (id) => this.open(id)
    );
    this.bindPointer(mount);
    this.graph.renderer().domElement.addEventListener('webglcontextlost', this.lost);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(stage);
    this.visibility = new IntersectionObserver(([entry]) => {
      if (!entry || this.destroyed || entry.isIntersecting === this.wasVisible) return;
      this.wasVisible = entry.isIntersecting;
      if (this.wasVisible) {
        this.graph.resumeAnimation();
        this.resize();
      } else this.graph.pauseAnimation();
    });
    this.visibility.observe(host);
  }
  private lost = () => {
    if (!this.destroyed) this.actions.fallback();
  };
  private spin(enabled: boolean): void {
    this.orbit.autoRotate = enabled;
    this.rotate.setAttribute('aria-pressed', String(enabled));
    this.rotate.textContent = enabled ? '暂停' : '旋转';
    this.rotate.setAttribute('aria-label', enabled ? '暂停自动旋转' : '开始自动旋转');
  }
  private bindPointer(el: HTMLElement): void {
    let start: {x: number; y: number} | undefined;
    const point = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      return {x: e.clientX - r.left, y: e.clientY - r.top};
    };
    el.addEventListener(
      'pointerdown',
      (e) => {
        this.spin(false);
        this.hidePreview();
        start = e.button === 0 ? point(e) : undefined;
      },
      true
    );
    el.addEventListener('pointermove', (e) => {
      if (this.orbit.autoRotate) this.spin(false);
      const {x, y} = point(e);
      if (start && Math.hypot(x - start.x, y - start.y) > 5) start = undefined;
      if (e.buttons) return;
      const hit = this.overlay.hit(x, y);
      el.style.cursor = hit ? 'pointer' : 'grab';
      if (hit === this.hovered) return;
      this.hidePreview();
      if (!hit) return;
      this.hovered = hit;
      this.changed();
      this.hoverTimer = setTimeout(() => this.showPreview(hit, x, y), 300);
    });
    el.addEventListener('pointerup', (e) => {
      const {x, y} = point(e),
        down = start;
      start = undefined;
      if (!down || e.button !== 0 || Math.hypot(x - down.x, y - down.y) > 5) return;
      const node = this.overlay.hit(x, y);
      if (node?.folder) this.go(node.id);
      else if (node) this.clicks.hit(node.id);
    });
    el.addEventListener('pointercancel', () => {
      start = undefined;
    });
    el.addEventListener('pointerleave', () => this.hidePreview());
  }
  private showPreview(n: Body, x: number, y: number): void {
    if (this.hovered !== n) return;
    this.network?.focus(n.id);
    const el = this.preview;
    el.replaceChildren();
    el.hidden = false;
    const line = (tag: string, text: string) => {
      const row = el.ownerDocument.createElement(tag);
      row.textContent = text;
      el.append(row);
      return row;
    };
    line('strong', n.title);
    line('small', n.folder ? n.count + ' 篇笔记' : (this.world.neighbors.get(n.id)?.size ?? 0) + ' 篇关联笔记');
    if (n.id[0] !== '\0') line('div', n.id);
    const place = () => {
      el.style.left =
        Math.max(6, x + el.offsetWidth + 20 > this.host.clientWidth ? x - el.offsetWidth - 14 : x + 14) + 'px';
      el.style.top = Math.max(6, Math.min(this.host.clientHeight - el.offsetHeight - 6, y + 12)) + 'px';
    };
    place();
    if (!n.folder)
      void this.actions
        .excerpt(n.id)
        .then((text) => {
          if (this.hovered === n && el.isConnected && text) {
            line('p', text);
            place();
          }
        })
        .catch(() => {
          /* A file may have been moved during the read. */
        });
  }
  private hidePreview(): void {
    clearTimeout(this.hoverTimer);
    this.preview.hidden = true;
    if (this.hovered) {
      this.hovered = undefined;
      this.applyColors();
      this.changed();
    }
  }
  private applyColors(): void {
    this.network?.focus(this.history.current?.id ?? VAULT_ROOT);
  }
  update(records: NoteRecord[]): void {
    if (this.records?.length === records.length && records.every((r, i) => r === this.records![i])) return;
    this.records = records;
    this.hidePreview();
    this.clicks.clear();
    const reset = !this.world?.stars.length;
    const previous = this.ready ? this.world : undefined;
    this.ready = false;
    this.tracking = undefined;
    this.world = layoutWorld(records);
    const {root, stars, entries} = this.world;
    this.empty?.remove();
    if (!stars.length) {
      this.empty = this.host.ownerDocument.createElement('div');
      this.empty.className = 'brain-empty';
      this.empty.textContent = '还没有笔记';
      const create = this.host.ownerDocument.createElement('button');
      create.textContent = '新建笔记';
      create.onclick = this.actions.create;
      this.empty.append(create);
      this.host.append(this.empty);
    }
    this.cancelFlight();
    const prev = this.history.current;
    this.history.prune((id) => !!entries.get(id)?.count, this.destination(root));
    this.network?.dispose();
    this.network = new WorldNetwork(this.world);
    this.network.visible = false;
    this.graph.scene().add(this.network);
    if (reset || this.history.current !== prev) this.autoFit = true;
    const selected = this.history.current?.id;
    const oldTarget = selected && previous?.entries.get(selected);
    if (oldTarget && !oldTarget.folder) this.tracking = new Vector3().copy(oldTarget);
    const data = forceData(this.world, previous);
    const reduced = this.host.ownerDocument.defaultView!.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const large = stars.length > 3000;
    const ticks = large ? 54 : 112;
    const warm = reduced && !large ? ticks : large ? 2 : 12;
    this.graph
      .d3AlphaDecay(large ? 0.085 : 0.043)
      .warmupTicks(warm)
      .cooldownTicks(ticks - warm)
      .graphData(data);
    this.applyColors();
    this.changed();
    this.updateNav();
  }
  private syncLayout(): void {
    if (this.destroyed || !this.network || !this.world.stars.length) return;
    const {nodes} = this.graph.graphData();
    if (nodes.length !== this.world.stars.length) return;
    for (const p of nodes) {
      const n = this.world.entries.get(String(p.id));
      if (!n || p.x == null || p.y == null || p.z == null) return;
      n.x = p.x;
      n.y = p.y;
      n.z = p.z;
    }
    updateBounds(this.world);
    this.network.updatePositions();
    const first = !this.ready;
    this.network.visible = this.ready = true;
    const target = this.world.entries.get(this.history.current?.id ?? VAULT_ROOT) ?? this.world.root;
    const distance = orbitDistance(this.world, this.camera.fov, this.stage.clientWidth / Math.max(1, this.stage.clientHeight));
    this.overviewDistance = distance;
    if (this.autoFit && target === this.world.root && this.flight === undefined) {
      if (first) this.fit(false);
      else {
        // Preserve the current azimuth as disconnected components spread.
        this.camera.position.setLength(distance);
        this.orbit.update();
      }
    } else if (target !== this.world.root && this.flight === undefined) {
      if (!target.folder && this.tracking) {
        // Translate both ends together. Preserve the user's zoom and pan
        // while a reindexed note moves to its new equilibrium.
        const delta = new Vector3().subVectors(target, this.tracking);
        this.camera.position.add(delta);
        this.orbit.target.add(delta);
        this.tracking.copy(target);
        this.orbit.update();
      } else if (this.autoFit || first) this.fit(false);
    }
    this.changed();
  }
  private destination(n: Body): Viewpoint {
    const angle = Math.atan(
      Math.tan((this.camera.fov * Math.PI) / 360) *
        Math.min(1, this.stage.clientWidth / Math.max(1, this.stage.clientHeight))
    );
    const radius = this.world.extents.get(n) ?? n.radius;
    let distance = n.folder ? Math.max(38, (radius * 1.12) / Math.sin(Math.max(0.01, angle))) : 132;
    if (n === this.world.root) {
      distance = orbitDistance(
        this.world,
        this.camera.fov,
        this.stage.clientWidth / Math.max(1, this.stage.clientHeight)
      );
      this.overviewDistance = distance;
    }
    const direction = new Vector3().subVectors(this.camera.position, this.orbit.target);
    if (n === this.world.root) direction.set(0.18, elevation * Math.hypot(0.18, 1), 1);
    else if (!direction.lengthSq()) direction.set(0.78, 0.54, 1);
    const eye = direction.normalize().multiplyScalar(distance).add(n);
    return {id: n.id, target: coords(n), eye: coords(eye)};
  }
  private fit(animate: boolean): void {
    const target = this.world.entries.get(this.history.current?.id ?? VAULT_ROOT) ?? this.world.root;
    const view = this.destination(target);
    this.history.visit(view, true);
    this.move(view, animate);
  }
  private resize(): void {
    const w = this.stage.clientWidth,
      h = this.stage.clientHeight;
    if (!w || !h || this.destroyed) return;
    this.graph.width(w).height(h);
    if (this.world && this.autoFit) this.fit(false);
    this.changed();
  }
  private changed = (): void => {
    if (this.destroyed || this.frame !== undefined) return;
    this.frame = this.stage.ownerDocument.defaultView!.requestAnimationFrame(() => {
      this.frame = undefined;
      if (!this.world || this.destroyed) return;
      if (!this.network || !this.ready) return;
      const distance = this.camera.position.distanceTo(this.orbit.target);
      const scale = this.overviewDistance / Math.max(0.1, distance);
      const diameter = this.network.resize(distance, scale, this.graph.renderer().getPixelRatio());
      this.overlay.draw(
        this.world,
        this.camera,
        this.history.current?.id ?? VAULT_ROOT,
        this.hovered?.id,
        distance,
        diameter,
        scale
      );
      this.actions.zoom(100 * scale);
    });
  };
  private interrupt = (): void => {
    this.spin(false);
    this.cancelFlight();
    if (this.ready) this.graph.cooldownTicks(0);
    this.autoFit = false;
    this.hidePreview();
    this.graph.cameraPosition(coords(this.camera.position), coords(this.orbit.target), 0);
  };
  private remember(): void {
    if (this.history.current)
      this.history.visit(
        {id: this.history.current.id, eye: coords(this.camera.position), target: coords(this.orbit.target)},
        true
      );
  }
  private cancelFlight(): void {
    if (this.flight !== undefined) this.stage.ownerDocument.defaultView!.cancelAnimationFrame(this.flight);
    this.flight = undefined;
  }
  private move(v: Viewpoint, animate = true): void {
    this.cancelFlight();
    this.hidePreview();
    this.clicks.clear();
    const win = this.stage.ownerDocument.defaultView!;
    const reduced = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = this.camera.position.distanceTo(v.eye) > 150 ? 650 : 350;
    // Interpolate both endpoints together. The library's generic look-at tween can
    // swing the camera past a nearby star before the eye has reached its target.
    const start = win.performance.now(),
      eye = this.camera.position.clone(),
      target = this.orbit.target.clone();
    const step = (time: number) => {
      const t = animate && !reduced ? Math.max(0, Math.min(1, (time - start) / duration)) : 1;
      const k = t * t * (3 - 2 * t);
      this.camera.position.lerpVectors(eye, v.eye, k);
      this.orbit.target.lerpVectors(target, v.target, k);
      this.orbit.update();
      this.changed();
      this.flight = t < 1 ? win.requestAnimationFrame(step) : undefined;
    };
    step(start);
  }
  go(id: string): void {
    this.spin(false);
    if (this.opening.has(id)) return;
    const n = this.world?.entries.get(id);
    if (!n) return;
    if (!n.count && n !== this.world.root) {
      this.actions.report('此文件夹暂无笔记');
      return;
    }
    // Freeze a moving target before a camera flight or history snapshot.
    if (this.ready) this.graph.cooldownTicks(0);
    this.tracking = undefined;
    this.remember();
    const v = this.destination(n);
    this.history.visit(v, id === this.history.current?.id && id !== VAULT_ROOT);
    this.autoFit = n.folder || !this.ready;
    this.move(v);
    this.applyColors();
    this.updateNav();
  }
  private updateNav(): void {
    this.back.disabled = !this.history.canBack;
    this.next.disabled = !this.history.canNext;
    const n = this.world.entries.get(this.history.current!.id);
    const context = n && n !== this.world.root ? n.title + ' · ' : '';
    this.actions.status(
      context + this.world.stars.length + ' 篇笔记 · ' + this.world.edges.length + ' 条引用',
      !this.back.disabled,
      !this.next.disabled
    );
  }
  travel(step: -1 | 1): void {
    this.spin(false);
    this.remember();
    const v = this.history.travel(step);
    if (v) {
      if (this.ready) this.graph.cooldownTicks(0);
      this.tracking = undefined;
      this.autoFit = false;
      this.move(v);
      this.applyColors();
      this.updateNav();
    }
  }
  zoom(direction: -1 | 1): void {
    this.interrupt();
    const t = this.orbit.target;
    const eye = this.camera.position
      .clone()
      .sub(t)
      .multiplyScalar(direction > 0 ? 0.78 : 1 / 0.78)
      .add(t);
    this.graph.cameraPosition(coords(eye), coords(t), 0);
    this.changed();
  }
  open(id = this.history.current?.id): void {
    this.spin(false);
    if (!id || this.world.entries.get(id)?.folder || this.opening.has(id)) return;
    this.opening.add(id);
    this.autoFit = false;
    void this.actions.open(id).finally(() => this.opening.delete(id));
  }
  rename(from: string, to: string): void {
    this.history.rename(from, to);
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancelFlight();
    this.clicks.clear();
    this.hidePreview();
    this.observer.disconnect();

    this.visibility.disconnect();
    if (this.frame !== undefined) this.stage.ownerDocument.defaultView!.cancelAnimationFrame(this.frame);
    this.orbit.removeEventListener('change', this.changed);
    this.orbit.removeEventListener('start', this.interrupt);
    const renderer = this.graph.renderer();
    renderer.domElement.removeEventListener('webglcontextlost', this.lost);
    this.network?.dispose();
    this.graph._destructor();
    renderer.forceContextLoss();
    this.host.remove();
  }
}
