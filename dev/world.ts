import {WorldCanvas} from '../src/ui/world';
import {directoryRecords} from '../src/graph/directory';
import type {NoteRecord} from '../src/model/types';

const params = new URLSearchParams(location.search);
const root = document.getElementById('app')!;
root.className = 'brain-view is-world';
document.documentElement.classList.toggle('light', params.get('theme') === 'light');
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent = root) => {
  const el = document.createElement(tag);
  el.className = cls;
  parent.append(el);
  return el;
};
const toolbar = make('div', 'brain-toolbar');
const title = make('strong', '', toolbar);
title.textContent = '知识世界';
const search = make('input', '', toolbar);
search.placeholder = '搜索笔记或文件夹';
search.setAttribute('list', 'world-options');
const list = make('datalist', '');
list.id = 'world-options';
const switchTheme = make('button', 'brain-button', toolbar);
switchTheme.textContent = '明暗';
switchTheme.onclick = () => document.documentElement.classList.toggle('light');
const workspace = make('div', 'demo-workspace'),
  stage = make('div', 'brain-stage', workspace);
const reader = make('aside', 'demo-editor', workspace);
reader.hidden = true;
const status = make('div', 'brain-status');
const names = [
  '学习方法/记忆/主动回忆',
  '知识管理/卡片笔记',
  '学习方法/练习/刻意练习',
  '设计/调研/用户访谈',
  '阅读/读书方法',
  '写作/随笔',
  '灵感',
];
const folders = [
  '学习方法/记忆',
  '学习方法/练习',
  '知识管理/工具',
  '设计/调研',
  '设计/界面',
  '阅读/科学',
  '写作/草稿',
  '阅读/读书笔记',
  '知识管理/笔记法',
];
const count = Math.min(10000, Math.max(0, Number(params.get('n') ?? 340)));
const notes: NoteRecord[] = Array.from({length: count}, (_, i) => {
  const path = names[i] ?? folders[i % folders.length] + '/笔记 ' + i;
  return {id: path + '.md', title: path.split('/').pop()!, parents: [], issues: [], links: []};
});
notes.forEach((n, i) => {
  for (const j of i === 0 ? [1] : i === 2 ? [0] : i === 6 ? [] : [i + 9, i + 18, i % 13 === 0 ? i + 1 : i + 36])
    if (notes[j]) n.links.push(notes[j]!.id);
});
const records = directoryRecords('示例库', ['空目录'], notes);
for (const n of records) {
  const item = make('option', '', list);
  item.value = n.id;
  item.label = n.title;
}
let world: WorldCanvas;
function mount() {
  world = new WorldCanvas(stage, {
    excerpt: async (id) => '本地预览 · ' + id,
    open: async (id) => {
      reader.hidden = false;
      reader.replaceChildren();
      const close = make('button', '', reader);
      close.textContent = '收起';
      close.onclick = () => (reader.hidden = true);
      make('h2', '', reader).textContent = notes.find((n) => n.id === id)?.title ?? id;
      make('p', '', reader).textContent = id;
    },
    zoom: (percent) => (stage.dataset.zoom = String(Math.round(percent))),
    status: (text) => (status.textContent = text),
    fallback: () => (status.textContent = 'WebGL unavailable'),
    create: () => (status.textContent = '新建笔记'),
    report: (text) => (status.textContent = text),
  });
  world.update(records);
}
mount();
search.onkeydown = (e) => {
  if (e.key === 'Enter') world.go(search.value);
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'F2') {
    world.destroy();
    mount();
  }
});
window.addEventListener('pagehide', () => world.destroy());
