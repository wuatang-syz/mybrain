import {VAULT_ROOT, isIsolatedNote, joinPath, parentPath} from '../graph/directory';
import {DirectoryDialog} from './directory-dialog';
import {FileBrowser, compareFiles} from './file-browser';
import {siblingPath} from '../obsidian/directory-service';
import type {TAbstractFile} from 'obsidian';
import {directoryGraphData} from './native-graph/data';
import {loadMindMapSettings, type MindMapSettings} from '../mind-map-settings';
import {MindMapPanel} from './mind-map-panel';
import { assertNativeView, type NativeRegistry, type NativeView } from './native-graph/types';
import { graphStatistics, isolatedNotes } from './statistics';
import { ItemView, Menu, Platform, setIcon, stringifyYaml, getFrontMatterInfo, TFile, type WorkspaceLeaf } from 'obsidian';
import type {WorldCanvas} from './world';
import type BrainPlugin from '../main';
import type { GraphEdge, LayoutState, Neighborhood, Point, RelationKind, RelationRequest } from '../model/types';
import { NativeGraphCanvas } from './native-graph';
import { NodeCreator, type CreatorRequest } from './creator';
import { NotePicker, RelationModal, showOverflow } from './dialogs';
import { rootPaths } from './navigation';
import { BrainToolbar, type BrainMode } from './toolbar';
import { BrainRootBar } from './root-bar';
import { BrainFooterControls } from './footer-controls';
import { matchShortcut, shortcutLabel, type ShortcutAction } from '../shortcuts';

export const VIEW_TYPE = 'obsidian-brain-view';
export class BrainView extends ItemView {
  private mode: BrainMode = 'mind';
  private mindPanel?: MindMapPanel;
  private mindSettingsButton?: HTMLButtonElement;
  private graphClickTimer?: number;
  private graphView?: NativeView;
  private world?: WorldCanvas;
  private worldLoad = 0;
  private worldLoading = false;
  private worldFailed = false;
  private canvas: NativeGraphCanvas | undefined;
  private information?: HTMLElement;
  private informationTimer?: number;
  private status: HTMLElement | undefined;
  private stage: HTMLElement | undefined;
  private toolbar: BrainToolbar | undefined;
  private rootBar: BrainRootBar | undefined;
  private footer: BrainFooterControls | undefined;
  private neighborhood: Neighborhood | undefined;
  private focusId: string | null = null;
  private history: string[] = [];
  private cursor = -1;
  private unsubscribe: (() => void) | undefined;
  private frame: number | undefined;
  private closed = false;
  private displayedFocus: string | null = null;
  private busy = false;
  private undoButton: HTMLButtonElement | undefined;
  private redoButton: HTMLButtonElement | undefined;
  private backButton: HTMLButtonElement | undefined;
  private nextButton: HTMLButtonElement | undefined;
  private followButton: HTMLButtonElement | undefined;
  private creator: NodeCreator | undefined;
  private selectedNoteId?: string;
  private files?: FileBrowser;

  constructor(leaf: WorkspaceLeaf, private readonly brain: BrainPlugin) { super(leaf); }
  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return 'TheMind'; }
  getIcon(): string { return 'brain-circuit'; }
  async onOpen(): Promise<void> {
    this.closed = false;
    this.contentEl.empty(); this.contentEl.addClass('brain-view');
    this.toolbar = new BrainToolbar(this.contentEl, { vault: this.app.vault.getName(), renderIcon: setIcon, switchMode: graph => this.switchMode(graph), run: action => {
      if (action === 'back' || action === 'next') this.runShortcut(action);
      else if (action === 'search') this.search();
      else if (action === 'create') this.brain.newNote(this);
      else if (action === 'follow') {
        this.brain.data.settings.followActive = !this.brain.data.settings.followActive;
        this.brain.scheduleSave(); this.refresh();
      } else void this.brain.runHistory(action);
    }});
    const buttons = this.toolbar.buttons;
    this.files = new FileBrowser(this.contentEl, this.toolbar.element, this.app.vault, {
      current: () => this.selectedNoteId ?? this.focusId ?? VAULT_ROOT,
      open: (file, tab) => this.openFile(file, tab),
      context: (id, event) => this.context(id, event),
      create: (folder, isFolder) => isFolder ? this.newFolder(folder) : this.quickNote(folder),
      move: (id, folder) => this.moveTo(id, folder),
      rename: file => this.nameFile(file),
      remove: file => this.removeFile(file),
      sort: order => {
        this.canvas?.sortFiles((a, b) => {
          const left = this.app.vault.getAbstractFileByPath(a), right = this.app.vault.getAbstractFileByPath(b);
          return left && right ? compareFiles(left, right, order) : a.localeCompare(b);
        });
        this.files?.close();
      },
    });
    const refreshFiles = () => this.files?.refresh();
    this.registerEvent(this.app.vault.on('create', refreshFiles));
    this.registerEvent(this.app.vault.on('delete', refreshFiles));
    this.registerEvent(this.app.vault.on('modify', refreshFiles));
    this.registerEvent(this.app.vault.on('rename', (file, from) => this.files?.renamed(from, file.path)));
    this.backButton = buttons.back; this.nextButton = buttons.next; this.followButton = buttons.follow;
    this.undoButton = buttons.undo; this.redoButton = buttons.redo;
    const folderButton = this.toolbar.menu.createEl('button', {text: '新建文件夹', cls: 'brain-button'});
    folderButton.onclick = () => this.newFolder(this.focusId ?? VAULT_ROOT);
    const isolatedButton = this.toolbar.menu.createEl('button', {text: '查看孤立笔记', cls: 'brain-button'});
    isolatedButton.onclick = () => {
      const notes = isolatedNotes(this.brain.graph);
      if (notes.length) this.search(notes, '搜索孤立笔记…');
      else this.showInformation('当前没有孤立笔记。');
    };
    this.rootBar = new BrainRootBar(this.toolbar.rootHost, this.toolbar.menu, {
      home: () => {
        if (this.mode === 'world') {this.world?.go(VAULT_ROOT);return;}
        this.switchMode('mind'); if (this.brain.data.globalRoot) this.focus(this.brain.data.globalRoot);
      },
      choose: () => this.brain.chooseGlobalRoot(),
      renderIcon: setIcon,
    });
    this.stage = this.contentEl.createDiv({cls: 'brain-stage'});
    this.status = this.contentEl.createDiv({cls: 'brain-status', attr: {'role': 'status', 'aria-live': 'polite'}});
    this.footer = new BrainFooterControls(this.contentEl, {
      zoomOut: () => this.zoomCanvas(-1), zoomIn: () => this.zoomCanvas(1), fit: () => this.fitCanvas(),
    });
    this.information = this.contentEl.createDiv({cls: 'brain-information', attr: {role: 'status', 'aria-live': 'polite'}});
    // A restored view must not hold up the layout-ready event that starts migration.
    if (!this.app.workspace.layoutReady) {
      void this.initializeView().catch(error => this.brain.report(error));
      return;
    }
    await this.initializeView();
  }
  private refreshHistoryButtons(): void {
    for (const action of ['undo', 'redo'] as const) {
      const button = action === 'undo' ? this.undoButton : this.redoButton;
      if (!button) continue;
      const history = this.brain.relations;
      const label = (action === 'undo' ? '撤销' : '重做') + '关系变更';
      if (button.getAttribute('aria-label') !== label) {
        button.setAttribute('aria-label', label);
        if (button.lastElementChild) button.lastElementChild.textContent = label;
      }
      button.disabled = !(action === 'undo' ? history.canUndo : history.canRedo) || this.busy;
    }
  }

  private async initializeView(): Promise<void> {
    await this.brain.ensureReady();
    if (this.closed) return;
    this.focusId = this.brain.data.focus;
    this.history = this.brain.data.history.filter(id => this.brain.graph.get(id));
    this.cursor = Math.min(this.history.length - 1, Math.max(-1, this.brain.data.historyIndex));
    if (!this.focusId || !this.brain.graph.get(this.focusId)) {
      const active = this.app.workspace.getActiveFile();
      const root = this.brain.data.globalRoot;
      this.focusId = root && this.brain.graph.get(root) ? root : active && this.brain.graph.get(active.path) ? active.path : this.brain.graph.all()[0]?.id ?? null;
    }
    if (this.focusId && this.history[this.cursor] !== this.focusId) {this.history = [this.focusId]; this.cursor = 0;}
    this.unsubscribe = this.brain.graph.subscribe(() => this.refresh());
    this.registerDomEvent(this.contentEl, 'keydown', event => this.handleShortcut(event), {capture: true});
    this.render();
  }
  handleShortcut(event: KeyboardEvent): void {
    if ((event.target as HTMLElement).closest('.brain-files')) return;
    if (event.key === 'Escape' && this.mindPanel) {
      event.preventDefault(); event.stopPropagation(); this.closeMindPanel(); return;
    }
    if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable=true], .brain-mind-settings')) return;
    if (this.mode === 'mind' && this.canvas?.element.contains(event.target as Node) &&
      !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && ['F2', 'Delete'].includes(event.key)) {
      const id = this.canvas.hoveredId ?? this.focusId;
      const file = id && id !== VAULT_ROOT ? this.app.vault.getAbstractFileByPath(id) : null;
      if (file && !event.repeat) {
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'F2') this.nameFile(file); else this.removeFile(file);
      }
      return;
    }
    const action = matchShortcut(event, this.brain.data.settings.shortcuts, Platform.isMacOS);
    if (!action) return;
    event.preventDefault(); event.stopPropagation();
    if (!event.repeat || action === 'zoomIn' || action === 'zoomOut') this.runShortcut(action);
  }
  runShortcut(action: ShortcutAction): void {
    if (this.busy || this.creator) return;
    if (this.mode === 'world') {
      if (action === 'back' || action === 'next') {this.world?.travel(action === 'back' ? -1 : 1);return;}
      if (action === 'home' || action === 'fit') {this.world?.go(VAULT_ROOT);return;}
      if (action === 'open') {this.world?.open();return;}
    }
    switch (action) {
      case 'search': this.search(); break;
      case 'create': this.brain.newNote(this); break;
      case 'back': this.travel(-1); break;
      case 'next': this.travel(1); break;
      case 'home': {
        const root = this.brain.data.globalRoot;
        if (root && this.brain.graph.get(root)) this.focus(root);
        else this.brain.chooseGlobalRoot();
        break;
      }
      case 'open': if (this.focusId) void this.brain.openNote(this.focusId, this.leaf).catch(error => this.brain.report(error)); break;
      case 'undo': case 'redo': void this.brain.runHistory(action); break;
      case 'follow':
        this.brain.data.settings.followActive = !this.brain.data.settings.followActive;
        this.brain.scheduleSave(); this.refresh(); break;
      case 'fit': this.fitCanvas(); break;
      case 'zoomIn': this.zoomCanvas(1); break;
      case 'zoomOut': this.zoomCanvas(-1); break;
      case 'parent': this.canvas?.createRelative('top'); break;
      case 'child': this.canvas?.createRelative('bottom'); break;
      case 'jump': this.canvas?.createRelative('left'); break;
      case 'sibling': this.canvas?.createRelative('right'); break;
    }
  }
  /** Zoom and fit are owned by the shared footer, so every mode routes through here. */
  private zoomCanvas(direction: 1 | -1): void {
    if (this.mode === 'world') {this.world?.zoom(direction);return;}
    this.canvas?.zoom(direction);
  }
  private fitCanvas(): void {
    if (this.mode === 'world') {this.world?.go(VAULT_ROOT);return;}
    this.canvas?.fit();
  }
  private updateMindSettings(settings: MindMapSettings): void {
    this.brain.data.settings.mindMap = loadMindMapSettings(settings);
    this.brain.scheduleSave();
    for (const view of this.brain.views()) view.syncMindSettings();
  }
  private syncMindSettings(): void {
    if (this.mode !== 'mind') return;
    const settings = loadMindMapSettings(this.brain.data.settings.mindMap);
    this.canvas?.applySettings(settings); this.mindPanel?.update(settings);
  }
  private closeMindPanel(): void {
    const wasOpen = !!this.mindPanel;
    this.mindPanel?.destroy(); this.mindPanel = undefined;
    this.mindSettingsButton?.setAttribute('aria-expanded', 'false');
    if (wasOpen) this.mindSettingsButton?.focus({preventScroll: true});
  }
  private mountMindSettings(): void {
    if (!this.stage || this.mode !== 'mind') return;
    if (this.mindSettingsButton?.isConnected) return;
    this.closeMindPanel();
    const button = this.stage.ownerDocument.createElement('button');
    button.type = 'button'; button.className = 'brain-button brain-mind-settings-button';
    button.setAttribute('aria-label', '导图设置'); button.setAttribute('aria-expanded', 'false'); button.title = '导图设置';
    setIcon(button, 'sliders-horizontal');
    button.onclick = () => {
      if (this.mindPanel) {this.closeMindPanel(); return;}
      this.closeCreator();
      this.mindPanel = new MindMapPanel(this.stage!, loadMindMapSettings(this.brain.data.settings.mindMap),
        settings => this.updateMindSettings(settings), () => this.closeMindPanel());
      button.setAttribute('aria-expanded', 'true');
    };
    this.stage.append(button); this.mindSettingsButton = button;
  }
  private undoHint(): string {
    const key = this.brain.data.settings.shortcuts.undo;
    return key ? `可在画布按 ${shortcutLabel(key, Platform.isMacOS)} 撤销。` : '可在更多操作中撤销。';
  }
  private isOuter(id: string): boolean {
    if (this.mode === 'mind') return isIsolatedNote(this.brain.graph, id);
    const visible = [...(this.neighborhood?.nodes ?? []), ...(this.neighborhood?.overflow ?? [])].find(node => node.id === id);
    if (visible) return visible.zone === 'outer';
    return false;
  }
  focus(id: string, openOuter = true): void {
    if (this.mode === 'world') {this.world?.go(id);return;}
    if (this.isOuter(id)) {
      if (this.mode === 'mind' && openOuter) this.selectNote(id);
      if (openOuter) void this.brain.openNote(id, this.leaf).catch(error => this.brain.report(error));
      return;
    }
    if (!this.brain.graph.get(id) || id === this.focusId) return;
    this.captureLayout();
    this.selectedNoteId = undefined;
    this.focusId = id;
    this.history = this.history.slice(0, this.cursor + 1); this.history.push(id);
    if (this.history.length > 100) this.history.shift();
    this.cursor = this.history.length - 1;
    this.saveNavigation(); this.refresh();
  }
  private travel(step: number): void {
    let next = this.cursor + step;
    while (next >= 0 && next < this.history.length && (!this.brain.graph.get(this.history[next]!) || this.isOuter(this.history[next]!))) next += step;
    if (next < 0 || next >= this.history.length) return;
    this.captureLayout(); this.selectedNoteId = undefined; this.cursor = next; this.focusId = this.history[next]!;
    this.saveNavigation(); this.refresh();
  }
  private saveNavigation(): void {
    this.brain.data.focus = this.focusId; this.brain.data.history = [...this.history]; this.brain.data.historyIndex = this.cursor;
    this.brain.scheduleSave();
  }
  private captureLayout(): void {
    if (this.canvas && this.displayedFocus) this.saveLayout(this.displayedFocus, this.canvas.getLayout());
  }
  private saveLayout(id: string, state: LayoutState): void {
    delete this.brain.data.layouts[id]; this.brain.data.layouts[id] = state;
    const oldest = Object.keys(this.brain.data.layouts)[0];
    if (Object.keys(this.brain.data.layouts).length > 30 && oldest) delete this.brain.data.layouts[oldest];
    this.brain.scheduleSave();
  }
  refresh(): void {
    if (this.closed || this.frame !== undefined) return;
    this.frame = this.contentEl.win.requestAnimationFrame(() => {this.frame = undefined; this.render();});
  }
  private render(): void {
    if (this.closed || !this.stage || !this.status) return;
    if (this.mode === 'world') {
      this.refreshHistoryButtons();
      this.followButton?.setAttribute('aria-pressed', String(this.brain.data.settings.followActive));
      if (this.world) this.world.update(this.brain.graph.all());
      else if (!this.worldLoading && !this.worldFailed && this.unsubscribe) void this.loadWorld(this.stage);
      return;
    }
    if (this.mode === 'graph') {
      this.refreshHistoryButtons();
      this.positionSearch(this.graphView?.containerEl); this.graphView?.dataEngine.render(); this.rootBar?.update({path: VAULT_ROOT, title: this.brain.graph.get(VAULT_ROOT)?.title}); this.status.setText(graphStatistics(this.brain.graph)); return;}
    if (this.focusId) this.focusId = this.existingAncestor(this.focusId);
    if (this.focusId && this.isOuter(this.focusId)) {
      this.selectedNoteId = this.focusId;
      this.focusId = VAULT_ROOT;
      if (this.cursor >= 0) this.history[this.cursor] = VAULT_ROOT;
      this.saveNavigation();
    }
    const root = this.brain.data.globalRoot;
    const paths = rootPaths(this.brain.graph, root);
    const path = this.focusId ? paths.get(this.focusId) : undefined;
    this.rootBar?.setPath((path ?? (root ? [root] : [])).map(id => ({id, title: this.brain.graph.get(id)?.title ?? id})), this.focusId, id => this.focus(id));
    this.rootBar?.update({path: root, title: root ? this.brain.graph.get(root)?.title : undefined});
    this.refreshHistoryButtons();
    this.backButton!.disabled = this.cursor <= 0;
    this.nextButton!.disabled = this.cursor >= this.history.length - 1;
    this.followButton!.setAttribute('aria-pressed', String(this.brain.data.settings.followActive));
    for (const [action, button] of Object.entries(this.toolbar?.buttons ?? {})) {
      const key = this.brain.data.settings.shortcuts[action as ShortcutAction];
      button.removeAttribute('title');
      button.setAttribute('aria-label', `${button.textContent ?? ''}${key ? `（${shortcutLabel(key, Platform.isMacOS)}）` : ''}`);
    }
    if (!this.focusId) {
      this.canvas?.destroy(); this.canvas = undefined; this.displayedFocus = null;
        this.stage.empty();
      const empty = this.stage.createDiv({cls: 'brain-empty'});
      setIcon(empty.createDiv({cls: 'brain-empty-icon'}), 'brain-circuit');
      empty.createEl('h2', {text: '从一个想法开始'});
      const actions = empty.createDiv({cls: 'brain-empty-actions'});
      actions.createEl('button', {text: '选择笔记', cls: 'mod-cta'}).onclick = () => this.search();
      actions.createEl('button', {text: '新建笔记'}).onclick = () => this.brain.newNote(this);
      this.status.setText(graphStatistics(this.brain.graph)); this.mountMindSettings(); return;
    }
    if (!this.canvas) {
      this.stage.empty();
      try { this.canvas = new NativeGraphCanvas(this.stage, this.app, this.leaf, {
        renderIcon: setIcon,
        onMoveFile: (id, folder) => this.moveTo(id, folder),
        onOpenTab: id => {
          const file = this.app.vault.getFileByPath(id);
          if (file) this.openFile(file, true);
        },
        onFocus: id => this.focus(id), onOpen: id => {void this.brain.openNote(id, this.leaf).catch(error => this.brain.report(error));},
        onDrop: request => {void this.apply(request);}, onConnect: (source, target) => this.connect(source, target),
        onCreate: (source, kind, point) => this.openCreator(source, kind, point),
        onNewNote: () => this.brain.newNote(this),
        onEdgeContext: (edge, event) => this.edgeContext(edge, event),
        onContext: (id, event) => this.context(id, event),
        onLayout: state => {const id = this.canvas?.getFocus(); if (id) this.saveLayout(id, state);},
        onZoom: percent => this.footer?.setZoom(percent),
        onOverflow: nodes => showOverflow(this.app, nodes, id => this.focus(id)),
      }); } catch (error) {
        this.stage.empty();
        const unavailable = this.stage.createDiv({cls: 'brain-empty'});
        unavailable.createEl('h2', {text: '原生图谱暂不可用'});
        unavailable.createEl('p', {text: error instanceof Error ? error.message : String(error)});
        unavailable.createEl('button', {text: '重试'}).onclick = () => this.render();
        this.status.setText('Brain 需要 Obsidian 原生图谱支持。');
        return;
      }
    }
    this.mountMindSettings();
    this.syncMindSettings();
    this.positionSearch(this.canvas?.element);
    const snapshot = this.brain.graph.neighborhood(this.focusId, this.brain.data.settings.maxNodes, this.selectedNoteId, root);
    this.neighborhood = snapshot;
    this.rootBar?.update({path: root, title: root ? this.brain.graph.get(root)?.title : undefined});
    const changed = this.displayedFocus !== this.focusId;
    const state = changed ? this.brain.data.layouts[this.focusId] : this.canvas.getLayout();
    this.displayedFocus = this.focusId;
    this.canvas.render(snapshot, state);
    this.canvas.select(this.selectedNoteId, false);
    this.status.empty();
    const counts = this.status.createSpan({text: graphStatistics(this.brain.graph)});
    counts.onmouseenter = () => this.showInformation('孤立笔记位于库根目录，既没有链接到其他笔记，也没有被其他笔记引用。拖到文件夹或笔记上，可移入对应文件夹。');
    const issues = snapshot.nodes.flatMap(node => node.issues.map(issue => `${node.title}：${issue}`));
    if (issues.length) {
      const issue = this.status.createEl('button', {text: `${issues.length} 条链接提示`, cls: 'brain-issue'});
      issue.onclick = () => this.showInformation(issues.slice(0, 12).join('\n'), 12000);
    }
  }
  private existingAncestor(id: string): string {
    while (!this.brain.graph.get(id) && id !== VAULT_ROOT) id = parentPath(id) || VAULT_ROOT;
    return id;
  }
  private unloadWorld(): void {
    this.worldLoad++; this.worldLoading = false;
    this.world?.destroy(); this.world = undefined;
    this.worldFailed = false;
  }
  private worldError(stage: HTMLElement, error: unknown): void {
    this.unloadWorld(); this.worldFailed = true;
    console.error('TheMind 3D', error);
    stage.empty();
    const msg = stage.createDiv({cls:'brain-empty'});
    msg.createEl('h2',{text:'知识世界暂时无法显示'});
    msg.createEl('p',{text:'请检查图形加速是否可用，或返回思维导图继续浏览。'});
    msg.createEl('button',{text:'重试'}).onclick = () => {this.worldFailed=false; this.render();};
    msg.createEl('button',{text:'返回思维导图'}).onclick = () => this.switchMode('mind');
    this.status?.setText('3D 视图未启动');
  }
  private async loadWorld(stage: HTMLElement): Promise<void> {
    const token = ++this.worldLoad;
    this.worldLoading = true;
    stage.empty(); this.status?.setText('正在布局知识星群…');
    try {
      const {WorldCanvas} = await import('./world');
      if (token !== this.worldLoad || this.closed) return;
      this.world = new WorldCanvas(stage, {
        open: id => this.brain.openNote(id,this.leaf).catch(err => this.brain.report(err)),
        excerpt: async id => {
          const file = this.app.vault.getAbstractFileByPath(id);
          if (!(file instanceof TFile)) return '';
          const raw = await this.app.vault.cachedRead(file);
          return raw.slice(getFrontMatterInfo(raw).contentStart).replace(/^#+\s*[^\n]*\n/, '').replace(/\s+/g,' ').trim().slice(0,128);
        },
        report: message => this.showInformation(message),
        status: (text,back,next) => {
          this.status?.setText(text); this.backButton!.disabled = !back; this.nextButton!.disabled = !next;
        },
        zoom: percent => this.footer?.setZoom(percent),
        fallback: () => this.worldError(stage, 'WebGL context lost'),
        create: () => this.brain.newNote(this),
      });
      this.world.update(this.brain.graph.all());
    } catch(error) {if(token===this.worldLoad) this.worldError(stage,error);}
    finally {if(token===this.worldLoad)this.worldLoading=false;}
  }
  private switchMode(mode: BrainMode): void {
    if(this.mode === 'world' && mode === 'world') {this.world?.go(VAULT_ROOT);return;}
    if(this.mode === 'world') {this.unloadWorld(); this.stage?.empty();}
    this.contentEl.win.clearTimeout(this.graphClickTimer);
    this.closeMindPanel();
    this.mindSettingsButton?.remove(); this.mindSettingsButton = undefined;
    if (!this.stage) return;
    this.closeCreator();
    // Search is normally moved into the native graph; rescue it before releasing that surface.
    this.toolbar?.restoreSearch();
    this.captureLayout();
    if (mode !== 'mind') {this.canvas?.destroy(); this.canvas = undefined; this.displayedFocus = null;}
    this.mode = mode;
    const graph = mode === 'graph';
    if (!graph && this.graphView) {
      this.graphView.unload(); void (this.graphView as unknown as {onClose(): Promise<void>}).onClose();
      this.graphView.containerEl.remove(); this.graphView = undefined;
    }
    try {
      if (graph && !this.graphView) {
        const factory = (this.app as typeof this.app & NativeRegistry).viewRegistry?.viewByType?.graph;
        if (!factory) throw new Error('请先启用 Obsidian 的关系图谱核心插件。');
        const native = factory(this.leaf);
        this.graphView = native;
        assertNativeView(native);
        native.containerEl.addClass('brain-full-graph');
        native.headerEl.hide();
        this.stage.after(native.containerEl);
        const originalSetData = native.renderer.setData;
        const decorated = new WeakSet<object>();
        native.renderer.setData = data => {
          originalSetData.call(native.renderer, directoryGraphData(this.brain.graph, data));
          for (const node of native.renderer.nodes) if (!decorated.has(node)) {
            decorated.add(node); const render = node.render;
            node.render = () => {render.call(node); if (node.text) node.text.text = this.brain.graph.get(node.id)?.title ?? node.id;};
          }
        };
        native.renderer.onNodeRightClick = (event, id) => this.context(id, event);
        native.load();
        native.renderer.onNodeClick = (event, id) => {
          this.contentEl.win.clearTimeout(this.graphClickTimer);
          if (event.detail >= 2) void this.brain.editNote(id, this.leaf).catch(error => this.brain.report(error));
          else this.graphClickTimer = this.contentEl.win.setTimeout(() => {this.focusId = id; void this.brain.openNote(id, this.leaf).catch(error => this.brain.report(error));}, 250);
        };
      }
      this.contentEl.classList.toggle('is-full-graph', graph);
      this.contentEl.classList.toggle('is-world', mode === 'world');
      this.stage.hidden = graph;
      if (mode === 'world') {
        this.rootBar?.setPath([],null,()=>{});
        this.rootBar?.update({path: VAULT_ROOT, title: this.brain.graph.get(VAULT_ROOT)?.title});
      }
      if (this.graphView) {
        this.graphView.containerEl.hidden = !graph;
        if (graph) { this.graphView.renderer.onResize(); this.graphView.dataEngine.render(); }
      }
      if (!graph) this.canvas?.renderer.onResize();
      this.toolbar?.setMode(mode);
      this.render();
    } catch (error) {
      this.graphView?.unload(); this.graphView?.containerEl.remove(); this.graphView = undefined;
      if (mode === 'graph') {
        this.mode = 'mind';
        this.contentEl.classList.remove('is-full-graph','is-world');
        this.stage.hidden = false; this.toolbar?.setMode('mind'); this.render();
      }
      this.showInformation(error instanceof Error ? error.message : String(error));
    }
  }
  showInformation(message: string, duration = 5000): void {
    if (!this.information) return;
    this.contentEl.win.clearTimeout(this.informationTimer);
    this.information.textContent = message;
    this.informationTimer = this.contentEl.win.setTimeout(() => {
      if (this.information) this.information.textContent = '';
    }, duration);
  }
  /**
   * Every canvas owns the search at its top-right. The native graph exposes a controls stack; the
   * knowledge map hides that stack, so the field anchors to the canvas surface itself.
   */
  private positionSearch(host: HTMLElement | null | undefined): void {
    const search = this.toolbar?.buttons.search;
    this.contentEl.querySelectorAll('.brain-search-controls').forEach(element => element.classList.remove('brain-search-controls'));
    if (!search) return;
    if (!host) { search.classList.remove('brain-graph-search'); return; }
    const controls = host.querySelector<HTMLElement>('.graph-controls');
    search.classList.add('brain-graph-search');
    // Re-renders keep the field where it is; only an actual change of surface moves it.
    if (controls) {
      controls.classList.add('brain-search-controls');
      if (search.parentElement !== controls.parentElement || search.nextElementSibling !== controls) controls.before(search);
    } else if (search.parentElement !== host) host.prepend(search);
  }
  private search(items = this.brain.graph.all(), placeholder?: string): void { new NotePicker(this.app, items, id => {
    this.focus(id);
  }, placeholder, this.mode === 'world').open(); }
  selectNote(id: string): void {
    if (this.mode === 'world') {this.world?.go(id);return;}
    if (this.mode === 'mind' && isIsolatedNote(this.brain.graph, id)) {
      this.selectedNoteId = id;
      this.render();
      this.canvas?.fit();
      return;
    }
    this.focus(id, false);
    this.selectedNoteId = id;
    this.render();
    this.canvas?.select(id);
  }
  private openCreator(source: string, kind: RelationKind | 'sibling', point: Point): void {
    this.closeCreator();
    const node = this.brain.graph.get(source);
    if (!node || (kind === 'child' && node.kind === 'note') || (kind === 'jump' && node.kind !== 'note')) return;
    const parents = kind === 'sibling'
      ? this.brain.graph.parents(source).map(id => ({id, title: this.brain.graph.get(id)?.title ?? id}))
      : [];
    if (kind === 'sibling' && !parents.length) { this.showInformation('请先为起点笔记建立父级，再整理同级。', 4000); return; }
    const rect = this.stage!.getBoundingClientRect();
    this.creator = new NodeCreator(this.mode === 'graph' ? this.graphView!.containerEl : this.stage!, {
      anchor: { x: point.x - rect.left, y: point.y - rect.top },
      sourceTitle: this.brain.graph.get(source)?.title ?? source,
      kind,
      notes: this.brain.graph.all().filter(note => note.id !== VAULT_ROOT && (kind !== 'jump' || note.kind === 'note') && (kind !== 'parent' || note.kind === 'folder')).map(note => ({id: note.id, title: note.title})),
      confirm: request => { this.closeCreator(); void this.createFrom(source, kind, request); },
      cancel: () => this.closeCreator(),
    });
  }
  private closeCreator(): void {
    const wasOpen = !!this.creator;
    this.creator?.destroy(); this.creator = undefined;
    if (wasOpen) this.canvas?.element.focus({preventScroll: true});
  }
  private async createFrom(source: string, kind: RelationKind | 'sibling', request: CreatorRequest): Promise<void> {
    try {
      const target = request.existing;
      if (!target && request.name) {
        const details = request.details;
        const props = {...(details?.icon ? {icon: details.icon} : {}), ...(details?.tags.length ? {tags: details.tags} : {})};
        const content = Object.keys(props).length ? `---\n${stringifyYaml(props)}---\n${details?.body ?? ''}` : details?.body ?? '';
        const node = this.brain.graph.get(source)!;
        const folder = kind === 'child' ? node.path ?? '' : parentPath(node.path ?? '');
        new DirectoryDialog(this.app, kind === 'parent' ? '新建父文件夹' : '新建笔记', () =>
          `目标：${joinPath(folder, request.name!)}${kind === 'parent' ? '/' : '.md'}`,
          async () => {await this.brain.relations.createRelative(source, kind, request.name!, content); this.focus(this.existingAncestor(source));}).open();
        return;
      }
      if (!target) return;
      if (await this.apply({ focus: source, target, kind })) this.focus(source);
    } catch (error) { this.brain.report(error); }
  }
  private connect(source: string, target: string): void {
    if (source === target) return;
    new RelationModal(this.app, this.brain.graph.get(source)?.title ?? source, this.brain.graph.get(target)?.title ?? target,
      [...(this.brain.graph.get(target)?.kind === 'folder' ? ['parent' as const] : []), ...(this.brain.graph.get(source)?.kind !== 'note' ? ['child' as const] : []), ...(this.brain.graph.get(source)?.kind === 'note' && this.brain.graph.get(target)?.kind === 'note' ? ['jump' as const] : [])], kind => {void this.apply({focus: source, target, kind});}).open();
  }
  private async apply(request: RelationRequest, confirmed = false): Promise<boolean> {
    if (this.busy) return false;
    if (request.kind !== 'jump' && !confirmed) {
      const filing = isIsolatedNote(this.brain.graph, request.target) && (request.kind === 'child' || request.kind === 'sibling');
      new DirectoryDialog(this.app, filing ? '移动孤立笔记' : '调整目录层级', () => this.brain.relations.describe(request), async () => {
        if (!await this.apply(request, true)) throw new Error('目录调整未完成，请检查上方提示。');
      }).open();
      return false;
    }
    this.busy = true; this.refresh();
    try {
      const changed = await this.brain.relations.apply(request);
      if (changed) {
        this.showInformation(`关系已更新，${this.undoHint()}`, 3500);
      } else this.showInformation('这条关系已经存在。', 2000);
      return true;
    } catch (error) {
      if (confirmed) throw error;
      this.brain.report(error);
      return false;
    } finally {this.busy = false; this.refresh();}
  }
  private moveTo(id: string, folder?: string): void {
    if (!folder) {
      const items = this.brain.graph.all().filter(node => node.kind !== 'note' && node.id !== id && !node.id.startsWith(id + '/'));
      new NotePicker(this.app, items, target => this.moveTo(id, target), '移动到文件夹…').open(); return;
    }
    const file = this.app.vault.getAbstractFileByPath(id);
    if (!file) return;
    new DirectoryDialog(this.app, '移动到文件夹', () => `目标：${joinPath(folder, file.name)}`, async () => {
      if (this.app.vault.getAbstractFileByPath(id) !== file) throw new Error('文件已变化，请重新选择。');
      await this.brain.relations.move(id, folder); this.refresh();
    }).open();
  }
  private newFolder(id = this.focusId ?? VAULT_ROOT): void {
    const node = this.brain.graph.get(id);
    const parent = node?.kind === 'note' ? parentPath(node.path!) || VAULT_ROOT : id;
    new DirectoryDialog(this.app, '新建文件夹', name => `目标：${joinPath(this.brain.graph.get(parent)?.path ?? '', name)}/`, async name => {
      await this.brain.relations.createFolder(parent, name); this.refresh();
    }, true).open();
  }
  private openFile(file: TAbstractFile, tab = false): void {
    if (file instanceof TFile && (tab || file.extension !== 'md')) {
      void this.app.workspace.getLeaf('tab').openFile(file).catch(error => this.brain.report(error));
      return;
    }
    if (this.mode !== 'mind') this.switchMode('mind');
    this.focus(file.path, false);
    if (file instanceof TFile) {
      if (this.isOuter(file.path)) this.selectNote(file.path);
      void this.brain.openNote(file.path, this.leaf).catch(error => this.brain.report(error));
    }
  }
  private quickNote(folder: string): void {
    const path = (name: string) => joinPath(folder, name.trim().replace(/\.md$/i, '') + '.md');
    new DirectoryDialog(this.app, '新建笔记', name => `目标：${path(name)}`, async name => {
      await this.brain.relations.createRelative(folder, 'child', name.trim(), '');
      const file = this.app.vault.getFileByPath(path(name));
      if (file) {this.files?.close(); this.openFile(file);}
    }, true).open();
  }
  private nameFile(file: TAbstractFile, copy = false): void {
    const original = file.path;
    if (original === VAULT_ROOT) return;
    const name = file instanceof TFile ? file.basename : file.name;
    const label = copy ? '创建副本' : '重命名';
    new DirectoryDialog(this.app, label, value => value.trim() ? `目标：${siblingPath(file, value)}` : original, async value => {
      if (this.app.vault.getAbstractFileByPath(original) !== file) throw new Error('文件已变化，请重新选择。');
      if (copy && file instanceof TFile) await this.brain.relations.duplicate(file, value);
      else await this.brain.relations.rename(file, value);
      this.refresh();
    }, true, copy ? name + ' 副本' : name, label).open();
  }
  private removeFile(file: TAbstractFile): void {
    const path = file.path;
    if (!path || path === VAULT_ROOT) return;
    const what = file instanceof TFile ? path : `文件夹「${path}」及其中的全部内容`;
    new DirectoryDialog(this.app, '确认删除', () => `将按 Obsidian 的删除设置处理 ${what}。此操作无法通过导图撤销。`, async () => {
      if (this.app.vault.getAbstractFileByPath(path) !== file) throw new Error('文件已变化，请重新选择。');
      if (file instanceof TFile && file.extension === 'md') await this.deleteNote(path);
      else await this.app.fileManager.trashFile(file);
      this.refresh();
    }, false, '', '确认删除').open();
  }
  private context(id: string, event: MouseEvent): void {
    const file = id === VAULT_ROOT ? this.app.vault.getRoot() : this.app.vault.getAbstractFileByPath(id);
    if (!file) return;
    const node = this.brain.graph.get(id);
    const menu = new Menu();
    if (!(file instanceof TFile)) {
      menu.addItem(item => item.setTitle('进入文件夹').setIcon('folder-open').onClick(() => {
        if (this.mode === 'graph') this.switchMode('mind');
        this.focus(id);
      }));
      menu.addItem(item => item.setTitle('新建文件夹').setIcon('folder-plus').onClick(() => this.newFolder(id)));
    }
    if (!(file instanceof TFile)) menu.addItem(item => item.setTitle('新建子笔记').setIcon('file-plus').onClick(() => {
      this.files?.close();
      if (this.mode !== 'mind') {this.quickNote(id); return;}
      const rect = this.stage?.getBoundingClientRect(); this.openCreator(id, 'child', {x: rect?.left ?? 0, y: rect?.top ?? 0});
    }));
    if (file instanceof TFile) {
      menu.addItem(item => item.setTitle('在新标签页打开').setIcon('file-plus-2').onClick(() => this.openFile(file, true)));
      menu.addItem(item => item.setTitle('在右侧分栏打开').setIcon('columns-2').onClick(() => {
        void this.app.workspace.createLeafBySplit(this.leaf, 'vertical').openFile(file).catch(error => this.brain.report(error));
      }));
    }
    if (node?.notePath) {
      menu.addItem(item => item.setTitle('打开笔记').setIcon('file-text').onClick(() => {
        void this.brain.openNote(id, this.leaf).catch(error => this.brain.report(error));
      }));
      menu.addItem(item => item.setTitle('编辑笔记').setIcon('pencil').onClick(() => {void this.brain.editNote(id, this.leaf).catch(error => this.brain.report(error));}));
      menu.addItem(item => item.setTitle('添加跳转关联…').setIcon('link').onClick(() => {
        new NotePicker(this.app, this.brain.graph.all().filter(other => other.id !== id && !!other.notePath), target => {void this.apply({focus: id, target, kind: 'jump'});}).open();
      }));
    }
    menu.addSeparator();
    menu.addItem(item => item.setTitle('在目录中定位').setIcon('folder-tree').onClick(() => this.files?.open(id)));
    if (id !== VAULT_ROOT) {
      menu.addItem(item => item.setTitle('重命名…').setIcon('pencil-line').onClick(() => this.nameFile(file)));
      if (file instanceof TFile) menu.addItem(item => item.setTitle('创建副本…').setIcon('copy-plus').onClick(() => this.nameFile(file, true)));
      menu.addItem(item => item.setTitle('移动到文件夹…').setIcon('folder-input').onClick(() => this.moveTo(id)));
      if (parentPath(id)) menu.addItem(item => item.setTitle('移到知识库根目录').onClick(() => this.moveTo(id, VAULT_ROOT)));
      const copy = (value: string) => {void this.contentEl.win.navigator.clipboard.writeText(value).then(() => this.showInformation('已复制')).catch(error => this.brain.report(error));};
      menu.addItem(item => item.setTitle('复制相对路径').setIcon('copy').onClick(() => copy(id)));
      if (file instanceof TFile) menu.addItem(item => item.setTitle('复制内部链接').setIcon('link-2').onClick(() =>
        copy(this.app.fileManager.generateMarkdownLink(file, this.focusId ?? ''))));
    }
    menu.addItem(item => item.setTitle('更多 Obsidian 操作…').setIcon('ellipsis').onClick(() => {
      const extra = new Menu();
      this.app.workspace.trigger('file-menu', extra, file, 'themind', this.leaf);
      extra.showAtMouseEvent(event);
    }));
    if (id !== VAULT_ROOT) {
      menu.addSeparator();
      menu.addItem(item => item.setTitle(file instanceof TFile ? '删除文件…' : '删除文件夹…')
        .setIcon('trash-2').onClick(() => this.removeFile(file)));
    }
    menu.showAtMouseEvent(event);
  }
  private edgeContext(edge: GraphEdge, event: MouseEvent): void {
    const menu = new Menu();
    if (edge.kind === 'jump') {
      for (const [source, target] of [[edge.source, edge.target], [edge.target, edge.source]]) {
        const note = this.brain.graph.get(source!);
        if (!note?.links.includes(target!)) continue;
        menu.addItem(item => item.setTitle(`编辑来源：${note.title}`).setIcon('file-text')
          .onClick(() => {void this.brain.openNote(source!, this.leaf).catch(error => this.brain.report(error));}));
      }
    } else {
      menu.addItem(item => item.setTitle('移到知识库根目录').setIcon('folder-input')
        .onClick(() => this.moveTo(edge.target, VAULT_ROOT)));
    }
    menu.showAtMouseEvent(event);
  }
  private async deleteNote(id: string): Promise<void> {
    if (this.busy) return;
    this.busy = true; this.closeCreator(); this.refresh();
    try {
      await this.brain.deleteNote(id);
      if (this.selectedNoteId === id) this.selectedNoteId = undefined;
      if (this.focusId === id) {
        this.focusId = null;
        const next = this.brain.data.globalRoot ?? this.brain.graph.all()[0]?.id;
        if (next) this.focus(next);
      }
      this.history = this.history.filter(path => !!this.brain.graph.get(path));
      this.cursor = this.focusId ? this.history.lastIndexOf(this.focusId) : -1;
      this.saveNavigation();
      this.showInformation('笔记已移至回收站。');
    } catch (error) { this.brain.report(error); }
    finally { this.busy = false; this.refresh(); }
  }
  handleRename(from: string, to: string): void {
    this.world?.rename(from,to);
    const map = (path: string) => path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
    if (this.focusId) this.focusId = map(this.focusId);
    if (this.displayedFocus) this.displayedFocus = map(this.displayedFocus);
    if (this.selectedNoteId) this.selectedNoteId = map(this.selectedNoteId);
    this.history = this.history.map(map);
  }
  dispose(): void {
    this.files?.close(); this.files = undefined;
    this.unloadWorld();
    // A restored activation-only view never loaded navigation; do not overwrite saved layouts.
    this.closeMindPanel();
    this.mindSettingsButton?.remove(); this.mindSettingsButton = undefined;
    this.contentEl.win.clearTimeout(this.graphClickTimer);
    this.rootBar?.destroy();
    this.contentEl.win.clearTimeout(this.informationTimer);
    this.closed = true; this.captureLayout(); this.saveNavigation(); this.closeCreator();
    this.footer?.destroy(); this.footer = undefined;
    if (this.frame !== undefined) this.contentEl.win.cancelAnimationFrame(this.frame);
    this.frame = undefined; this.unsubscribe?.(); this.unsubscribe = undefined;
    this.canvas?.destroy(); this.canvas = undefined;
    if (this.graphView) { this.graphView.unload(); void (this.graphView as unknown as {onClose(): Promise<void>}).onClose(); this.graphView.containerEl.remove(); this.graphView = undefined; }
  }
  async onClose(): Promise<void> { this.dispose(); this.contentEl.empty(); }
}
