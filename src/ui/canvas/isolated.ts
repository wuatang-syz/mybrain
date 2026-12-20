import {isRootNote, parentPath} from '../../graph/directory';
import type {GraphNode, Point, RelationRequest} from '../../model/types';
import type {RelationWindow} from './windows';

/** Whichever end was grabbed, only the unfiled note may move. */
export function filingRequest(a: GraphNode, b: GraphNode): RelationRequest | undefined {
  const [loose, destination] = a.zone === 'outer' ? [a, b] : [b, a];
  if (loose.zone !== 'outer' || !isRootNote(loose) || destination.zone === 'outer' || a.id === b.id) return;
  if (destination.kind === 'folder') return {focus: destination.id, target: loose.id, kind: 'child'};
  if (destination.kind === 'note' && parentPath(destination.id)) return {focus: destination.id, target: loose.id, kind: 'sibling'};
  return undefined;
}

export function filingFolder(request: RelationRequest): string {
  return request.kind === 'sibling' ? parentPath(request.focus) : request.focus;
}

/** Alternate opposite corners, then fill the margins outside the scrollable groups. */
export function isolatedSlots(width: number, height: number, rowHeight: number, windows: RelationWindow[]) {
  const available = width - 112;
  const columns = Math.max(3, Math.floor(available / 182));
  const step = available / columns, limit = step - 20;
  const left = -width / 2 + 32 + step / 2, right = left + (columns - 1) * step;
  const top = -height / 2 + rowHeight / 2 + 20;
  const slots: Point[] = [];
  const add = (x: number, y: number) => {
    // The overflow picker and drag hint share the bottom center.
    if (y > height / 2 - rowHeight - 46 && Math.abs(x) < limit / 2 + 110) return;
    if (windows.some(w => w.count && x + limit / 2 > w.x - 38 && x - limit / 2 < w.x + w.width + 38 &&
      y + rowHeight / 2 > w.y - 14 && y - rowHeight / 2 < w.y + w.height + (w.max ? 38 : 12))) return;
    slots.push({x, y});
  };
  add(left, top); add(right, -top); add(right, top); add(left, -top);
  const pitch = rowHeight + 22;
  for (let i = 0; (i + 1) * pitch <= -top; i++) {
    add(left, i * pitch); add(right, -i * pitch);
    if (i) {add(left, -i * pitch); add(right, i * pitch);}
  }
  for (let i = 1; i < columns - 1; i++) {
    add(left + i * step, top); add(right - i * step, -top);
  }
  return {slots, limit};
}
