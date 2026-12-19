import {describe, expect, it} from 'vitest';
import {knowledgeWorldSnapshot} from '../src/graph/knowledge-world';
import type {GraphAccess, NoteRecord} from '../src/model/types';

const ids = ['focus', 'parent', 'child', 'linked', 'two-hops'];
const records: NoteRecord[] = ids.map(id => ({id, title: id, parents: [], links: [], issues: []}));
const graph: GraphAccess = {
  all: () => records,
  get: id => records.find(note => note.id === id),
  parents: id => id === 'focus' ? ['parent'] : [],
  children: id => id === 'focus' ? ['child'] : [],
  linked: id => id === 'focus' ? ['focus', 'linked', 'child', 'linked', 'not-found'] : id === 'linked' ? ['two-hops'] : [],
};

describe('knowledge world snapshot', () => {
  it('shows distinct direct neighbors, preserving both link kinds', () => {
    const result = knowledgeWorldSnapshot(graph, 'focus');
    expect(result.nodes.map(node => node.id)).toEqual(['focus', 'parent', 'linked', 'child']);
    expect(result.nodes.filter(node => node.focused).map(node => node.id)).toEqual(['focus']);
    expect(result.links).toEqual([
      {source: 'parent', target: 'focus', kind: 'hierarchy'},
      {source: 'focus', target: 'child', kind: 'hierarchy'},
      {source: 'focus', target: 'linked', kind: 'jump'},
      {source: 'focus', target: 'child', kind: 'jump'},
    ]);
  });

  it('counts omitted neighbors without adding edges to hidden nodes', () => {
    const result = knowledgeWorldSnapshot(graph, 'focus', 1);
    expect(result.totalNeighbors).toBe(3);
    expect(result.nodes.map(node => node.id)).toEqual(['focus', 'parent']);
    expect(result.links).toEqual([{source: 'parent', target: 'focus', kind: 'hierarchy'}]);
  });

  it('handles missing and isolated focus notes', () => {
    expect(knowledgeWorldSnapshot(graph, 'missing').nodes).toEqual([]);
    expect(knowledgeWorldSnapshot(graph, 'two-hops').nodes).toHaveLength(1);
  });
});

