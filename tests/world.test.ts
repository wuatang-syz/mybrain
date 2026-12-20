// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import {directoryRecords} from '../src/graph/directory';
import {updateBounds} from '../src/graph/world-clusters';
import {forceData, layoutWorld} from '../src/graph/world-layout';
import {WorldClicks, WorldHistory} from '../src/ui/world/navigation';
import {interleave, WorldNetwork, nodeScale} from '../src/ui/world/network';
import {nativeData} from '../src/ui/world/native-data';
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
describe('native world data', () => {
  it('passes directed citations, including reciprocal links, without positions', () => {
    const {nodes, links} = nativeData(records);
    expect(nodes).toHaveLength(5);
    expect(nodes[0]).toEqual({id: a, title: '主动回忆.md', user: '学习方法'});
    expect(nodes.find(n => n.id === '未分类.md')?.user).toBe('根目录');
    expect(links).toEqual([
      {source: a, target: b}, {source: b, target: a},
      {source: c, target: a}, {source: c, target: b},
    ]);
  });
  it('isolates D3 mutations and excludes deleted notes on the next render', () => {
    const original = JSON.stringify(records);
    const data = nativeData(records);
    Object.assign(data.nodes[0]!, {x: 42, color: 'red'});
    Object.assign(data.links[0]!, {source: data.nodes[0]});
    expect(JSON.stringify(records)).toBe(original);
    expect(nativeData(records.filter(n => n.id !== a)).links).toEqual([{source: c, target: b}]);
    expect(nativeData([])).toEqual({nodes: [], links: []});
  });
});
describe('world projection', () => {
  it('feeds D3 unpinned notes and unique springs, without any folder constraints', () => {
    const w = layoutWorld(records);
    const data = forceData(w);
    expect(data.nodes).toHaveLength(5);
    expect(data.nodes.every(n => !('x' in n) && !w.entries.get(n.id)?.folder)).toBe(true);
    expect(data.links).toHaveLength(3);
    expect(data.links.every(e => w.neighbors.get(e.source)?.has(e.target))).toBe(true);
    expect(forceData(layoutWorld([...records].reverse()))).toEqual(data);
    expect(w.edges).toHaveLength(4);
    expect(data.links.some(e => e.source === '未分类.md' || e.target === '未分类.md')).toBe(false);
    w.entries.get(a)!.x = 24;
    const updated = forceData(layoutWorld([...records, note('new.md')]), w);
    expect(updated.nodes.find(n => n.id === a)).toMatchObject({x: 24});
    expect(updated.nodes.find(n => n.id === 'new.md')).toEqual({id: 'new.md'});
    expect(nodeScale(w, w.entries.get(a)!)).toBeGreaterThan(nodeScale(w, w.entries.get('未分类.md')!));
  });
  it('follows moving centroids without moving notes', () => {
    const w = layoutWorld([note('A/B/1'), note('A/B/2'), note('A/3')]);
    w.stars[0]!.x = 60;
    updateBounds(w);
    expect(w.entries.get('A/B')!.x).toBe(30);
    expect(w.entries.get('A')!.x).toBe(20);
    w.stars[1]!.x = -60;
    updateBounds(w);
    expect(w.entries.get('A')!.x).toBe(0);
    expect(w.stars[0]!.x).toBe(60);
    expect(w.extents.get(w.root)).toBeGreaterThanOrEqual(60);
  });
  it('keeps structure separate from references and fits every descendant into its camera frame', () => {
    const w = layoutWorld(records);
    updateBounds(w);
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
  it('renders each pair once, including long cross-domain links', () => {
    const w = layoutWorld(records);
    w.entries.get(a)!.x = 1000;
    const graph = new WorldNetwork(w);
    const [lines, points] = graph.children as import('three').LineSegments[];
    expect(lines!.geometry.index!.count).toBe(6);
    const position = lines!.geometry.getAttribute('position');
    expect(position).toBe(points!.geometry.getAttribute('position'));
    w.entries.get(a)!.x = 2000;
    graph.updatePositions();
    expect(position.getX(0)).toBe(2000);
    graph.dispose();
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
    const world = layoutWorld(data);
    world.stars.forEach((n, i) => {n.z = i;});
    updateBounds(world);
    expect(world.stars.length).toBe(260);
    expect(world.edges.length).toBe(259);
    for (const item of [...world.stars, ...world.folders]) {
      const p = world.entries.get(item.parent)!;
      expect(Math.hypot(item.x - p.x, item.y - p.y, item.z - p.z) + item.radius).toBeLessThanOrEqual(p.radius + 0.01);
    }
    expect(forceData(world).links).toHaveLength(259);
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
