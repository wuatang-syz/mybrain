import { copyFile, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const target = process.env.THEMIND_PLUGIN_DIR || (await readFile(resolve(projectRoot, '.cache/sync-target.txt'), 'utf8').catch(() => '')).trim();
if (!target) throw new Error('Set THEMIND_PLUGIN_DIR to an existing TheMind plugin directory.');
const files = ['main.js', 'manifest.json', 'styles.css'];

const localManifest = JSON.parse(await readFile(resolve(projectRoot, 'manifest.json'), 'utf8'));
const previous = JSON.parse(await readFile(`${target}/manifest.json`, 'utf8'));
if (previous.id !== localManifest.id) throw new Error('已安装插件的 ID 不匹配，未同步。');
for (const file of files) await copyFile(resolve(projectRoot, file), `${target}/${file}`);
const installedManifest = JSON.parse(await readFile(`${target}/manifest.json`, 'utf8'));
if (localManifest.id !== installedManifest.id || localManifest.version !== installedManifest.version) {
  throw new Error(`插件同步校验失败：本地 ${localManifest.id}@${localManifest.version}，目标 ${installedManifest.id}@${installedManifest.version}`);
}
const sizes = await Promise.all(files.map(async file => `${file}=${(await stat(`${target}/${file}`)).size}`));
console.log(`已同步到 ${target}`);
console.log(sizes.join(', '));
