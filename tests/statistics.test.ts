import {describe, expect, it} from 'vitest';
import {GraphIndex} from '../src/graph';
import {directoryRecords} from '../src/graph/directory';
import type {NoteRecord} from '../src/model/types';
import {graphStatistics, isolatedNotes} from '../src/ui/statistics';

const note = (id: string, changes: Partial<NoteRecord> = {}): NoteRecord => ({
  id, title: id.replace(/\.md$/, ''), parents: [], links: [], issues: [], ...changes,
});

describe('directory isolation', () => {
  it('counts only root-level notes, excluding folders and unlinked notes in folders', () => {
    const graph = new GraphIndex(directoryRecords('知识库', ['项目', '空目录'], [
      note('项目/项目.md'), note('项目/任务.md'), note('根目录笔记.md'),
    ]));
    expect(isolatedNotes(graph).map(item => item.id)).toEqual(['根目录笔记.md']);
    expect(graphStatistics(graph)).toBe('共 3 篇笔记 · 2 个文件夹 · 孤立笔记 1 篇');
  });

  it('excludes root notes with either incoming or outgoing links', () => {
    const graph = new GraphIndex(directoryRecords('知识库', ['项目'], [
      note('项目/项目.md', {links: ['来信.md']}), note('来信.md'),
      note('跳转.md', {links: ['项目/项目.md']}), note('独立.md'),
    ]));
    expect(isolatedNotes(graph).map(item => item.id)).toEqual(['独立.md']);
    expect(graphStatistics(graph)).toContain('孤立笔记 1 篇');
    expect(graph.neighborhood('/').nodes.filter(n => n.zone === 'outer').map(n => n.id)).toEqual(['独立.md']);
    expect(graph.neighborhood('项目/项目.md').counts.jump).toBe(2);
  });

  it('updates both ends of a link when it is added and removed', () => {
    const graph = new GraphIndex(directoryRecords('知识库', [], [note('A.md'), note('B.md')]));
    const source = graph.get('A.md')!;
    for (const links of [[], ['B.md'], []]) {
      graph.upsert({...source, links});
      const count = links.length ? 0 : 2;
      expect(isolatedNotes(graph)).toHaveLength(count);
      expect(graph.neighborhood('/').counts.outer).toBe(count);
      expect(graphStatistics(graph)).toContain(`孤立笔记 ${count} 篇`);
    }
  });
});
