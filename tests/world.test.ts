// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import {directoryRecords} from '../src/graph/directory';
import {layoutWorld, type PackCache} from '../src/graph/world-layout';
import {WorldClicks, WorldHistory} from '../src/ui/world/navigation';
import {interleave, WorldNetwork, nodeScale, overviewLinks} from '../src/ui/world/network';
import {BrainToolbar} from '../src/ui/toolbar';

const note = (id: string, links: string[] = []) => ({id, title: id.split('/').pop()!, links, parents: [], issues: []});
const a = '学习方法/记忆/主动回忆.md',
  b = '知识管理/卡片笔记.md',
  c = '学习方法/练习/刻意练习.md';
const records = directoryRecords(
  '测试',
  ['空目录', '知识管理/卡片笔记'],
  [note(a, [b, b, a, '缺失.md']), note(b, [a]), note(c, [a, b]), note('未分类.md'), note('阅读/卡片笔记.md')]
);
const view = (id: string, z = 100) => ({id, eye: {x: 1, y: 2, z}, target: {x: 0, y: 0, z: 0}});
describe('world projection', () => {
  it('keeps uneven domains locally grouped even when many notes cite the same external hub', () => {
    const data = Array.from({length: 330}, (_, i) =>
      note('Group' + Math.floor(15 * (i / 330) ** 3) + '/sub' + (i % 5) + '/n' + i + '.md', [a])
    );
    const w = layoutWorld([...data, note(a)]);
    // Neighbourhoods stay coherent, but enclosing spheres can now intersect.
    let local = 0;
    for (const n of w.stars) {
      let best = Infinity,
        group = -1;
      for (const other of w.stars) {
        if (n === other) continue;
        const d = (n.x - other.x) ** 2 + (n.y - other.y) ** 2 + (n.z - other.z) ** 2;
        if (d < best) {
          best = d;
          group = other.group;
        }
      }
      if (group === n.group) local++;
    }
    expect(local / w.stars.length).toBeGreaterThan(0.6);
    expect(nodeScale(w, w.entries.get(a)!)).toBeGreaterThan(nodeScale(w, w.stars[0]!));
    expect(overviewLinks(w.edges)).toHaveLength(15);
    expect(w.edges).toHaveLength(330);
  });
  it('fills the interior and keeps a round outline through a full rotation', () => {
    const data = Array.from({length: 1486}, (_, i) =>
      note('D' + Math.floor(23 * (i / 1486) ** 3) + '/sub' + (i % 8) + '/' + i + '.md')
    );
    const w = layoutWorld(data);
    const radius = 15 * Math.cbrt(w.stars.length + w.folders.length);
    const radii = w.stars.map((n) => Math.hypot(n.x, n.y, n.z) / radius);
    expect(Math.max(...radii)).toBeLessThanOrEqual(1);
    const core = radii.filter((r) => r < 0.5).length / radii.length;
    expect(core).toBeGreaterThan(0.13);
    expect(core).toBeLessThan(0.24);
    expect(radii.filter((r) => r > 0.9).length / radii.length).toBeGreaterThan(0.18);
    for (let i = 0; i < 24; i++) {
      const yaw = (i * Math.PI) / 12;
      const heights: number[] = [],
        widths: number[] = [];
      for (const n of w.stars) {
        const z = n.z * Math.cos(yaw) + n.x * Math.sin(yaw);
        const d = 2.4 * radius - (z + 0.48 * n.y) / Math.hypot(1, 0.48);
        widths.push((n.x * Math.cos(yaw) - n.z * Math.sin(yaw)) / d);
        heights.push((n.y - 0.48 * z) / Math.hypot(1, 0.48) / d);
      }
      const ratio = (Math.max(...widths) - Math.min(...widths)) / (Math.max(...heights) - Math.min(...heights));
      expect(Math.abs(ratio - 1)).toBeLessThan(0.09);
    }
  });
  it('shows only real cross-domain pairs once at overview scale', () => {
    const w = layoutWorld(records);
    const links = overviewLinks(w.edges);
    expect(links).toHaveLength(1);
    expect(w.edges).toContain(links[0]);
    expect(links[0]!.source.group).not.toBe(links[0]!.target.group);
    expect(overviewLinks(layoutWorld([note(a), note(c, [a])]).edges)).toEqual([]);
  });
  it('keeps structure separate from references and fits every descendant into its camera frame', () => {
    const w = layoutWorld(records);
    expect(w.hierarchy.filter((e) => !e.target.folder)).toHaveLength(w.stars.length);
    expect(w.hierarchy.some((e) => e.target.folder)).toBe(true);
    expect(w.hierarchy.every((e) => e.source.folder && e.target.parent === e.source.id)).toBe(true);
    expect(w.hierarchy.some((e) => e.target.id === '未分类.md')).toBe(true);
    expect(w.edges.some((e) => e.source.folder || e.target.folder)).toBe(false);
    for (const n of [...w.folders, ...w.stars]) {
      for (let p = w.entries.get(n.parent); p; p = w.entries.get(p.parent)) {
        expect(w.extents.get(p)).toBeGreaterThanOrEqual(Math.hypot(p.x - n.x, p.y - n.y, p.z - n.z));
      }
    }
  });
  it('samples across the entire link list at overview zoom without changing source data', () => {
    const w = layoutWorld(records);
    const links = Array.from({length: 12500}, (_, i) => ({...w.edges[0]!, weight: i}));
    const mixed = interleave(links);
    expect(new Set(mixed).size).toBe(links.length);
    expect(mixed.slice(0, 5000).some((e) => e.weight > 12400)).toBe(true);
    expect(links[1]!.weight).toBe(1);
    const graph = new WorldNetwork(w);
    graph.focus(a);
    expect(graph.resize(200, 3, 1)).toBeGreaterThan(graph.resize(200, 1, 1));
    graph.dispose();
  });
  it('spreads sibling folders across all three axes even with nested groups', () => {
    const data = Array.from({length: 32}, (_, i) => note('group' + i + '/child/topic.md'));
    const w = layoutWorld(data);
    const top = w.folders.filter((n) => n.level === 1);
    const spans = (['x', 'y', 'z'] as const).map((axis) => {
      const values = top.map((n) => n[axis]);
      return Math.max(...values) - Math.min(...values);
    });
    expect(Math.min(...spans) / Math.max(...spans)).toBeGreaterThan(0.55);
  });
  it('keeps isolated notes, empty and same-named folders distinct, with real directed links only', () => {
    const frozen = JSON.stringify(records);
    const w = layoutWorld(records);
    expect(w.stars).toHaveLength(5);
    expect(w.entries.get('知识管理/卡片笔记')?.folder).toBe(true);
    expect(w.entries.get('空目录')?.count).toBe(0);
    expect(w.entries.get('学习方法')?.count).toBe(2);
    expect(w.neighbors.get('未分类.md')?.size).toBe(0);
    expect(w.edges.map((e) => [e.source.id, e.target.id])).toEqual([
      [a, b],
      [b, a],
      [c, a],
      [c, b],
    ]);
    expect(w.bridges.find((e) => e.source.parent === '/')?.weight).toBe(2);
    expect(w.neighbors.get(a)?.size).toBe(2);
    expect(JSON.stringify(records)).toBe(frozen);
  });
  it('lays out all notes past both existing view limits with finite, nested coordinates', () => {
    const data = directoryRecords(
      '测试',
      [],
      Array.from({length: 260}, (_, i) => note('A/B/C/D/E/' + i + '.md', ['A/B/C/D/E/0.md']))
    );
    const cache: PackCache = new Map();
    const world = layoutWorld(data, cache);
    expect(world.stars.length).toBe(260);
    expect(world.edges.length).toBe(259);
    for (const item of [...world.stars, ...world.folders]) {
      const p = world.entries.get(item.parent)!;
      expect(Math.hypot(item.x - p.x, item.y - p.y, item.z - p.z) + item.radius).toBeLessThanOrEqual(p.radius + 0.01);
    }
    const xyz = ({x, y, z}: {x: number; y: number; z: number}) => [x, y, z];
    expect(layoutWorld(data, cache).stars.map(xyz)).toEqual(world.stars.map(xyz));
    expect(layoutWorld(data).stars.map(xyz)).toEqual(world.stars.map(xyz));
    const pack = cache.get('A/B/C/D/E');
    layoutWorld([...data, note('新笔记.md')], cache);
    expect(cache.get('A/B/C/D/E')).toBe(pack);
  });
  it('handles an empty vault or a single deep note', () => {
    expect(layoutWorld([]).root.count).toBe(0);
    expect(layoutWorld([note(a)]).entries.get('学习方法')?.title).toBe('学习方法');
  });
});
describe('world interactions', () => {
  it('exposes the third mode and activates it independently', () => {
    const mode = vi.fn();
    const toolbar = new BrainToolbar(document.createElement('div'), {
      vault: '测试',
      renderIcon: vi.fn(),
      run: vi.fn(),
      switchMode: mode,
    });
    const button = toolbar.element.querySelector<HTMLButtonElement>('[data-graph="world"]')!;
    button.click();
    expect(mode).toHaveBeenCalledWith('world');
    toolbar.setMode('world');
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });
  it('restores manual camera changes, prunes removed items and branches after back', () => {
    const h = new WorldHistory();
    h.visit(view('/'));
    h.visit(view(a));
    h.visit(view(a, 72), true);
    h.visit(view(b));
    expect(h.travel(-1)).toEqual(view(a, 72));
    expect(h.canNext).toBe(true);
    h.rename('学习方法', '研究');
    h.visit(view(c));
    expect(h.canNext).toBe(false);
    expect(h.travel(-1)?.id).toBe('研究/记忆/主动回忆.md');
    h.prune((id) => id === c || id === '/', view('/'));
    expect(h.current?.id).toBe('/');
    expect(h.travel(1)?.id).toBe(c);
    h.prune((id) => id === c, view('/'));
    expect(h.canBack).toBe(true);
  });
  it('waits for matching double-click and discards pending focus on disposal', () => {
    vi.useFakeTimers();
    try {
      const focus = vi.fn(),
        open = vi.fn(),
        clicks = new WorldClicks(focus, open);
      clicks.hit(a);
      clicks.hit(a);
      vi.runAllTimers();
      expect(open).toHaveBeenCalledExactlyOnceWith(a);
      expect(focus).not.toHaveBeenCalled();
      clicks.hit(a);
      clicks.hit(b);
      vi.runAllTimers();
      expect(focus).toHaveBeenCalledExactlyOnceWith(b);
      clicks.hit(c);
      clicks.clear();
      vi.runAllTimers();
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
