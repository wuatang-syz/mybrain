import {Modal, Notice, type App} from 'obsidian';
import {applyLegacyChanges, previewLegacyRelations} from '../obsidian/migration';

export class LegacyRelationsModal extends Modal {
  private active = true;
  constructor(app: App, private dismissed: () => void) {super(app);}
  onOpen() {
    this.setTitle('预览旧关系迁移');
    const root = this.contentEl;
    root.createEl('p', {text: '迁移会移除旧的 brain-parents 属性，并将 brain-jumps 中尚未存在的链接追加到正文。其他 YAML 属性可能会重新排版。'});
    const status = root.createDiv({attr: {role: 'status'}, text: '正在本地检查 Markdown 笔记，尚未写入。关闭窗口可取消。'});
    void this.review(status).catch(error => {if (this.active) status.textContent = (error as Error).message;});
  }
  private async review(status: HTMLElement) {
    const active = () => this.active;
    const {changes, errors} = await previewLegacyRelations(this.app, active);
    if (!active()) return;
    const root = this.contentEl;
    status.textContent = changes.length ? '待迁移 ' + changes.length + ' 篇。请先备份知识库，迁移不在关系撤销历史中。' : '没有可以迁移的笔记。';
    if (errors.length) {
      const problem = root.createEl('details');
      problem.createEl('summary', {text: errors.length + ' 篇检查失败，将跳过'});
      problem.createEl('pre', {text: errors.join('\n')});
    }
    if (!changes.length) return;
    const selected = new Set(changes);
    const apply = root.createEl('button', {cls: 'mod-cta'});
    const showCount = () => {
      apply.textContent = '确认迁移 ' + selected.size + ' 篇笔记';
      apply.disabled = !selected.size;
    };
    showCount();
    const list = root.createDiv({cls: 'brain-legacy-list'});
    for (const change of changes) {
      const row = list.createDiv();
      const include = row.createEl('input', {type: 'checkbox', attr: {'aria-label': '迁移 ' + change.path}});
      include.checked = true;
      include.onchange = () => {if (include.checked) selected.add(change); else selected.delete(change); showCount();};
      const preview = row.createEl('details');
      preview.createEl('summary', {text: change.path});
      preview.ontoggle = () => {
        if (!preview.open || preview.childElementCount > 1) return;
        preview.createEl('strong', {text: '原文件'});
        preview.createEl('pre', {text: change.original});
        preview.createEl('strong', {text: '迁移后'});
        preview.createEl('pre', {text: change.next});
      };
    }
    apply.onclick = async () => {
      if (apply.disabled || !active()) return;
      apply.disabled = true;
      list.querySelectorAll('input').forEach(el => el.disabled = true);
      const batch = [...selected];
      const result = await applyLegacyChanges(this.app, batch, active);
      const done = '本次迁移 ' + result.migrated + ' / ' + batch.length + ' 篇。';
      if (!active()) {new Notice(done); return;}
      status.textContent = done;
      apply.remove(); list.remove();
      if (result.errors.length) root.createEl('pre', {text: result.errors.join('\n')});
    };
  }
  onClose() {this.active = false; this.contentEl.empty(); this.dismissed();}
}
