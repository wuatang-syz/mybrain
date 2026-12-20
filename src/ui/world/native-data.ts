import type {NodeObject} from '3d-force-graph';
import type {NoteRecord} from '../../model/types';

export interface NativeNote extends NodeObject {
  id: string;
  title: string;
  user: string;
}

// The example groups blocks by author. For a vault the analogous category
// is the top-level folder. Never let the library mutate Obsidian's records.
export function nativeData(records: NoteRecord[]) {
  const notes = records.filter(n => n.kind !== 'root' && n.kind !== 'folder');
  const ids = new Set(notes.map(n => n.id));
  const nodes: NativeNote[] = notes.map(({id, title}) => ({
    id, title, user: id.includes('/') ? id.split('/')[0]! : '根目录',
  }));
  const links = notes.flatMap(n => [...new Set(n.links)]
    .filter(target => target !== n.id && ids.has(target))
    .map(target => ({source: n.id, target})));
  return {nodes, links};
}
