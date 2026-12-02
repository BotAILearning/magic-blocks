# 魔法方块构建与验证

应用 ID `com.personal.nightfall.blocks` 沿用以保留升级路径。目标为 UGOS Pro NAS (`nasync`)，非 Docker；生成 `amd64` 与 `arm64` 两个独立 UPK。构建号通过命令参数指定，同版本重复提交时递增。

## Linux

使用有 Git 提交的项目检出、Node.js 20.19+ 或 22.12+、npm、两种架构的 musl 交叉编译器以及 [Linux 版 ugcli](https://developer.ugnas.com/doc/tools/ugcli.html)。在项目根目录执行：

```sh
node --test tests/engine.test.cjs
sh package/build.sh 10
```

编译器默认为 `x86_64-linux-musl-gcc`、`aarch64-linux-musl-gcc`，可用 `CC_AMD64`、`CC_ARM64` 分别覆盖。UPK 输出在 `release/`。主机打包验证不能替代 [UGOS Pro 真机安装测试](https://developer.ugnas.com/doc/backend/quick-start/testing.html)。

## Windows 上复现离线 Linux 构建

首先 `npm --prefix inner ci`，再 `npm --prefix inner run build -- 10`。`package/local_vm.py` 在 Windows 上交叉编译，分别启动离线 AArch64 与 x86-64 Alpine 客体检查服务，由 **Linux x86-64 客体内的官方 ugcli** 校验并打包。它不会写入 NAS。工具放在 `build/tools/`：

| 本地文件或目录 | 来源 |
|---|---|
| `qemu-stable/` | [2025-12-24 的 QEMU 10.2.0 Windows 归档](https://qemu.weilnetz.de/w64/2025/)，解包，保留运行库及固件目录 |
| `zig-x86_64-windows-0.15.2/` | [Zig 0.15.2](https://ziglang.org/download/)，解包 |
| `ugcli-linux` | [官方 ugcli 1.1.0.31 Linux amd64](https://developer.ugnas.com/doc/tools/ugcli.html) |
| `ugcli-libc6.deb` | [Debian 12 libc6_2.36-9+deb12u14_amd64.deb](https://packages.debian.org/bookworm/amd64/libc6/download)，仅在 Linux 打包客体中为 ugcli 提供 ELF 加载器 |
| `miniroot-amd64.tar.gz`、`amd64.sha256`、`vmlinuz-virt` | [Alpine v3.22 x86_64](https://dl-cdn.alpinelinux.org/alpine/v3.22/releases/x86_64/) 的 3.22.8 minirootfs、其 SHA-256 和 `netboot/vmlinuz-virt` |
| `miniroot-arm64.tar.gz`、`arm64.sha256`、`vmlinuz-arm64` | [Alpine v3.22 aarch64](https://dl-cdn.alpinelinux.org/alpine/v3.22/releases/aarch64/) 的 3.22.8 minirootfs、其 SHA-256 和 `netboot/vmlinuz-virt` |

在根目录运行 `python package/local_vm.py --smoke-only` 可单独检查客体能否启动。使用 `python package/local_vm.py --build 10` 编译和打包。串口日志在 `build/linux-*.log`，含 Linux 服务验证结果和包输出。

## 公开页面与安装包

GitHub Pages 发布使用 `docs/privacy.html`、`docs/licenses.html` 和 `docs/support.html`。安装包只内置游戏页面及第三方许可证声明文件。检查 `project.yaml` 中公开政策、技术支持、许可和源码链接，并分别验证两个架构的游戏服务对旧本地 HTML 路径返回 404。

## 素材与复核

使用 Chromium / Chrome 与 `playwright-core` 运行 `node tests/review-browser.cjs`；`PLAYWRIGHT_CORE` 与 `CHROME_EXE` 可覆盖模块和浏览器可执行文件位置。在打包之前运行，因为它同时从矢量源生成包内的 PNG 图标。测试对正在运行的页面截图，不使用合成的宣传图。
