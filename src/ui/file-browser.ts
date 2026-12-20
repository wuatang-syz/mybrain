import {Menu, setIcon, TFile, type TAbstractFile, type TFolder, type Vault} from 'obsidian';
import {parentPath, renamePath, VAULT_ROOT} from '../graph/directory';

const orders = {name: '名称升序', reverse: '名称降序', mtime: '最近修改', ctime: '最近创建'} as const;
export type FileOrder = keyof typeof orders;
const names = new Intl.Collator('zh-CN', {numeric: true, sensitivity: 'base'});
export function compareFiles(a: TAbstractFile, b: TAbstractFile, order: FileOrder): number {
  if ((a instanceof TFile) !== (b instanceof TFile)) return a instanceof TFile ? 1 : -1;
  if ((order === 'mtime' || order === 'ctime') && a instanceof TFile && b instanceof TFile) {
    const delta = b.stat[order] - a.stat[order];
    if (delta) return delta;
  }
  return (order === 'reverse' ? -1 : 1) * names.compare(a.name, b.name) || names.compare(a.path, b.path);
}

export function fileRows(root: TFolder, expanded: Set<string>, query: string, order: FileOrder) {
  const result: {file: TAbstractFile; depth: number}[] = [];
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const compare = (a: TAbstractFile, b: TAbstractFile) => compareFiles(a, b, order);
  const visit = (folder: TFolder, depth: number) => {
    const children = words.length ? folder.children : [...folder.children].sort(compare);
    for (const file of children) {
      if (words.every(word => file.path.toLowerCase().includes(word))) result.push({file, depth: words.length ? 0 : depth});
      if ('children' in file && (words.length || expanded.has(file.path))) visit(file as TFolder, depth + 1);
    }
  };
  visit(root, 0);
  if (words.length) result.sort((a, b) => compare(a.file, b.file));
  return result;
}

interface FileActions {
  current(): string;
  open(file: TAbstractFile, tab: boolean): void;
  context(id: string, event: MouseEvent): void;
  create(folder: string, isFolder: boolean): void;
  move(id: string, destination: string): void;
  rename(file: TAbstractFile): void;
  remove(file: TAbstractFile): void;
  sort(order: FileOrder): void;
}

/** A transient navigator. File operations share the mind map's commands and history. */
export class FileBrowser {
  private panel?: HTMLElement;
  private expanded = new Set<string>();
  private order: FileOrder = 'name';
  private search?: HTMLInputElement;
  private list?: HTMLElement;
  private count?: HTMLElement;
  private dragged?: TAbstractFile;
  private limit = 150;
  private trigger: HTMLButtonElement;
  private active = '/';
  constructor(private host: HTMLElement, toolbar: HTMLElement, private vault: Vault, private actions: FileActions) {
    this.trigger = this.icon(toolbar, 'folder-tree', '浏览文件', () => this.panel ? this.close() : this.open());
    toolbar.prepend(this.trigger);
    this.trigger.setAttribute('aria-expanded', 'false');
  }
  private icon(parent: HTMLElement, glyph: string, label: string, run: (event: MouseEvent) => void) {
    const button = parent.createEl('button', {cls: 'brain-button brain-file-icon', attr: {'aria-label': label}});
    setIcon(button, glyph); button.onclick = run;
    return button;
  }
  private outside = (event: PointerEvent) => {
    const path = event.composedPath();
    if (this.panel && !path.includes(this.panel) && !path.includes(this.trigger) && path.includes(this.host)) this.close();
  };
  close(): void {
    this.host.ownerDocument.removeEventListener('pointerdown', this.outside, true);
    this.panel?.remove(); this.panel = undefined; this.list = undefined; this.search = undefined; this.count = undefined;
    this.dragged = undefined;
    this.trigger.setAttribute('aria-expanded', 'false');
  }
  open(id = this.actions.current()): void {
    if (!this.panel) {
      const panel = this.panel = this.host.createDiv({cls: 'brain-files', attr: {role: 'region', 'aria-label': '文件目录'}});
      this.trigger.setAttribute('aria-expanded', 'true');
      this.host.ownerDocument.addEventListener('pointerdown', this.outside, true);
      const head = panel.createDiv({cls: 'brain-files-head'});
      head.createEl('strong', {text: '文件'});
      this.count = head.createSpan();
      this.icon(head, 'file-plus', '在当前目录新建笔记', () => this.actions.create(this.folder(), false));
      this.icon(head, 'folder-plus', '在当前目录新建文件夹', () => this.actions.create(this.folder(), true));
      this.icon(head, 'arrow-up-down', '排序', event => {
        const menu = new Menu();
        for (const key of Object.keys(orders) as FileOrder[]) menu.addItem(item => item.setTitle(orders[key]).setChecked(this.order === key)
          .onClick(() => {this.order = key; this.refresh();}));
        menu.addSeparator();
        menu.addItem(item => item.setTitle('将当前排序应用到导图').setIcon('list-tree').onClick(() => this.actions.sort(this.order)));
        menu.showAtMouseEvent(event);
      });
      this.icon(head, 'locate-fixed', '定位当前节点', () => this.open());
      this.icon(head, 'chevrons-down-up', '全部折叠', () => {this.expanded.clear(); this.open('/');});
      this.icon(head, 'x', '关闭目录', () => this.close());
      const search = this.search = panel.createEl('input', {type: 'search', placeholder: '搜索文件名或路径…', attr: {'aria-label': '搜索文件名或路径'}});
      search.oninput = () => {this.limit = 150; this.refresh();};
      this.list = panel.createDiv({cls: 'brain-file-list'});
      panel.onkeydown = event => {
        if (event.key === 'Escape') {event.stopPropagation(); this.close(); this.trigger.focus(); return;}
        const rows = Array.from(this.list!.querySelectorAll<HTMLButtonElement>('.brain-file-name'));
        const index = rows.indexOf(event.target as HTMLButtonElement);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const next = index + (event.key === 'ArrowDown' ? 1 : -1);
          if (next < 0) search.focus(); else rows[next]?.focus();
        } else if (event.key === 'Enter' && event.target === search && !event.isComposing) rows[0]?.click();
      };
    }
    this.active = id;
    this.search!.value = '';
    this.limit = 150;
    let path = id;
    while (path && path !== '/') {this.expanded.add(path); path = parentPath(path);}
    this.refresh(true);
    this.search!.focus();
  }
  private folder(): string {
    const current = this.vault.getAbstractFileByPath(this.active);
    return current instanceof TFile ? parentPath(current.path) || '/' : current?.path ?? '/';
  }
  private dropTarget(row: HTMLElement, folder: string): void {
    row.ondragover = event => {
      const path = this.dragged?.path;
      if (!path || folder === path || folder.startsWith(path + '/') || (parentPath(path) || '/') === folder) return;
      event.preventDefault(); row.classList.add('is-drop-target');
    };
    row.ondragleave = () => row.classList.remove('is-drop-target');
    row.ondrop = event => {
      event.preventDefault(); event.stopPropagation();
      row.classList.remove('is-drop-target');
      if (this.dragged) this.actions.move(this.dragged.path, folder);
      this.dragged = undefined;
    };
  }
  renamed(from: string, to: string): void {
    this.active = renamePath(this.active, from, to);
    this.expanded = new Set([...this.expanded].map(path => renamePath(path, from, to)));
    this.refresh();
  }
  refresh(reveal = false): void {
    const list = this.list;
    if (!list || !this.search || !this.count) return;
    const y = list.scrollTop;
    list.empty();
    const query = this.search.value.trim(), root = this.vault.getRoot();
    const rows = fileRows(root, this.expanded, query, this.order);
    this.count.setText(String(rows.length));
    if (!query) {
      rows.unshift({file: root, depth: -1});
      if (reveal) this.limit = Math.max(this.limit, rows.findIndex(r => r.file.path === this.active) + 30);
    }
    let selected: HTMLElement | undefined;
    for (const {file, depth} of rows.slice(0, this.limit)) {
      const isRoot = file === root, id = isRoot ? VAULT_ROOT : file.path, folder = !(file instanceof TFile);
      const row = list.createDiv({cls: 'brain-file-row'});
      row.style.paddingInlineStart = Math.min(120, 12 * (depth + 1)) + 'px';
      if (this.active === id) {row.classList.add('is-current'); selected = row;}
      const expanded = this.expanded.has(id);
      if (folder && !isRoot && !query) {
        const toggle = this.icon(row, expanded ? 'chevron-down' : 'chevron-right', expanded ? '折叠' : '展开', () => {
          if (expanded) this.expanded.delete(id); else this.expanded.add(id);
          this.active = id; this.refresh();
        });
        toggle.setAttribute('aria-expanded', String(expanded));
      } else row.createSpan({cls: 'brain-file-spacer'});
      const name = row.createEl('button', {cls: 'brain-button brain-file-name'});
      name.title = isRoot ? this.vault.getName() : id;
      setIcon(name.createSpan(), isRoot ? 'vault' : folder ? 'folder' : file.extension === 'md' ? 'file-text' : 'paperclip');
      const text = name.createSpan({cls: 'brain-file-text'});
      text.createSpan({text: isRoot ? this.vault.getName() : file instanceof TFile && file.extension === 'md' ? file.basename : file.name});
      if (query) text.createEl('small', {text: parentPath(id) || this.vault.getName()});
      name.onclick = event => {
        this.active = id;
        if (folder && !query) {this.expanded.add(id); this.refresh();}
        else this.close();
        this.actions.open(file, event.ctrlKey || event.metaKey);
      };
      name.onkeydown = event => {
        if (isRoot || (event.key !== 'F2' && event.key !== 'Delete')) return;
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'F2') this.actions.rename(file); else this.actions.remove(file);
      };
      const context = (event: MouseEvent) => {event.preventDefault(); event.stopPropagation(); this.actions.context(id, event);};
      row.oncontextmenu = context;
      this.icon(row, 'ellipsis', '更多文件操作', context);
      if (!isRoot) {
        name.draggable = true;
        name.ondragstart = event => {this.dragged = file; event.dataTransfer?.setData('text/plain', id);};
        name.ondragend = () => {this.dragged = undefined; list.querySelectorAll('.is-drop-target').forEach(el => el.classList.remove('is-drop-target'));};
      }
      if (folder) this.dropTarget(row, id);
    }
    if (!rows.length) list.createDiv({cls: 'brain-files-empty', text: '未找到匹配的文件'});
    if (rows.length > this.limit) list.createEl('button', {cls: 'brain-button', text: '显示更多'}).onclick = () => {this.limit += 150; this.refresh();};
    if (reveal && selected) selected.scrollIntoView?.({block: 'nearest'}); else list.scrollTop = reveal ? 0 : y;
  }
}
