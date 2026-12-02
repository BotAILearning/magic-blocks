# 魔法方块 · Magic Blocks

适用于绿联 UGOS Pro NAS 的原生单人落块游戏。电脑使用键盘，手机使用屏幕按键或手势。游戏界面根据客户端语言显示简体中文或英文。

## 安装

从 [Releases](https://github.com/BotAILearning/magic-blocks/releases) 下载与 NAS 处理器匹配的 UPK（ARM64 或 AMD64），在绿联云应用中心选择手动安装。安装完成后，点击「魔法方块」打开。

## 游戏操作

| 动作 | 电脑 | 手机 |
| --- | --- | --- |
| 平移 | 左、右方向键 | 左右箭头或横向拖动 |
| 旋转 | 上方向键 | 旋转键或轻点棋盘 |
| 加速下降 | 下方向键 | 下箭头，可长按 |
| 直接落底 | 空格 | 直落键或向下滑动 |
| 暂存 | C | 点按暂存区 |
| 暂停或继续 | P 或暂停按钮 | 点按暂停或继续 |
| 重开一局 | R 或「重开一局」 | 点按「重开一局」 |

重开会立即替换当前对局和续玩存档。最高分和音效设置会保留。本机游戏数据保存在当前浏览器或客户端。

## 文档

- [隐私政策](https://botailearning.github.io/magic-blocks/privacy.html)
- [第三方许可与源码](https://botailearning.github.io/magic-blocks/licenses.html)
- [技术支持](https://botailearning.github.io/magic-blocks/support.html)
- [构建与验证](package/BUILD.md)

## 源码结构

游戏界面和规则在 web/，绿联云内嵌入口在 inner/，原生 HTTP 服务与 UPK 配置在 package/，GitHub Pages 文档源文件在 docs/。运行 node --test tests/engine.test.cjs 可检查游戏规则。

开发者 Bot · bot@qiapp.online
