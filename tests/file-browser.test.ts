import {expect, it} from 'vitest';
import {TFile, type TFolder, type TAbstractFile} from 'obsidian';
import {fileRows} from '../src/ui/file-browser';

const note = (path: string, mtime: number) => Object.assign(new TFile(), {path, name: path.split('/').pop()!, stat: {mtime, ctime: 10 - mtime}});
const folder = (path: string, children: TAbstractFile[]) => ({path, name: path, children}) as TFolder;
const root = folder('/', [note('10.md', 4), note('2.md', 1), folder('工作', [note('工作/项目.pdf', 3), note('工作/2.md', 2)])]);
it('sorts siblings naturally or by date without changing vault order', () => {
  for (const [key, expected] of [['name', '2.md'], ['reverse', '10.md'], ['mtime', '10.md'], ['ctime', '2.md']] as const) {
    const rows = fileRows(root, new Set(), '', key);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.file.path).toBe('工作');
    expect(rows[1]!.file.path).toBe(expected);
  }
  expect(root.children[0]!.path).toBe('10.md');
});
it('searches collapsed paths and attachments while preserving expansion state', () => {
  const expanded = new Set<string>();
  expect(fileRows(root, expanded, '工作 PDF', 'name').map(r => r.file.path)).toEqual(['工作/项目.pdf']);
  expect(fileRows(root, expanded, '2.md', 'name')).toHaveLength(2);
  expect(expanded.size).toBe(0);
  expanded.add('工作');
  expect(fileRows(root, expanded, '', 'name').map(r => r.depth)).toEqual([0, 1, 1, 0, 0]);
});
