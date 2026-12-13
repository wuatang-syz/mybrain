import {getFrontMatterInfo, parseYaml, stringifyYaml, type App, type TFile} from 'obsidian';

/** Failed migrations retain their properties, but those properties never become live relations. */
export const isLegacyProperty = (key: string): boolean => /^(brain-parents|brain-jumps)(?:$|\.|\[)/.test(key);

export function migrateLegacyContent(content: string, bodyLinks: Iterable<string> = []): string {
  const info = getFrontMatterInfo(content);
  if (!info.exists) {
    if (/^\uFEFF?---[ \t]*(?:\r?\n|$)/.test(content)) throw new Error('YAML 属性未正确结束');
    return content;
  }
  const value: unknown = parseYaml(info.frontmatter);
  if (value == null) return content;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('YAML 属性必须是对象');
  const properties = {...value as Record<string, unknown>};
  if (!('brain-parents' in properties) && !('brain-jumps' in properties)) return content;
  const jumps = properties['brain-jumps'];
  if (jumps !== undefined && (!Array.isArray(jumps) || jumps.some(entry =>
    typeof entry !== 'string' || !/^\[\[[^\][\r\n]+\]\]$/.test(entry.trim()) || !entry.trim().slice(2, -2).split('|')[0]?.split('#')[0]?.trim()))) {
    throw new Error('brain-jumps 包含无效链接，原内容已保留');
  }
  const existing = new Set([...bodyLinks].map(link => link.trim()));
  const additions: string[] = [];
  for (const entry of (jumps ?? []) as string[]) {
    const link = entry.trim(), key = link.slice(2, -2);
    if (!existing.has(key)) {additions.push(link); existing.add(key);}
  }
  delete properties['brain-jumps']; delete properties['brain-parents'];
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const body = content.slice(info.contentStart);
  const header = Object.keys(properties).length ? `---${eol}${stringifyYaml(properties).replace(/\r?\n/g, eol)}---${eol}` : '';
  const suffix = additions.length ? `${body.endsWith(eol + eol) || !body ? '' : body.endsWith(eol) ? eol : eol + eol}${additions.join(eol)}${eol}` : '';
  return `${content.startsWith('\uFEFF') ? '\uFEFF' : ''}${header}${body}${suffix}`;
}

export interface LegacyChange {
  file: TFile;
  path: string;
  original: string;
  next: string;
}

/** Explicitly requested scan. Building a preview must never write to the vault. */
export async function previewLegacyRelations(app: App, active = () => true) {
  const changes: LegacyChange[] = [], errors: string[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    if (!active()) break;
    const path = file.path;
    try {
      const original = await app.vault.read(file);
      if (!/brain-(?:parents|jumps)\s*:/.test(original)) continue;
      const cache = app.metadataCache.getFileCache(file);
      if (!cache) throw new Error('笔记元数据尚未就绪，请稍后重试迁移');
      const references = [...(cache.links ?? []), ...(cache.embeds ?? [])].filter(link =>
        link.position && original.slice(link.position.start.offset, link.position.end.offset) === link.original);
      const next = migrateLegacyContent(original, references.map(link => link.link));
      if (next !== original) changes.push({file, path, original, next});
    } catch (error) {errors.push(path + '：' + (error as Error).message);}
  }
  return {changes, errors};
}

/** Only a reviewed snapshot may be applied. Never overwrite a file edited or replaced in between. */
export async function applyLegacyChanges(app: App, changes: LegacyChange[], active = () => true) {
  let migrated = 0;
  const errors: string[] = [];
  for (const {file, path, original, next} of changes) {
    if (!active()) break;
    try {
      if (path !== file.path || (app.vault.getAbstractFileByPath && app.vault.getAbstractFileByPath(path) !== file)) {
        throw new Error('笔记已移动或替换，请重新预览');
      }
      await app.vault.process(file, current => {
        if (!active() || path !== file.path || current !== original) throw new Error('预览已过期，请重新检查');
        return next;
      });
      migrated++;
    } catch (error) {errors.push(path + '：' + (error as Error).message);}
  }
  return {migrated, errors};
}

/** Kept as a programmatic helper for migration tests. UI uses a separate confirmation step. */
export async function migrateLegacyRelations(app: App, active = () => true) {
  const preview = await previewLegacyRelations(app, active);
  const result = await applyLegacyChanges(app, preview.changes, active);
  return {migrated: result.migrated, errors: [...preview.errors, ...result.errors]};
}
