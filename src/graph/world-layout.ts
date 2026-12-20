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

// Only citations enter the native simulation. Its mutable nodes and links are
// private copies: D3 replaces link endpoints and writes velocities in place.
export function forceData(world: World, previous?: World) {
  const nodes = [...world.stars].sort(byPath).map(({id}) => {
    const old = previous?.entries.get(id);
    return old ? {id, x: old.x, y: old.y, z: old.z} : {id};
  });
  const links = nodes.flatMap(({id}) =>
    [...world.neighbors.get(id)!].filter(other => id < other).sort().map(target => ({source: id, target}))
  );
  return {nodes, links};
}

export function layoutWorld(records: NoteRecord[]): World {
  const root = body(VAULT_ROOT, '全景', '', true);
  const entries = new Map([[root.id, root]]);
  const neighbors = new Map<string, Set<string>>();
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
  const nodes = [...folders, ...stars].sort(byPath);
  const hierarchy = nodes
    .filter((n) => n.parent !== root.id)
    .map((target) => ({
      source: entries.get(target.parent)!,
      target,
      weight: 1,
    }));
  return {root, entries, stars, folders, edges, bridges, hierarchy, neighbors, extents: new Map()};
}
