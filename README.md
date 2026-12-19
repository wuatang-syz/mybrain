# TheMind

Explore folders and linked notes in a mind map, relationship graph or 3D knowledge world. Desktop only. Requires Obsidian 1.8.7 or later.

## 快速开始

从左侧图标打开 TheMind。选择思维导图查看当前笔记的上下级，切换到关系图谱查看文件夹与笔记之间的链接。点击笔记可在右侧阅读，使用搜索可直接定位。

移动节点可能移动真实文件，添加跳转会修改笔记正文。首次使用请先备份仓库。

## 知识世界

点击顶部的 **知识世界**，所有笔记和文件夹共同构成一颗三维星球，中心稍密，外围渐疏。顶层目录按颜色分区，子目录在各区内相邻排列，根目录直属笔记单独成组。笔记的直接关联越多，星点越大。文件夹颜色较浅。目录归属只参与布局，所有可见连线均为真实引用。全景优先显示引用最多的 24 对跨领域关系，每对选一条引用。放大后逐步显示目录名称和更多引用。底部始终统计全部引用。

- 进入全景时镜头会缓慢环绕，鼠标在图中移动或操作即停。点击左上角「旋转」可继续。系统开启减弱动态效果时默认静止。
- 拖动旋转，右键拖动平移，滚轮缩放。全景默认隐藏名称，悬停查看，点击文件夹球飞入该目录。
- 悬停查看路径、关联数量和正文摘录。单击聚焦并高亮引用，双击在右侧阅读。画面边缘的标签能带你前往视野外的关联笔记。
- 搜索标题或路径可以定位笔记和文件夹。用左上角的前进、后退恢复视角，点击全景返回整个知识库。重新进入从全景开始。
- 知识世界只读取本地索引和预览内容。若 WebGL 不可用，可重试或切回思维导图。大库使用批量星点绘制。

### Desktop controls

Select **知识世界** for the full vault. Drag to orbit, right-drag to pan, and scroll to zoom. Hover for a local preview, click to focus and double-click to read. Use search, back, forward or **全景** to navigate. The 3D view requires WebGL 2 and works offline.

## Install

Copy the bundled `main.js`, `manifest.json` and `styles.css` into `<Vault>/.obsidian/plugins/themind/` in a test vault, then enable TheMind under Community plugins. Back up your settings before upgrading.

Use the ribbon icon or **打开知识图谱** command. Relationships follow real folders and internal links; edits can modify folders and note content. Back up your vault before trying structural editing. Switch views from the toolbar to use mind maps or the relationship graph.

## Upgrade from the development build

Disable `obsidian-brain` first. Back up its `data.json`, install `themind`, and copy the backed-up `data.json` into the new plugin folder before enabling it. Do not enable both plugins together. Graph layouts and settings are retained, but command hotkeys need reassignment because the plugin ID changed. Local `npm run sync` now targets the installed `themind` plugin and checks the ID before copying.

启动时不会自动迁移旧笔记。旧的 `brain-parents` 和 `brain-jumps` 不参与当前图谱。备份后，在命令面板选择 **预览旧关系迁移**。检查每个待改文件，取消勾选不想改的文件，再确认。迁移会移除旧字段，将尚未存在的有效跳转链接追加到正文，并可能重新排版 YAML。迁移不在关系撤销历史中，已变动的文件会跳过。

## Privacy

The plugin works locally without accounts, network requests or telemetry. See [Privacy](docs/privacy.md).

## Development

Run `npm ci`, `npm test`, `npm run lint` and `npm run package`. Check the release with `npm run release:check`.

Run `npm run preview` and open `/world?n=1000` on the printed localhost address to exercise the production renderer with synthetic notes. Change the count up to 10000, use Enter to navigate to an exact path and F2 to remount. See [desktop test cases](docs/knowledge-world.md).

Set `THEMIND_PLUGIN_DIR` to an existing installation directory before using `npm run sync`.

## License

See [LICENSE](LICENSE). The graph views use [d3-force](https://github.com/d3/d3-force), [3D Force Graph](https://github.com/vasturiano/3d-force-graph), [Three.js](https://github.com/mrdoob/three.js) and [d3-force-3d](https://github.com/vasturiano/d3-force-3d).
