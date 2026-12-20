// @vitest-environment jsdom
import {expect, it, vi} from 'vitest';
import {isolateStructuralDrag} from '../src/ui/native-graph/drag-ownership';
import {StructuralDrag} from '../src/ui/native-graph/sorting';
import {PeripheralDrag} from '../src/ui/native-graph/peripheral-drag';
import {GraphIndex} from '../src/graph';
import type {NativeNode, NativeRenderer, PixiEvent} from '../src/ui/native-graph/types';

it.each([['Note.md', 100], ['Outer.md', 300]] as const)('does not leave the native canvas panning after clicking %s', (id, x) => {
  const element = document.body.appendChild(document.createElement('canvas'));
  // PIXI can install its canvas capture listener first and hit the background under a note.
  let panning = false;
  const pan = vi.fn();
  element.addEventListener('pointerdown', () => {panning = true;}, true);
  element.addEventListener('pointermove', () => {if (panning) pan();}, true);
  element.addEventListener('pointerup', () => {panning = false;}, true);
  const snapshot = new GraphIndex([{id: 'Note.md', title: 'Note', parents: [], links: [], issues: []}]).neighborhood('Note.md');
  const core = new Map(snapshot.nodes.map(node => [node.id, node]));
  const renderer = {interactiveEl: element, nodeLookup: {}, nodeScale: 1, scale: 1, changed: vi.fn(),
    nodes: [{id: 'Outer.md', x: 300, y: 100, getSize: () => 10}]} as unknown as NativeRenderer;
  const shared = {world: (e: Pick<MouseEvent, 'clientX' | 'clientY'>) => ({x: e.clientX, y: e.clientY}), enabled: () => true,
    focus: vi.fn(), hint: vi.fn(), suppressClick: vi.fn(), click: vi.fn()};
  const positions = {'Note.md': {x: 100, y: 100}};
  const sorter = new StructuralDrag({...shared, press: vi.fn(), scale: () => 1, element, snapshot: () => snapshot, nodes: () => core,
    positions: () => positions, draw: vi.fn(), finish: vi.fn(), preview: vi.fn(), lift: vi.fn()});
  const outer = new PeripheralDrag({...shared, renderer, core: () => core, isNote: () => true, moved: vi.fn(), connect: vi.fn()});
  const pointer = (type: string, clientX: number, buttons = 0) => {
    const event = new MouseEvent(type, {clientX, clientY: 100, buttons, bubbles: true, cancelable: true});
    Object.defineProperty(event, 'pointerId', {value: 1});
    element.dispatchEvent(event);
  };
  try {
    pointer('pointerdown', x, 1); pointer('pointerup', x); pointer('pointermove', 450);
    expect(shared.click).toHaveBeenCalledExactlyOnceWith(id);
    expect(pan).not.toHaveBeenCalled();
    pointer('pointerdown', 500, 1); pointer('pointermove', 550, 1); pointer('pointerup', 550);
    pointer('pointermove', 600);
    expect(pan).toHaveBeenCalledOnce();
  } finally {sorter.destroy(); outer.destroy(); element.remove();}
});

it('prevents an earlier PIXI pointerdown from leaving a native drag attached after sorting', () => {
  const element = document.createElement('canvas'); document.body.append(element);
  const a = {id: 'A'} as NativeNode, outer = {id: 'Outer'} as NativeNode;
  const nativeDown = vi.fn(function(this: NativeRenderer, node: NativeNode) {this.dragNode = node;});
  const renderer = {dragNode: null, onPointerDown: nativeDown} as unknown as NativeRenderer;
  const core = new Set(['Root', 'A', 'B']);
  const cleanup = isolateStructuralDrag(renderer, id => core.has(id));
  const snapshot = new GraphIndex(['Root', 'A', 'B'].map(id => ({id, title: id, parents: id === 'Root' ? [] : ['Root'], links: [], issues: []}))).neighborhood('Root');
  const positions = {A: {x: 100, y: 100}, B: {x: 300, y: 100}};
  const finish = vi.fn();
  // This listener runs before the canvas's capture listener, as PIXI does in Obsidian.
  const pixiDown = () => renderer.onPointerDown?.(a, {} as PixiEvent);
  document.addEventListener('pointerdown', pixiDown, true);
  const sorter = new StructuralDrag({element, press: vi.fn(), scale: () => 1, snapshot: () => snapshot,
    nodes: () => new Map(snapshot.nodes.map(n => [n.id, n])), positions: () => positions,
    world: e => ({x: e.clientX, y: e.clientY}), enabled: () => true,
    draw: vi.fn(), hint: vi.fn(), focus: vi.fn(), finish, click: vi.fn(), suppressClick: vi.fn(),
    preview: vi.fn(), lift: vi.fn()});
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, {clientX: x, clientY: 100, bubbles: true, button: 0});
    Object.defineProperty(event, 'pointerId', {value: 1});
    (type === 'pointerdown' ? element : window).dispatchEvent(event);
  };
  try {
    pointer('pointerdown', 100); pointer('pointermove', 300); pointer('pointerup', 300);
    expect(finish).toHaveBeenCalledExactlyOnceWith('A', 'B');
    expect(nativeDown).not.toHaveBeenCalled(); expect(renderer.dragNode).toBeNull();
    pointer('pointermove', 500); expect(renderer.dragNode).toBeNull();
    renderer.onPointerDown?.(outer, {} as PixiEvent);
    expect(nativeDown).toHaveBeenCalledExactlyOnceWith(outer, {}); expect(renderer.dragNode).toBe(outer);
    renderer.onPointerDown?.(a, {} as PixiEvent); expect(renderer.dragNode).toBeNull();
    core.delete('A'); renderer.onPointerDown?.(a, {} as PixiEvent); expect(renderer.dragNode).toBe(a);
  } finally {sorter.destroy(); cleanup(); document.removeEventListener('pointerdown', pixiDown, true); element.remove();}
  expect(renderer.onPointerDown).toBe(nativeDown);
});
