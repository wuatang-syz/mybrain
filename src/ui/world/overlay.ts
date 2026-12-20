import {Vector3, type PerspectiveCamera} from 'three';
import type {Body, Connection, World} from '../../graph/world-layout';

import {tint, nodeScale} from './network';
interface ScreenPoint {
  x: number;
  y: number;
  r: number;
  visible: boolean;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  id: string;
}
const TAU = Math.PI * 2;

// One screen-space layer for legible labels and arrows. Projection is refreshed
// on camera/data changes, never once per label or from the pointer event itself.
export class StarOverlay {
  private points = new Map<Body, ScreenPoint>();
  private boxes: Box[] = [];
  private hits: Body[] = [];
  private ctx: CanvasRenderingContext2D;
  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }
  hit(x: number, y: number): Body | undefined {
    const label = this.boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (label) return this.hits.find((n) => n.id === label.id);
    let best: Body | undefined,
      distance = 100;
    for (const n of this.hits) {
      const p = this.points.get(n)!;
      if (!p.visible) continue;
      const d = ((x - p.x) ** 2 + (y - p.y) ** 2) / Math.max(1, (p.r / 10) ** 2);
      if (d < distance) {
        best = n;
        distance = d;
      }
    }
    return best;
  }
  draw(
    world: World,
    camera: PerspectiveCamera,
    selected: string,
    hover: string | undefined,
    distance: number,
    diameter: number,
    zoom: number
  ): void {
    const {canvas, ctx} = this;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, canvas.ownerDocument.defaultView!.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const v = new Vector3();
    camera.updateMatrixWorld();
    const focal = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const focus = world.entries.get(selected);
    const active = focus && !focus.folder ? focus : undefined;
    const adjacent = world.neighbors.get(selected);
    this.points.clear();
    this.hits = [];
    this.boxes = [];
    const project = (n: Body) => {
      v.set(n.x, n.y, n.z).applyMatrix4(camera.matrixWorldInverse);
      const depth = -v.z;
      if (depth <= camera.near || depth >= camera.far) return;
      const x = w / 2 + (v.x * focal) / depth,
        y = h / 2 - (v.y * focal) / depth;
      const r = diameter * nodeScale(world, n) * 0.5 * Math.max(0.38, Math.min(2.6, distance / depth));
      const visible = x >= 0 && y >= 0 && x <= w && y <= h;
      this.points.set(n, {x, y, r, visible});
      if (visible) this.hits.push(n);
    };

    for (const n of world.stars) project(n);
    // A folder is a navigation target, never an extra force node. Mark its
    // centroid at detail scale only, so empty space stays empty in overview.
    for (const n of world.folders) {
      if (n !== focus && (active || n.count < 2 || zoom <= 1.45)) continue;
      project(n);
      const p = this.points.get(n);
      if (!p?.visible) continue;
      ctx.strokeStyle = tint(n);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, TAU);
      ctx.stroke();
    }
    const ink = '#e2edff';
    const dim = '#aec9ee';
    const highlighted = hover ? world.entries.get(hover) : active;
    const drawLine = ({source, target}: Connection) => {
      const a = this.points.get(source),
        b = this.points.get(target);
      if (!a || !b || !(a.visible || b.visible)) return;
      const dx = b.x - a.x,
        dy = b.y - a.y,
        dist = Math.hypot(dx, dy);
      if (dist < 12) return;
      const ux = dx / dist,
        uy = dy / dist;
      const x = b.x - ux * 8,
        y = b.y - uy * 8;
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = ctx.fillStyle = ink;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(a.x + ux * 6, a.y + uy * 6);
      ctx.lineTo(x, y);
      ctx.stroke();
      if (dist > 35) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 6 * ux - 3 * uy, y - 6 * uy + 3 * ux);
        ctx.lineTo(x - 6 * ux + 3 * uy, y - 6 * uy - 3 * ux);
        ctx.fill();
      }
    };
    if (highlighted && !highlighted.folder) {
      for (const e of world.edges) if (e.source === highlighted || e.target === highlighted) drawLine(e);
    }
    const labels: {node: Body; rank: number; edge?: boolean}[] = [];
    // Keep cross-folder navigation possible when the other end lies beyond the viewport.
    const origin = active && this.points.get(active);
    if (origin?.visible && adjacent) {
      for (const id of adjacent) {
        if (labels.length >= 10) break;
        const n = world.entries.get(id)!;
        const p = this.points.get(n);
        if (p?.visible) continue;
        v.set(n.x, n.y, n.z).applyMatrix4(camera.matrixWorldInverse);
        const dx = p ? p.x - origin.x : v.x,
          dy = p ? p.y - origin.y : -v.y;
        const side = Math.min(104, w * 0.28);
        const amount = Math.max(
          0,
          Math.min(
            (dx > 0 ? w - side - origin.x : origin.x - side) / Math.max(0.01, Math.abs(dx)),
            (dy > 0 ? h - 36 - origin.y : origin.y - 72) / Math.max(0.01, Math.abs(dy))
          )
        );
        const x = origin.x + dx * amount,
          y = origin.y + dy * amount;
        this.points.set(n, {x, y, r: 0, visible: false});
        labels.push({node: n, rank: 1e5, edge: true});
        this.hits.push(n);
        if (!p) {
          ctx.save();
          ctx.setLineDash([4, 5]);
          ctx.strokeStyle = dim;
          ctx.globalAlpha = 0.6;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(origin.x, origin.y);
          ctx.lineTo(x, y);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    for (const n of this.hits) {
      const p = this.points.get(n)!,
        hot = n === active || n.id === hover;
      if (!p.visible) continue;
      if (hot || n === focus) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(10, p.r + 4), 0, TAU);
        ctx.stroke();
        if (n.id !== hover || n === focus) labels.push({node: n, rank: 1e7});
      } else if (active && adjacent?.has(n.id)) labels.push({node: n, rank: 1e5});
      else if (
        !active &&
        n.folder &&
        n.count >= 2 &&
        zoom > 1.45 &&
        (focus === world.root || n.group === focus?.group)
      ) {
        const apparent = ((world.extents.get(n) ?? 0) * focal) / camera.position.distanceTo(n);
        if (apparent > 55 && apparent < Math.max(w, h) * 0.8) labels.push({node: n, rank: n.count});
      }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const anchors = labels
      .filter((l) => l.rank >= 1e5 && !l.edge)
      .slice(0, 40)
      .map((l) => this.points.get(l.node)!);
    const limit = active ? Math.max(6, Math.min(24, (w * h) / 18000)) : 8;
    for (const {node: n, edge} of labels.sort((a, b) => b.rank - a.rank).slice(0, Math.ceil(limit) * 5)) {
      if (this.boxes.length >= limit) break;
      const p = this.points.get(n)!;
      const size = n === active ? 15 : n.folder ? 14 : 12;
      ctx.font = (n.folder || active === n ? '600 ' : '400 ') + size + 'px system-ui, sans-serif';
      const title = (edge ? '↗ ' : '') + (n.title.length > 22 ? n.title.slice(0, 21) + '…' : n.title);
      const width = Math.min(w - 8, ctx.measureText(title).width + 16);
      if (width < 18) continue;
      const x = Math.max(width / 2 + 3, Math.min(w - width / 2 - 3, p.x));
      const offset = Math.max(25, p.r + 20);
      for (const y of edge ? [p.y, p.y + 26, p.y - 26] : [p.y - offset, p.y + offset, p.y - 40, p.y + 40]) {
        if (y < 15 || y > h - 15 || (y < 56 && (x - width / 2 < 210 || x + width / 2 > w - 156))) continue;
        const box = {x: x - width / 2, y: y - 12, w: width, h: 24, id: n.id};
        if (anchors.some((pt) => Math.abs(pt.x - x) < width / 2 + 10 && Math.abs(pt.y - y) < 23)) continue;
        if (this.boxes.some((b) => box.x < b.x + b.w + 3 && box.x + width + 3 > b.x && Math.abs(box.y - b.y) < 26))
          continue;
        this.boxes.push(box);
        ctx.fillStyle = 'rgba(10,16,30,.82)';
        ctx.beginPath();
        ctx.roundRect(box.x, box.y, width, 24, 6);
        ctx.fill();
        if (edge) {
          ctx.strokeStyle = tint(n);
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.fillStyle = n.folder || edge ? tint(n) : ink;
        if (active && !adjacent?.size && n !== active && n.id !== hover) ctx.globalAlpha = 0.68;
        ctx.fillText(title, x, y, width - 10);
        ctx.globalAlpha = 1;
        break;
      }
    }
  }
}
