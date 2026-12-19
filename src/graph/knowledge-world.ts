import type {GraphAccess, GraphEdge, NoteRecord} from '../model/types';

export interface KnowledgeWorldNode {
  id: string;
  title: string;
  kind?: NoteRecord['kind'];
  notePath?: string;
  focused: boolean;
}

export interface KnowledgeWorldSnapshot {
  nodes: KnowledgeWorldNode[];
  links: GraphEdge[];
  totalNeighbors: number;
}

/** A bounded, read-only one-hop view. Obsidian's source graph is never mutated. */
export function knowledgeWorldSnapshot(
  graph: GraphAccess, focus: string, limit = 60,
): KnowledgeWorldSnapshot {
  const center = graph.get(focus);
  if (!center) return {nodes: [], links: [], totalNeighbors: 0};
  const parents = graph.parents(focus);
  const linked = graph.linked(focus);
  const children = graph.children(focus);
  const neighbors = [...new Set([...parents, ...linked, ...children])]
    .filter(id => id !== focus && graph.get(id));
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 60;
  const nodes = [focus, ...neighbors.slice(0, cap)].flatMap(id => {
    const node = graph.get(id);
    return node ? [{id, title: node.title, kind: node.kind, notePath: node.notePath, focused: id === focus}] : [];
  });
  const visible = new Set(nodes.map(node => node.id));
  const keys = new Set<string>();
  const links: GraphEdge[] = [];
  const add = (source: string, target: string, kind: GraphEdge['kind']) => {
    if (source === target || !visible.has(source) || !visible.has(target)) return;
    const pair = kind === 'jump' ? [source, target].sort() : [source, target];
    const key = JSON.stringify([kind, ...pair]);
    if (keys.has(key)) return;
    keys.add(key);
    links.push({source, target, kind});
  };
  for (const parent of parents) add(parent, focus, 'hierarchy');
  for (const child of children) add(focus, child, 'hierarchy');
  for (const id of linked) add(focus, id, 'jump');
  return {nodes, links, totalNeighbors: neighbors.length};
}

