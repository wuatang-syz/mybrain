import type {World} from './world-layout';

// Derive navigation targets from the live layout without pulling any notes
// toward their directory. Walk from the deepest folders back to the root.
export function updateBounds(world: World): void {
  const {folders, root, extents, hierarchy} = world;
  extents.clear();
  root.radius = 0;
  for (const folder of folders) folder.x = folder.y = folder.z = folder.radius = 0;
  for (const {source, target} of hierarchy) {
    if (target.folder) continue;
    source.x += target.x / source.count;
    source.y += target.y / source.count;
    source.z += target.z / source.count;
  }
  for (let i = folders.length - 1; i >= 0; i--) {
    const n = folders[i]!;
    const p = world.entries.get(n.parent)!;
    if (p !== root) {
      const ratio = n.count / p.count;
      p.x += n.x * ratio;
      p.y += n.y * ratio;
      p.z += n.z * ratio;
    }
  }
  const include = (n: World['root']) => {
    let p = world.entries.get(n.parent);
    if (p) p.radius = Math.max(p.radius, Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) + n.radius);
    for (; p; p = world.entries.get(p.parent)) {
      extents.set(p, Math.max(extents.get(p) ?? 0, Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) + 7));
    }
  };
  for (const n of world.stars) include(n);
  for (let i = folders.length - 1; i >= 0; i--) include(folders[i]!);
}
