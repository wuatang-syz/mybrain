import type { GraphAccess, NoteRecord } from '../model/types';
import {isIsolatedNote} from '../graph/directory';

export function isolatedNotes(graph: GraphAccess): NoteRecord[] {
  return graph.all().filter(note => isIsolatedNote(graph, note.id));
}

export function graphStatistics(graph: GraphAccess): string {
  const notes = graph.all();
  const isolated = notes.filter(note => isIsolatedNote(graph, note.id)).length;
  return `共 ${notes.filter(note => note.notePath).length} 篇笔记 · ${notes.filter(note => note.kind === 'folder').length} 个文件夹 · 孤立笔记 ${isolated} 篇`;
}
