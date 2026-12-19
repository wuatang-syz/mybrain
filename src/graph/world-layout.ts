import {forceCollide, forceLink, forceSimulation} from 'd3-force-3d';
import type {NoteRecord} from '../model/types';
import {VAULT_ROOT, parentPath} from './directory';

export interface Position {
  x: number;
  y: number;
  z: number;
}
export interface Body extends Position {
  id: string;
  title: string;
  parent: string;
  level: number;
  group: number;
  radius: number;
  count: number;
  folder: boolean;
}
export interface Connection {
  source: Body;
  target: Body;
  weight: number;
}
export interface World {
  root: Body;
  entries: Map<string, Body>;
  stars: Body[];
  folders: Body[];
  edges: Connection[];
  bridges: Connection[];
  hierarchy: Connection[];
  extents: Map<Body, number>;
  neighbors: Map<string, Set<string>>;
}
const LOOSE = '\0root-notes';
const byPath = (a: Body, b: Body) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const length = (p: Position) => Math.hypot(p.x, p.y, p.z);
function body(id: string, title: string, parent: string, folder: boolean): Body {
  return {
    id,
    title,
    parent,
    folder,
    level: 0,
    group: 0,
    x: 0,
    y: 0,
    z: 0,
    radius: folder ? 0 : 7,
    count: folder ? 0 : 1,
  };
}

// Cache relative coordinates per folder. An edit only invalidates packs whose contents,
// child radii or links changed. The global coordinates on the public objects stay independent.
export type PackCache = Map<string, {key: string; positions: Position[]; radius: number}>;
function pack(group: Body, children: Body[], links: Connection[], cache: PackCache): void {
  if (!children.length) return;
  const key = JSON.stringify([
    children.map((n) => [n.id, n.radius]),
    links.map((l) => [l.source.id, l.target.id, l.weight]),
  ]);
  const previous = cache.get(group.id);
  if (previous?.key === key) {
    group.radius = previous.radius;
    children.forEach((n, i) => Object.assign(n, previous.positions[i]));
    return;
  }
  const total = children.reduce((sum, n) => sum + n.radius ** 3, 0);
  const scale = 1.6 * Math.cbrt(total);
  // Seed a 3D spiral with independent latitude and radial phases.
  let phase = 0;
  if (group.level > 0) {
    for (const ch of group.id) phase = (Math.imul(phase, 31) + ch.charCodeAt(0)) >>> 0;
  }
  children.forEach((n, i) => {
    const angle = i * 2.399963 + (phase % 997),
      z = 2 * ((i * 0.41421356 + 0.53 + (phase % 313) / 313) % 1) - 1;
    const r = children.length === 1 ? 0 : scale * Math.cbrt((i + 0.5) / children.length);
    const xy = r * Math.sqrt(1 - z * z);
    n.x = xy * Math.cos(angle);
    n.y = xy * Math.sin(angle);
    n.z = r * z;
  });
  if (children.length > 1) {
    // Do not hand the index or our renderer's edge objects to the mutable simulation.
    const springs = links.map((l) => ({...l}));
    const link = forceLink(springs)
      .distance((l) => (l.source.radius + l.target.radius) * (1.1 + 0.42 / Math.sqrt(l.weight)))
      .strength((l) => Math.min(0.32, 0.09 * Math.log2(1 + l.weight)));
    const sim = forceSimulation(children, 3)
      .stop()
      .force('link', link)
      .force(
        'collide',
        forceCollide<Body>((n) => n.radius * 1.04)
      );
    sim.tick(children.length > 500 ? 5 : 16);
    sim.force('link', null);
    sim.tick(3);
  }
  const mid = {x: 0, y: 0, z: 0};
  for (const axis of ['x', 'y', 'z'] as const) {
    let min = Infinity,
      max = -Infinity;
    for (const n of children) {
      min = Math.min(min, n[axis] - n.radius);
      max = Math.max(max, n[axis] + n.radius);
    }
    mid[axis] = (min + max) / 2;
  }
  for (const n of children) {
    n.x -= mid.x;
    n.y -= mid.y;
    n.z -= mid.z;
    group.radius = Math.max(group.radius, length(n) + n.radius);
  }
  // Bound the seed volume by note count. Inflating nested bounding spheres
  // at every level would squeeze deep branches into tiny, distant islands.
  const extent = 17 * Math.cbrt(group.count);
  const factor = extent / Math.max(1, group.radius);
  for (const n of children) {
    n.x *= factor;
    n.y *= factor;
    n.z *= factor;
  }
  group.radius = extent;
  cache.set(group.id, {key, radius: group.radius, positions: children.map(({x, y, z}) => ({x, y, z}))});
}

// Use the force layout for local order, then partition one solid ball according
// to subtree sizes. A large folder gets more volume, never its own outer orbit.
function fillBall(root: Body, folders: Body[], children: Map<string, Body[]>): void {
  const total = root.count + folders.length;
  if (!total) return;
  const radius = 15 * Math.cbrt(total);
  // Sample a low-discrepancy 3D sequence inside the unit ball. The small
  // inward bias raises density near the centre without creating a shell.
  const slots: Position[] = [];
  const g = 1.2207440846057596; // positive root of g^4 = g + 1
  // Break up diagonal rows visible when a camera aligns with the sequence.
  let seed = 137;
  const jitter = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return ((seed / 4294967296 - 0.5) * 10) / radius;
  };
  for (let i = 1; slots.length < total; i++) {
    const x = 2 * ((0.5 + i / g) % 1) - 1 + jitter(),
      y = 2 * ((0.5 + i / (g * g)) % 1) - 1 + jitter(),
      z = 2 * ((0.5 + i / (g * g * g)) % 1) - 1 + jitter();
    const r = Math.hypot(x, y, z);
    if (r > 1) continue;
    const scale = radius * (0.84 + 0.16 * r);
    slots.push({x: x * scale, y: y * scale, z: z * scale});
  }
  const sizes = new Map<Body, number>();
  const size = (n: Body) => sizes.get(n) ?? 1;
  for (const folder of folders.slice().reverse()) {
    sizes.set(folder, 1 + children.get(folder.id)!.reduce((sum, n) => sum + size(n), 0));
  }

  function distribute(siblings: Body[], points: Position[]): void {
    if (siblings.length === 1) {
      const node = siblings[0]!;
      if (!node.folder) {
        Object.assign(node, points[0]);
        return;
      }
      // Reserve a real slot near the centroid for the clickable folder marker.
      const middle = {x: 0, y: 0, z: 0};
      for (const p of points) {
        middle.x += p.x / points.length;
        middle.y += p.y / points.length;
        middle.z += p.z / points.length;
      }
      let best = Infinity,
        index = 0;
      points.forEach((p, i) => {
        const d = (p.x - middle.x) ** 2 + (p.y - middle.y) ** 2 + (p.z - middle.z) ** 2;
        if (d < best) {
          best = d;
          index = i;
        }
      });
      Object.assign(node, points.splice(index, 1)[0]);
      distribute(children.get(node.id)!.slice(), points);
      return;
    }
    // Cut along the longest dimension. Never split a subtree between halves.
    let axis: keyof Position = 'x',
      width = -1;
    for (const k of ['x', 'y', 'z'] as const) {
      let min = Infinity,
        max = -Infinity;
      for (const p of points) {
        min = Math.min(min, p[k]);
        max = Math.max(max, p[k]);
      }
      if (max - min > width) {
        axis = k;
        width = max - min;
      }
    }
    siblings.sort((a, b) => a[axis] - b[axis] || byPath(a, b));
    points.sort((a, b) => a[axis] - b[axis]);
    let split = 1,
      count = size(siblings[0]!);
    while (split < siblings.length - 1 && 2 * count + size(siblings[split]!) < points.length) {
      count += size(siblings[split++]!);
    }
    distribute(siblings.slice(0, split), points.slice(0, count));
    distribute(siblings.slice(split), points.slice(count));
  }
  distribute(children.get(root.id)!.slice(), slots);
}

export function layoutWorld(records: NoteRecord[], cache: PackCache = new Map()): World {
  const root = body(VAULT_ROOT, '全景', '', true);
  const entries = new Map([[root.id, root]]);
  const children = new Map<string, Body[]>(),
    neighbors = new Map<string, Set<string>>();
  const folder = (path: string, name?: string): Body => {
    const found = entries.get(path);
    if (found) return found;
    const parent = folder(parentPath(path) || VAULT_ROOT);
    const item = body(path, name ?? path.split('/').pop()!, parent.id, true);
    item.level = parent.level + 1;
    entries.set(path, item);
    return item;
  };
  const stars: Body[] = [];
  for (const rec of records) {
    if (rec.kind === 'folder') {
      folder(rec.id, rec.title);
      continue;
    }
    if (rec.kind === 'root' || rec.id === VAULT_ROOT) continue;
    const parent = parentPath(rec.id) ? folder(parentPath(rec.id)) : folder(LOOSE, '根目录');
    const star = body(rec.id, rec.title, parent.id, false);
    star.level = parent.level + 1;
    stars.push(star);
    entries.set(star.id, star);
    neighbors.set(star.id, new Set());
    for (let ancestor: Body | undefined = parent; ancestor; ancestor = entries.get(ancestor.parent)) ancestor.count++;
  }
  const folders = [...entries.values()]
    .filter((n) => n.folder && n !== root && n.count)
    .sort((a, b) => a.level - b.level || byPath(a, b));
  for (const n of [...folders, ...stars]) {
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent)!.push(n);
  }
  let group = 0;
  for (const n of [...folders, ...stars]) n.group = n.level === 1 ? group++ : entries.get(n.parent)!.group;
  const edges: Connection[] = [],
    bridges: Connection[] = [];
  const perGroup = new Map<string, Map<string, Connection>>();
  for (const rec of records) {
    const source = entries.get(rec.id);
    if (!source || source.folder) continue;
    for (const id of new Set(rec.links)) {
      const target = entries.get(id);
      if (!target || target.folder || target === source) continue;
      edges.push({source, target, weight: 1});
      if (neighbors.get(source.id)!.has(id)) continue;
      neighbors.get(source.id)!.add(id);
      neighbors.get(id)!.add(source.id);
      let a = source,
        b = target;
      while (a.level > b.level) a = entries.get(a.parent)!;
      while (b.level > a.level) b = entries.get(b.parent)!;
      while (a.parent !== b.parent) {
        a = entries.get(a.parent)!;
        b = entries.get(b.parent)!;
      }
      if (byPath(a, b) > 0) [a, b] = [b, a];
      if (!perGroup.has(a.parent)) perGroup.set(a.parent, new Map());
      const map = perGroup.get(a.parent)!,
        key = a.id + '\0' + b.id;
      const existing = map.get(key);
      if (existing) existing.weight++;
      else {
        const link = {source: a, target: b, weight: 1};
        map.set(key, link);
        if (a.folder || b.folder) bridges.push(link);
      }
    }
  }
  for (const id of cache.keys()) if (!children.has(id)) cache.delete(id);
  for (const n of [...folders].reverse().concat(root)) {
    pack(n, (children.get(n.id) ?? []).sort(byPath), [...(perGroup.get(n.id)?.values() ?? [])], cache);
  }
  for (const n of [...folders, ...stars]) {
    const parent = entries.get(n.parent)!;
    n.x += parent.x;
    n.y += parent.y;
    n.z += parent.z;
  }
  const nodes = [...folders, ...stars].sort(byPath);
  const hierarchy = nodes
    .filter((n) => n.parent !== root.id)
    .map((target) => ({
      source: entries.get(target.parent)!,
      target,
      weight: 1,
    }));
  // Relax inside each top-level domain. Use fresh simulation nodes so velocities
  // left by the per-directory passes never leak into cached layouts.
  const points = nodes.map(({x, y, z}) => ({x, y, z}));
  const index = new Map(nodes.map((n, i) => [n, points[i]!]));
  const spring = (link: Connection, length: number, strength: number) => ({
    source: index.get(link.source)!,
    target: index.get(link.target)!,
    length,
    strength,
  });
  const springs = [
    ...hierarchy.map((e) =>
      spring(
        e,
        e.target.folder ? Math.max(24, e.source.radius - 0.55 * e.target.radius) : Math.max(30, e.source.radius * 0.85),
        0.075
      )
    ),
    ...edges
      .filter((e) => e.source.group === e.target.group)
      .map((e) =>
        spring(e, 28, 0.1 / Math.sqrt(Math.max(neighbors.get(e.source.id)!.size, neighbors.get(e.target.id)!.size)))
      ),
  ];
  if (nodes.length > 1) {
    const simulation = forceSimulation(points, 3)
      .stop()
      .force(
        'structure',
        forceLink(springs)
          .distance((l) => l.length)
          .strength((l) => l.strength)
      )
      .force(
        'spacing',
        forceCollide(() => 8.5)
      );
    simulation.tick(nodes.length > 4000 ? 4 : 12);
    simulation.force('structure', null).tick(2);
  }
  nodes.forEach((n, i) => {
    const {x, y, z} = points[i]!;
    Object.assign(n, {x, y, z});
    if (n.folder) n.radius = 0;
  });
  fillBall(root, folders, children);
  // Frame actual descendants, not the sum of nested sphere margins.
  const extents = new Map<Body, number>();
  root.radius = 0;
  for (const n of nodes) {
    for (let p: Body | undefined = entries.get(n.parent); p; p = entries.get(p.parent)) {
      extents.set(p, Math.max(extents.get(p) ?? 0, Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) + 7));
    }
  }
  for (const n of [...stars, ...folders.slice().reverse()]) {
    const p = entries.get(n.parent)!;
    p.radius = Math.max(p.radius, Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) + n.radius);
  }
  return {root, entries, stars, folders, edges, bridges, hierarchy, neighbors, extents};
}
