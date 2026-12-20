import {afterEach, describe, expect, it, vi} from 'vitest';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {TFile, getFrontMatterInfo, parseYaml, stringifyYaml, type App, type TAbstractFile} from 'obsidian';
import {GraphIndex} from '../src/graph';
import {directoryRecords, parentPath, VAULT_ROOT} from '../src/graph/directory';
import {VaultIndexer} from '../src/obsidian/indexer';
import {DirectoryService} from '../src/obsidian/directory-service';
import {isolatedNotes} from '../src/ui/statistics';
import {filingRequest} from '../src/ui/canvas/isolated';
import {rootPaths} from '../src/ui/navigation';
import {directoryGraphData} from '../src/ui/native-graph/data';

const diskSamples: string[] = [];
function sample(initial: Record<string, string | null>, disk?: string) {
  type File = TAbstractFile & {children?: File[]};
  const files = new Map<string, File>(), contents = new Map<string, string>();
  const events = new Map<string, Set<(...args: unknown[]) => void>>();
  const on = (name: string, callback: (...args: unknown[]) => void) => {
    const set = events.get(name) ?? new Set(); set.add(callback); events.set(name, set); return {name, callback};
  };
  const emit = (name: string, ...args: unknown[]) => {for (const callback of events.get(name) ?? []) callback(...args);};
  const offref = (ref: {name: string; callback: (...args: unknown[]) => void}) => events.get(ref.name)?.delete(ref.callback);
  const metadata = (file: TFile) => {
    const text = contents.get(file.path) ?? '', info = getFrontMatterInfo(text);
    const props = info.exists ? parseYaml(info.frontmatter) as Record<string, unknown> : {};
    return {frontmatter: props, links: [...text.slice(info.contentStart).matchAll(/\[\[([^\]]+)\]\]/g)].map(match => ({link: match[1]!}))};
  };
  const resolve = (link: string) => {
    const stem = link.split('#')[0]!.split('|')[0]!, exact = files.get(stem.endsWith('.md') ? stem : stem + '.md');
    return exact instanceof TFile ? exact : [...files.values()].find(file => file instanceof TFile && file.path.split('/').pop() === stem.replace(/\.md$/, '') + '.md') ?? null;
  };
  const children = () => {for (const file of files.values()) if (file.children) file.children = [...files.values()].filter(other => other !== file && (parentPath(other.path) || '/') === file.path);};
  const add = (path: string, content: string | null): File => {
    if (files.has(path)) throw new Error(`exists: ${path}`);
    const folder = parentPath(path); if (folder && !files.has(folder)) add(folder, null);
    const file = content === null ? {path, name: path.split('/').pop(), children: []} as unknown as File
      : Object.assign(new TFile(), {path, extension: path.split('.').pop(), basename: path.split('/').pop()!.replace(/\.md$/, '')});
    if (disk) {if (content === null) mkdirSync(join(disk, path)); else writeFileSync(join(disk, path), content);}
    files.set(path, file); if (content !== null) contents.set(path, content); children(); emit('create', file); return file;
  };
  files.set('/', {path: '/', children: []} as unknown as File);
  for (const [path, content] of Object.entries(initial)) add(path, content);
  const rename = vi.fn(async (file: File, to: string) => {
    if (files.has(to)) throw new Error('exists');
    const from = file.path;
    if (disk) renameSync(join(disk, from), join(disk, to));
    for (const [path, child] of [...files]) if (path === from || path.startsWith(from + '/')) {
      const target = to + path.slice(from.length); files.delete(path); child.path = target; files.set(target, child);
      if (contents.has(path)) {contents.set(target, contents.get(path)!); contents.delete(path);}
      if (child instanceof TFile) child.basename = target.split('/').pop()!.replace(/\.md$/, '');
    }
    children(); emit('rename', file, from);
  });
  const app = {vault: {configDir: '.obsidian', on, offref, getName: () => '示例知识库', getAllLoadedFiles: () => [...files.values()],
    getMarkdownFiles: () => [...files.values()].filter(file => file instanceof TFile && file.extension === 'md'),
    getAbstractFileByPath: (path: string) => files.get(path), read: async (file: TFile) => disk ? readFileSync(join(disk, file.path), 'utf8') : contents.get(file.path)!,
    process: async (file: TFile, change: (text: string) => string) => {
      const next = change(contents.get(file.path)!); contents.set(file.path, next);
      if (disk) writeFileSync(join(disk, file.path), next); emit('changed', file); return next;
    }, createFolder: async (path: string) => add(path, null), create: async (path: string, content: string) => add(path, content)},
  metadataCache: {on, offref, getFileCache: metadata, getFirstLinkpathDest: resolve},
  fileManager: {generateMarkdownLink: (file: TFile) => '[[' + file.path.replace(/\.md$/i, '') + ']]', renameFile: rename, trashFile: async (file: File) => {
    if (file.children?.length) throw new Error('not empty');
    if (disk) {mkdirSync(join(disk, '.trash'), {recursive: true}); renameSync(join(disk, file.path), join(disk, '.trash', String(Date.now()) + '-' + files.size));}
    files.delete(file.path); contents.delete(file.path); children(); emit('delete', file);
  }, processFrontMatter: async (file: TFile, change: (data: Record<string, unknown>) => void) => {
    const text = contents.get(file.path)!, info = getFrontMatterInfo(text), data = info.exists ? parseYaml(info.frontmatter) as Record<string, unknown> : {};
    change(data); contents.set(file.path, `---\n${stringifyYaml(data)}---\n${text.slice(info.contentStart)}`); if (disk) writeFileSync(join(disk, file.path), contents.get(file.path)!); emit('changed', file);
  }}} as unknown as App;
  const graph = new GraphIndex();
  const indexer: VaultIndexer = new VaultIndexer(app, graph);
  const service = new DirectoryService(app, graph, indexer); indexer.start();
  return {app, files, contents, graph, indexer, service, rename, add, emit};
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const folder of diskSamples.splice(0)) {
    const absolute = resolve(folder), allowed = resolve(tmpdir()) + sep + 'mybrain-directory-';
    if (!absolute.startsWith(allowed)) throw new Error('Unsafe sample cleanup path');
    rmSync(absolute, {recursive: true});
  }
});

describe('directory projection', () => {
  it('keeps empty folders and same-name notes separate, with exact file link identities', () => {
    const f=sample({'Empty':null,'Topic/Topic.md':'[[Topic/Child]]','Topic/Child.md':'[[Topic/Topic]]','Ref.md':'[[Topic/Topic]]','asset.pdf':'asset'});
    expect(f.graph.get('Topic')).toMatchObject({kind:'folder',links:[]});
    expect(f.graph.get('Topic/Topic.md')).toMatchObject({kind:'note',notePath:'Topic/Topic.md'});
    expect(f.graph.linked('Topic/Child.md')).toEqual(['Topic/Topic.md']);
    expect(f.graph.linked('Ref.md')).toEqual(['Topic/Topic.md']);
    expect(f.graph.get('Empty')).toBeDefined();expect(f.graph.get('asset.pdf')).toBeUndefined();
    expect(rootPaths(f.graph,'/').get('Topic/Child.md')).toEqual(['/','Topic','Topic/Child.md']);
    expect(directoryGraphData(f.graph).nodes['Topic/Child.md']!.links['Topic/Topic.md']).toBe(true);
    expect(isolatedNotes(f.graph)).toEqual([]);f.indexer.stop();
  });
  it('excludes filed notes from the isolated list', () => {
    const f=sample({'A/A.md':'','A/B.md':'','Loose.md':''});
    expect(isolatedNotes(f.graph).map(n=>n.id)).toEqual(['Loose.md']);
    expect(directoryRecords('空库',[],[])).toHaveLength(1);f.indexer.stop();
  });
});

describe('directory commands and history', () => {
  it('renames a folder and its contents, then undoes and redoes the change', async () => {
    const f = sample({'项目/草稿.md': '正文', '项目/图.png': 'image', '已存在': null});
    const folder = f.files.get('项目')!;
    await expect(f.service.rename(folder, '已存在')).rejects.toThrow('已存在');
    await expect(f.service.rename(folder, '../外部')).rejects.toThrow();
    await expect(f.service.rename(f.files.get('/')!, '库')).rejects.toThrow();
    await f.service.rename(folder, '存档');
    expect(f.graph.get('存档/草稿.md')).toBeDefined();
    expect(f.contents.get('存档/图.png')).toBe('image');
    await f.service.undo();
    expect(f.contents.get('项目/草稿.md')).toBe('正文');
    await f.service.redo();
    expect(f.contents.get('存档/草稿.md')).toBe('正文');
    f.indexer.stop();
  });
  it('copies a note without changing its source and protects edited copies on undo', async () => {
    const f = sample({'A.md': '正文 [[B]]', 'B.md': '原文'});
    const file = f.files.get('A.md') as TFile;
    await expect(f.service.duplicate(file, 'B')).rejects.toThrow('已存在');
    await f.service.duplicate(file, '副本.md');
    expect(f.contents.get('副本.md')).toBe('正文 [[B]]');
    await f.service.rename(file, '新名称');
    expect(f.contents.get('新名称.md')).toBe('正文 [[B]]');
    await f.service.undo();
    f.contents.set('副本.md', '已修改');
    await expect(f.service.undo()).rejects.toThrow('已被编辑');
    expect(f.contents.get('A.md')).toBe('正文 [[B]]');
    f.indexer.stop();
  });
  it('moves and restores an attachment without turning it into a note', async () => {
    const f = sample({'附件': null, '图.png': 'image'});
    await f.service.move('图.png', '附件');
    expect(f.contents.get('附件/图.png')).toBe('image');
    expect(f.graph.get('附件/图.png')).toBeUndefined();
    await f.service.undo();
    expect(f.contents.get('图.png')).toBe('image');
    f.indexer.stop();
  });
  it.each(['Projects/One', 'Projects/One/Topic.md'])('files a loose note via %s and restores its peripheral slot on undo', async destination => {
    const disk = mkdtempSync(join(tmpdir(), 'mybrain-directory-')); diskSamples.push(disk);
    const f = sample({'Projects/One/Topic.md': 'topic', 'Draft.md': 'keep draft content'}, disk);
    const nodes = () => f.graph.neighborhood('Projects/One/Topic.md').nodes;
    const draft = nodes().find(n => n.id === 'Draft.md')!, target = nodes().find(n => n.id === destination)!;
    expect(draft.zone).toBe('outer');
    const request = filingRequest(draft, target)!;
    expect(filingRequest(target, draft)).toEqual(request);
    expect(f.service.describe(request)).toBe('移动到 Projects/One/Draft.md');
    await f.service.apply(request);
    expect(existsSync(join(disk, 'Draft.md'))).toBe(false);
    expect(readFileSync(join(disk, 'Projects/One/Draft.md'), 'utf8')).toBe('keep draft content');
    expect(isolatedNotes(f.graph)).toEqual([]);
    expect(nodes().find(n => n.id === 'Projects/One/Draft.md')?.zone).toBe('sibling');
    await f.service.undo();
    expect(nodes().find(n => n.id === 'Draft.md')?.zone).toBe('outer');
    await f.service.redo();
    expect(readFileSync(join(disk, 'Projects/One/Draft.md'), 'utf8')).toBe('keep draft content');
    f.indexer.stop();
  });
  it('moves real files with attachments and undoes/redoes without changing content', async () => {
    const disk=mkdtempSync(join(tmpdir(),'mybrain-directory-'));diskSamples.push(disk);
    const f=sample({'项目/项目.md':'实际正文','项目/asset.pdf':'asset','Archive':null},disk);
    await f.service.createRelative('项目','child','任务','任务正文');
    await f.service.move('项目','Archive');
    expect(readFileSync(join(disk,'Archive/项目/任务.md'),'utf8')).toBe('任务正文');
    expect(readFileSync(join(disk,'Archive/项目/asset.pdf'),'utf8')).toBe('asset');
    await f.service.undo();await f.service.undo();
    expect(readFileSync(join(disk,'项目/项目.md'),'utf8')).toBe('实际正文');
    expect(existsSync(join(disk,'项目/任务.md'))).toBe(false);
    await f.service.redo();await f.service.redo();
    expect(readFileSync(join(disk,'Archive/项目/任务.md'),'utf8')).toBe('任务正文');f.indexer.stop();
  });
  it('rejects note children and note parents without auto-creating folders', async () => {
    const f=sample({'A.md':'a','B.md':'b'});
    await expect(f.service.createRelative('A.md','child','B','')).rejects.toThrow('只有文件夹');
    await expect(f.service.apply({focus:'A.md',target:'B.md',kind:'parent'})).rejects.toThrow('只有文件夹');
    await expect(f.service.createFolder('A.md','Sub')).rejects.toThrow('只有文件夹');
    expect(f.files.has('A')).toBe(false);expect(f.rename).not.toHaveBeenCalled();f.indexer.stop();
  });
  it('creates a parent directory and restores it through multiple undo/redo cycles', async () => {
    const f=sample({'A.md':'a'});
    await f.service.createRelative('A.md','parent','Parent','');
    expect(f.contents.get('Parent/A.md')).toBe('a');
    for(let i=0;i<2;i++){await f.service.undo();expect(f.contents.get('A.md')).toBe('a');await f.service.redo();}
    expect(f.graph.parents('Parent/A.md')).toEqual(['Parent']);f.indexer.stop();
  });
  it('preflights duplicates, self moves, descendants and the vault root', async () => {
    const f=sample({'A.md':'a','B/A.md':'b','B/Sub':null});
    await expect(f.service.move('A.md','B')).rejects.toThrow('目标已存在');
    await expect(f.service.move('B','B/Sub')).rejects.toThrow('自身');
    await expect(f.service.move(VAULT_ROOT,'B')).rejects.toThrow('根节点');
    expect(f.rename).not.toHaveBeenCalled();f.indexer.stop();
  });
  it('rolls back creating a parent when its file move fails', async () => {
    const f=sample({'A.md':'a'});f.rename.mockRejectedValueOnce(new Error('disk failure'));
    await expect(f.service.createRelative('A.md','parent','Parent','')).rejects.toThrow('disk failure');
    expect(f.files.has('Parent')).toBe(false);expect(f.contents.get('A.md')).toBe('a');expect(f.service.canUndo).toBe(false);f.indexer.stop();
  });
  it('does not remove external additions when undoing a created folder', async () => {
    const f=sample({'A.md':'a'});await f.service.createRelative('A.md','parent','Parent','');f.add('Parent/other.pdf','external');
    await expect(f.service.undo()).rejects.toThrow('其他内容');
    expect(f.contents.get('Parent/A.md')).toBe('a');expect(f.contents.get('Parent/other.pdf')).toBe('external');f.indexer.stop();
  });
  it('rebinds created note identities through move and creation histories', async () => {
    const f=sample({'A':null,'B':null});await f.service.createRelative('A','child','New','body');await f.service.move('A/New.md','B');
    for(let i=0;i<2;i++){await f.service.undo();await f.service.undo();await f.service.redo();await f.service.redo();}
    expect(f.contents.get('B/New.md')).toBe('body');f.indexer.stop();
  });
  it('refuses to undo an edited or externally replaced created note', async () => {
    const f=sample({'A':null});await f.service.createRelative('A','child','New','body');
    f.contents.set('A/New.md','edited');await expect(f.service.undo()).rejects.toThrow('已被编辑');
    await f.app.fileManager.trashFile(f.files.get('A/New.md')!);f.add('A/New.md','body');await f.indexer.settled();
    await expect(f.service.undo()).rejects.toThrow('外部替换');expect(f.contents.get('A/New.md')).toBe('body');f.indexer.stop();
  });
});

describe('native link commands', () => {
  it('deduplicates recent committed links while native metadata is catching up', async () => {
    const f=sample({'A.md':'a','B.md':'b'});
    await f.service.apply({focus:'A.md',target:'B.md',kind:'jump'});
    const content=f.contents.get('A.md');
    vi.spyOn(f.app.metadataCache,'getFileCache').mockReturnValue({});
    f.indexer.refresh('A.md'); expect(f.graph.linked('A.md')).toEqual([]);
    expect(await f.service.apply({focus:'B.md',target:'A.md',kind:'jump'})).toBe(false);
    expect(f.contents.get('A.md')).toBe(content); f.indexer.stop();
  });
  it('refuses to undo a link on an externally replaced source file', async () => {
    const f=sample({'A.md':'a','B.md':'b'});
    await f.service.apply({focus:'A.md',target:'B.md',kind:'jump'});
    const content=f.contents.get('A.md')!;
    await f.app.fileManager.trashFile(f.files.get('A.md')!);f.add('A.md',content);
    await expect(f.service.undo()).rejects.toThrow('外部替换');
    expect(f.contents.get('A.md')).toBe(content);f.indexer.stop();
  });
  it('appends body links, leaves properties untouched, and shares undo history with directory moves', async () => {
    const original='---\nicon: 💡\n---\noriginal';
    const f=sample({'A.md':original,'B.md':'b','Folder':null});
    await f.service.apply({focus:'A.md',target:'B.md',kind:'jump'});
    expect(f.contents.get('A.md')).toBe(original+'\n\n[[B]]\n');expect(f.graph.linked('B.md')).toEqual(['A.md']);
    expect(await f.service.apply({focus:'B.md',target:'A.md',kind:'jump'})).toBe(false);
    await f.service.move('A.md','Folder');await f.service.undo();await f.service.undo();
    expect(f.contents.get('A.md')).toBe(original);
    await f.service.redo();expect(f.graph.linked('A.md')).toEqual(['B.md']);f.indexer.stop();
  });
  it('preserves a native directory relationship while adding a jump to a sibling', async () => {
    const f=sample({'A/B.md':'b','A/C.md':'c'});await f.service.apply({focus:'A/B.md',target:'A/C.md',kind:'jump'});
    expect(f.graph.parents('A/B.md')).toEqual(['A']);expect(f.graph.parents('A/C.md')).toEqual(['A']);
    expect(f.graph.linked('A/B.md')).toEqual(['A/C.md']);f.indexer.stop();
  });
  it('creates a jump note and reverses both the file and link as one operation', async () => {
    const f=sample({'A.md':'a'});await f.service.createRelative('A.md','jump','B','b');
    expect(f.graph.linked('A.md')).toEqual(['B.md']);await f.service.undo();
    expect(f.contents.get('A.md')).toBe('a');expect(f.files.has('B.md')).toBe(false);
    await f.service.redo();expect(f.graph.linked('A.md')).toEqual(['B.md']);f.indexer.stop();
  });
  it('rolls back a newly created jump note when writing the source fails', async () => {
    const f=sample({'A.md':'a'});vi.spyOn(f.app.vault,'process').mockRejectedValueOnce(new Error('write failed'));
    await expect(f.service.createRelative('A.md','jump','B','b')).rejects.toThrow('write failed');
    expect(f.files.has('B.md')).toBe(false);expect(f.contents.get('A.md')).toBe('a');expect(f.service.canUndo).toBe(false);f.indexer.stop();
  });
  it('preserves concurrent external content on undo conflicts', async () => {
    const f=sample({'A.md':'a','B.md':'b'});await f.service.apply({focus:'A.md',target:'B.md',kind:'jump'});
    f.contents.set('A.md','external');await expect(f.service.undo()).rejects.toThrow('外部修改');
    expect(f.contents.get('A.md')).toBe('external');expect(f.service.canUndo).toBe(true);f.indexer.stop();
  });
});
