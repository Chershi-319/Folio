# Folio 发行指南

本指南面向维护者。安装和日常操作见[使用说明](guide.md)。

Folio 面向 macOS 13 及以上版本。一次构建会生成一个含 Apple Silicon 和 Intel 两种架构的应用。开发工具仅供构建和测试使用，用户可以离线阅读、编辑和导出。

## 1. 准备源码和工具

在 Mac 上安装 Xcode 或 Apple Command Line Tools、Node.js 和 npm。建议使用 Node.js 24。在源码根目录执行以下命令，确认工具可用。

```sh
xcode-select -p
xcrun swiftc --version
xcrun --show-sdk-version
node --version
npm --version
```

发布新版本前，同步更新 `package.json`、`package-lock.json` 和 `tools/Info.plist` 中的版本号，并递增 `CFBundleVersion` 构建号。核对 README、使用指南、发行说明及应用内的版本文案，区分本地测试版和已发布版本。检查 [LICENSE](../LICENSE)、[第三方声明](../THIRD_PARTY_NOTICES.md) 及示例文稿的内容。关闭正在使用的 `dist/Folio.app`，避免构建时替换运行中的副本。

## 2. 制作本地测试包

在不设置发行证书的情况下运行完整流程。

```sh
unset FOLIO_SIGN_IDENTITY FOLIO_NOTARY_PROFILE
npm ci && npm run release
```

首次安装 npm 依赖需要访问软件包仓库。默认流程生成本地临时签名，不会向 Apple 提交应用，也不会发布到代码托管平台。通过签名完整性检查不代表已经过 Apple 公证。从互联网下载的临时签名应用可能被 macOS 拦截。

`dist/` 目录中应包含以下文件，其中 `<版本>` 取自应用的版本号。

| 文件 | 用途 |
| --- | --- |
| `Folio.app` | 本地试运行 |
| `Folio-<版本>-macOS-universal.dmg` | 挂载后把 Folio 拖入「应用程序」 |
| `Folio-<版本>-macOS-universal.zip` | 通过访达解压获取应用 |
| `Folio-<版本>-source.zip` | 独立的源码包，供审阅和重新构建 |
| `SHA256SUMS.txt` | 上述 DMG 和两个 ZIP 的 SHA-256 摘要 |

开发时可以用 `npm run build` 只构建应用，或用 `npm run source` 单独生成源码包。正式发布前请重新运行完整流程，保证源码、二进制文件和摘要来自同一次构建。

## 3. 测试和校验

完整构建后运行下面的命令。前端测试可使用本机 Google Chrome。如果未安装 Chrome，请先运行 `npx playwright install chromium` 下载测试浏览器。

`npm run test:mac` 使用模拟的发行数据验证更新逻辑，无需联网。单独执行 `npm run test:updates -- --live` 可验证实际的匿名 GitHub 查询。若遇到限流，请等到 GitHub 提示的时间再试。

```sh
npm test
npm run test:mac
(cd dist && shasum -a 256 -c SHA256SUMS.txt)
xcrun lipo -archs dist/Folio.app/Contents/MacOS/Folio
xcrun vtool -show-build dist/Folio.app/Contents/MacOS/Folio
```

三个校验结果都应为 `OK`。架构列表应同时包含 `arm64` 和 `x86_64`，两个架构的 `minos` 都应为 `13.0`。脚本会在临时目录中检查应用签名、解压 ZIP、校验并只读挂载 DMG，确认镜像内应用的签名以及指向 `/Applications` 的链接。若同步盘给应用目录添加了 Finder 元数据，可将发行 ZIP 解压到本机临时目录再检查签名。

```sh
version=$(plutil -extract CFBundleShortVersionString raw tools/Info.plist)
check=$(mktemp -d /private/tmp/folio-check.XXXXXXXX)
ditto -xk "dist/Folio-$version-macOS-universal.zip" "$check"
codesign --verify --strict --all-architectures --verbose=2 "$check/Folio.app"
hdiutil verify "dist/Folio-$version-macOS-universal.dmg"
```

架构检查仅确认应用包含两种机器码。发布前最好在 Apple Silicon 和 Intel 真机上分别做以下检查，并记录实际测试的 macOS 版本。缺少某种设备时，请在发布说明中注明测试范围。参见 Apple 的[通用二进制文件构建说明](https://developer.apple.com/documentation/apple-silicon/building-a-universal-macos-binary)。

1. 在没有开发环境的用户账户中安装应用，断网后打开示例。
2. 在正文和分栏中各修改一段中文，切换阅读模式，另存并重新打开，核对文本和图片。
3. 同时导出 Word 与 PDF，核对中文、图片、公式、表格和页码。再用长文稿检查跨页效果。
4. 在空目录解压源码包，运行 `npm ci && npm run release`，确认源码足以重新构建应用。

## 4. 使用 Developer ID 正式签名和公证

在 Mac App Store 外向公众提供二进制安装包时，建议使用 Developer ID Application 证书签名，并完成 Apple 公证。签名标明开发者身份，公证由 Apple 服务检查提交的软件，装订票据有助于离线验证。参见 Apple 的[公证准备说明](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)和[签名问题排查](https://developer.apple.com/documentation/security/resolving-common-notarization-issues)。

先在钥匙串安装有效的签名证书和对应私钥，再使用交互式命令保存公证配置。将下方尖括号中的占位内容替换为自己的值。不要把密码、私钥或凭据文件写入仓库或脚本。

```sh
security find-identity -v -p codesigning
xcrun notarytool store-credentials '<钥匙串配置名>'
```

仅设置 `FOLIO_SIGN_IDENTITY` 时，脚本对应用及 DMG 签名并请求安全时间戳，仍不会自动提交公证。确认有权把软件提交给 Apple 后，使用下列命令执行正式流程。

```sh
FOLIO_SIGN_IDENTITY='Developer ID Application: <证书主体> (<团队标识>)' \
FOLIO_NOTARY_PROFILE='<钥匙串配置名>' \
npm run release -- --notarize
```

脚本只在显式指定 `--notarize` 且两项配置齐全时上传。它先提交包含应用的临时 ZIP，待状态为 `Accepted` 后给应用装订票据，再生成分发 ZIP。随后对签名的 DMG 单独提交公证和装订。源码包不会提交给 Apple。详见 Apple 的[自定义公证流程](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)。

对正式包再次运行第 3 节的校验命令，然后验证公证票据及系统评估结果。

```sh
xcrun stapler validate "$check/Folio.app"
xcrun stapler validate "dist/Folio-$version-macOS-universal.dmg"
spctl --assess --type execute --verbose=2 "$check/Folio.app"
```

如公证未通过，请用提交编号获取 Apple 的检查日志，修正问题后重新构建。

```sh
xcrun notarytool log '<提交编号>' --keychain-profile '<钥匙串配置名>'
```

## 5. 发布前复核

- 从本次构建的 `dist/` 中选取 DMG、应用 ZIP、源码 ZIP 和 `SHA256SUMS.txt`。只发布对应版本，保留完整签名和票据。修改已签名应用的资源后要重新走发行流程。
- 发布说明写明版本、最低系统版本、实测平台以及签名和公证状态。在另一台 Mac 上通过实际下载渠道验证首次启动。
- Folio 采用[PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) 源码公开许可。商业用途需另行授权。分发时保留许可条款、权利人提供的必要声明和第三方许可信息。

## 6. 通过 GitHub Releases 提供更新

在 [Chershi-319/Folio](https://github.com/Chershi-319/Folio/releases) 创建 GitHub Release，使用与应用一致且高于旧版的 `vX.Y.Z` 标签，附上第 5 节的安装包、源码和摘要后发布。测试版请勾选 `Pre-release`。草稿和单独的 Git 标签都不会触发更新提示。

客户端只读取 [最近 100 条公开 Release](https://api.github.com/repos/Chershi-319/Folio/releases?per_page=100)，按语义版本号选出高于当前版本的最高版本。默认只比较正式版，开启「接收测试版更新」后同时比较正式版和测试版。仅递增构建号不会触发提示。

发布后，用已支持更新检查的较低版本选择「Folio → 检查更新…」，核对版本号及「前往下载」打开的发行页，确认安装包可用。没有服务器推送，自动检查在用户当地每天首次启动时进行。0.2.0 等不含检查功能的旧版需要用户先手动升级一次。
