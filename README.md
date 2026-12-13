# TheMind

Explore folders and linked notes in a mind map or relationship graph. Desktop only. Requires Obsidian 1.8.7 or later.

## 快速开始

从左侧图标打开 TheMind。选择思维导图查看当前笔记的上下级，切换到关系图谱查看文件夹与笔记之间的链接。点击笔记可在右侧阅读，使用搜索可直接定位。

移动节点可能移动真实文件，添加跳转会修改笔记正文。首次使用请先备份仓库。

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

Set `THEMIND_PLUGIN_DIR` to an existing installation directory before using `npm run sync`.

## License

See [LICENSE](LICENSE). Graph layout uses [d3-force](https://github.com/d3/d3-force).
