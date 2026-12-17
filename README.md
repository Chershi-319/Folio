# Folio

适用于 macOS 的轻量级 Markdown 阅读器和编辑器。在同一篇文稿中切换阅读、所见即所得编辑和源码分栏，排好版后一次导出 Word 和 PDF。

**0.3.1 测试版 · macOS 13+ · Apple Silicon 与 Intel 通用版 · 非商业许可**

[已发布版本](https://github.com/Chershi-319/Folio/releases) · [使用指南](docs/guide.md) · [构建与发行](docs/releasing.md) · [示例文稿](examples/海上观星.md) · [许可原文](LICENSE)

![Folio 首页，可新建、打开或拖入 Markdown 文稿](docs/home.png)

## 安装和试用

下载 [DMG 安装包](https://github.com/Chershi-319/Folio/releases/download/v0.3.1/Folio-0.3.1-macOS-universal.dmg) 或 [应用 ZIP](https://github.com/Chershi-319/Folio/releases/download/v0.3.1/Folio-0.3.1-macOS-universal.zip)。[发行页](https://github.com/Chershi-319/Folio/releases/tag/v0.3.1) 提供校验摘要和源码包。

1. 打开 DMG 或在访达中解压应用 ZIP，把 Folio 拖入「应用程序」。
2. 启动后进入首页。按 **⌘N** 新建、按 **⌘O** 打开，或直接拖入 Markdown 文件。在访达中选择用 Folio 打开文件会直接进入文稿。
3. 想先试写，可从侧栏选择「示例文稿」，修改《海上观星》的标题，按 **⌘S** 把文稿和配图存到一个空文件夹。
4. 按 **⌘E** 查看分页，勾选 Word、PDF 或两项一起导出。
5. 选择「关闭文稿」或按 **⌘W** 回到首页。有未保存的更改时，Folio 会询问是否保存。按 **⌘Q** 退出应用。

**首页侧栏**　点侧栏顶部的按钮可折叠或展开侧栏。「首页」默认不展示文件记录，选中「最近打开」才会显示。清除记录会保留磁盘上的文件。侧栏下方有「使用指南」「联系我们」「关于 Folio」和版本号。点击「联系我们」可前往 [GitHub Issues](https://github.com/Chershi-319/Folio/issues) 公开反馈，请勿提交私密内容。

**测试包说明**　测试包使用临时签名，尚未经过 Apple 公证。从互联网下载后，macOS 可能阻止打开。请核对文件来源和 SHA-256 摘要，或从可信源码自行构建。面向公众的签名和公证流程见[发行指南](docs/releasing.md)。

## 三种视图，一份 Markdown

![Folio 编辑界面，示例文稿《海上观星》包含标题、配图和观测表格](docs/editor.png)

| 快捷键 | 视图 | 用法 |
| --- | --- | --- |
| ⌘1 | 阅读 | 打开大纲跳转到章节，调整屏幕缩放，查找正文 |
| ⌘2 | 编辑 | 直接修改排好版的正文，插入图片、表格和数学公式 |
| ⌘3 | 分栏 | 左侧编辑 Markdown 源码，右侧同步预览，点击预览定位源码 |

- **文内跳转**　按 ⌘K 选择本文标题，或手写 `[研究分工](#一-研究分工)`。点击链接跳到对应章节，在分栏左侧源码中按住 ⌘ 单击。按 `⌘[` 返回原处。Word 和 PDF 也会保留指向标题的链接。
- **本地文件**　文稿以 UTF-8 Markdown 保存。阅读、写作和导出都可离线完成。使用成品应用无需安装 Node.js、Python、Pandoc、LibreOffice 或 Microsoft Word。
- **导出排版**　选择 A4 或 Letter、页边距、11–14 pt 正文字号及页码。PDF 直接使用预览对应的文件。DOCX 采用同一套分页结果，正文、表格和常用公式可以继续编辑。
- **图片管理**　插入本地图片时，Folio 将副本存入文稿旁的 `assets` 文件夹。分享文稿时请保留配图和相对路径。应用不会自动下载网络图片。
- **离线帮助**　在文稿中可随时从「帮助 → Folio 使用指南」打开独立的只读说明窗口。

## 检查更新

Folio 按本地日期，在每天首次启动时自动检查一次 GitHub Releases。没有更新或检查失败时不会弹窗，离线仍可编辑。首页左下角的版本号旁出现橙点和「有新版本」时，点击版本号，再点「前往下载」，即可在浏览器中打开对应版本页，手动下载安装。

- **调整设置**　点版本号或选「Folio → 更新设置…」。「每天自动检查更新」默认开启，「接收测试版更新」默认关闭。开启接收测试版后，Folio 会在正式版和测试版中按语义版本号选取最新版，仅在它高于当前版本时提示。
- **立即检查**　即使关闭自动检查，也能选「Folio → 检查更新…」。0.2.0 用户请从发行页手动升级一次。已安装 0.3.0 本地测试版的用户，开启「接收测试版更新」后即可检查 0.3.1。

检查更新只请求 [GitHub 最近 100 条公开发行记录](https://api.github.com/repos/Chershi-319/Folio/releases?per_page=100)。设置和上次检查结果保存在本机。Folio 不提交文稿、路径、账户、版本号、设备标识或偏好，GitHub 仍可看到来源 IP 等基本连接信息。应用不使用服务器推送，不在后台常驻，也不会自动下载、安装或运行更新。

## 当前限制

- 单篇 Markdown 最大 8 MB，单张本地图片最大 24 MB。只能读取文稿目录和子目录内的图片。无法嵌入的图片会在导出时显示提示。
- 仅切换视图会保留原文。所见即所得编辑可能整理标记和空行。需要保留特殊语法或原始格式时，请在分栏模式修改并保留原稿。
- Word 可能因字体和排版引擎不同而重新换行、分页。暂不支持转换的公式会保留为文本。表格里的超长公式在部分 DOCX 阅读器里可能显示不全，建议拆分公式或使用 PDF。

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
