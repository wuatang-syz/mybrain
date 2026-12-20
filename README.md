# TheMind

Explore folders and linked notes in a mind map, relationship graph or 3D knowledge world. Desktop only. Requires Obsidian 1.8.7 or later.

Open TheMind from the ribbon. Click a folder to explore its contents, or click a note to read it beside the map. The folder tree button lets you search for notes and attachments by path. Right-click a node to rename, duplicate or move a file. The interface is primarily in Chinese.

**Back up your vault before editing.** Dragging normally reorders the map. Shift-dragging to a folder moves the real file after confirmation. Green cards represent root-level notes with no incoming or outgoing links to other notes. Drag a card onto a folder to file it. Deletions follow your Obsidian settings and cannot be undone through the map.

The mind map and relationship graph use Obsidian’s built-in Graph view. Enable the Graph view core plugin to use them. The integration uses internal renderer interfaces that may change with Obsidian updates.

## 快速开始

从左侧图标打开 TheMind。选择思维导图查看当前笔记的上下级，切换到关系图谱查看文件夹与笔记之间的链接。点击笔记可在右侧阅读，使用搜索可直接定位。

思维导图外围的绿色节点是根目录下没有入链和出链的孤立笔记。把它拖到文件夹上可移入该目录，拖到笔记上可与它放在同一目录。确认路径后才移动文件。通过「更多操作 → 查看孤立笔记」可以查找全部待整理笔记。

点击左上角目录图标可浏览文件夹和附件。右键节点可重命名、创建副本或移动文件。按住 Shift 拖到文件夹可移动真实文件，普通拖动只调整顺序。详见[目录操作说明](docs/directory-hierarchy.md)。

移动节点可能移动真实文件，添加跳转会修改笔记正文。首次使用请先备份仓库。

## 知识世界

点击顶部的 **知识世界**，右上角可切换 **原生** 和 **增强**。切换会重新布局并重置镜头，笔记内容保持不变。

- **原生** 为默认视图。它沿用 3D Force Graph 的 [large-graph 示例](https://vasturiano.github.io/3d-force-graph/example/large-graph/) 的渲染、力学参数和初始镜头。自动配色按顶层目录分组，保留双向引用。悬停显示目录和标题，拖动节点可临时调整位置。可以滚轮缩放，默认镜头可能只显示部分节点。
- **增强** 按关联数量调整节点大小，使用批量绘制。全景缓慢旋转，移动指针即可暂停。悬停查看摘录，聚焦后显示关联标签和方向。放大后可点击目录圆环。每对相连笔记共用一条线。
- 两种视图均支持拖动旋转、右键平移、滚轮缩放、单击聚焦和双击阅读。搜索可以定位笔记或文件夹。再次点击顶部的 **知识世界** 回到初始镜头。
- 知识世界只读取本地索引与预览内容。若 WebGL 不可用，可重试或切回思维导图。

### Desktop controls

Select **知识世界** for the native 3D Force Graph renderer. Switch to **增强** for automatic rotation and relationship overlays. Drag to orbit, right-drag to pan, and scroll to zoom. Hover for a local preview, click to focus and double-click to read. Use search, back, forward or **全景** to navigate. The 3D view requires WebGL 2 and works offline.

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
