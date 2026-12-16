# Folio

适用于 macOS 的轻量级 Markdown 阅读器和编辑器。在同一篇文稿中切换阅读、所见即所得编辑和源码分栏，排好版后一次导出 Word 和 PDF。

**0.2.0 · macOS 13+ · Apple Silicon 与 Intel 通用版 · 非商业许可**

[下载 macOS 测试版](https://github.com/Chershi-319/Folio/releases/tag/v0.2.0) · [使用指南](docs/guide.md) · [构建与发行](docs/releasing.md) · [示例文稿](examples/海上观星.md) · [许可原文](LICENSE)

![Folio 编辑界面，示例文稿《海上观星》包含标题、配图和观测表格](docs/editor.png)

## 安装和试用

1. 下载并打开 [DMG 安装包](https://github.com/Chershi-319/Folio/releases/download/v0.2.0/Folio-0.2.0-macOS-universal.dmg)，把 Folio 拖入「应用程序」。也可下载[应用 ZIP](https://github.com/Chershi-319/Folio/releases/download/v0.2.0/Folio-0.2.0-macOS-universal.zip)，在访达中解压后安装。
2. 启动后可直接在内置示例《海上观星》里试写。按 **⌘S** 把文稿和配图存到一个空文件夹。按 **⌘O** 打开自己的 Markdown 文件。
3. 按 **⌘E** 查看分页，勾选 Word、PDF 或两项一起导出。随时可从「帮助 → Folio 使用指南」查看离线说明。

**测试包说明**　0.2.0 的本地测试包使用临时签名，尚未经过 Apple 公证。从互联网下载后，macOS 可能阻止打开。请核对文件来源和 SHA-256 摘要，或从可信源码自行构建。面向公众的签名和公证流程见[发行指南](docs/releasing.md)。

## 三种视图，一份 Markdown

| 快捷键 | 视图 | 用法 |
| --- | --- | --- |
| ⌘1 | 阅读 | 打开大纲跳转到章节，调整屏幕缩放，查找正文 |
| ⌘2 | 编辑 | 直接修改排好版的正文，插入图片、表格和数学公式 |
| ⌘3 | 分栏 | 左侧编辑 Markdown 源码，右侧同步预览，点击预览定位源码 |

- **本地文件**　文稿以 UTF-8 Markdown 保存。阅读、写作和导出都可离线完成。使用成品应用无需安装 Node.js、Python、Pandoc、LibreOffice 或 Microsoft Word。
- **导出排版**　选择 A4 或 Letter、页边距、11–14 pt 正文字号及页码。PDF 直接使用预览对应的文件。DOCX 采用同一套分页结果，正文、表格和常用公式可以继续编辑。
- **图片管理**　插入本地图片时，Folio 将副本存入文稿旁的 `assets` 文件夹。分享文稿时请保留配图和相对路径。应用不会自动下载网络图片。

## 当前限制

- 单篇 Markdown 最大 8 MB，单张本地图片最大 24 MB。只能读取文稿目录和子目录内的图片。无法嵌入的图片会在导出时显示提示。
- 仅切换视图会保留原文。所见即所得编辑可能整理标记和空行。需要保留特殊语法或原始格式时，请在分栏模式修改并保留原稿。
- Word 可能因字体和排版引擎不同而重新换行、分页。暂不支持转换的公式会保留为文本。需要固定版面时请使用 PDF。

## 从源码构建

在 Mac 上安装 Xcode 或 Apple Command Line Tools 和 Node.js（建议 24），然后在源码根目录执行以下命令。

```sh
npm ci
npm run build
open dist/Folio.app
```

构建脚本会将编辑器、数学字体、使用指南、许可和示例一并装入应用。要测试并制作安装包，请先退出刚构建的应用，再执行以下命令。浏览器测试使用本机 Chrome，也可用 `npx playwright install chromium` 安装测试浏览器。

```sh
npm test
npm run test:mac
npm run release
(cd dist && shasum -a 256 -c SHA256SUMS.txt)
```

发行文件均位于 `dist/`，包括通用版应用、DMG、应用 ZIP、源码 ZIP 和 SHA-256 摘要。默认流程只在本地打包。

| 目录 | 内容 |
| --- | --- |
| `native/` | Swift、AppKit 窗口与菜单、本地文件管理、WebKit 和 PDFKit |
| `web/` | Tiptap 编辑器、CodeMirror 源码分栏、Markdown 预览、分页和 DOCX 生成 |
| `tools/` | 图标、第三方许可清单、通用二进制构建和打包脚本 |
| `tests/` | 编辑器交互、分页、DOCX 结构及 macOS 集成测试 |
| `examples/` | 示例文稿和配图 |

## 许可与商用

Folio 自有代码采用 [PolyForm Noncommercial 1.0.0](LICENSE)。**源码公开，商用需另行授权。** 你可以在许可允许的范围内使用、修改和分发。分发时须按条款提供许可全文或官方链接，并保留权利人要求的声明。具体适用范围以[许可原文](https://polyformproject.org/licenses/noncommercial/1.0.0)为准。

如需将 Folio 用于商业产品、收费服务或其他商业用途，请先联系项目权利人取得授权，说明使用主体、用途和分发范围。第三方组件、图标库和字体按各自的许可证分发，详见[第三方许可声明](THIRD_PARTY_NOTICES.md)。
