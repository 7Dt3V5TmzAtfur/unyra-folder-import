# 文件夹导入器 · unyra 插件

把一整个真实文件夹压成一份**结构化索引**，供 [归一 Unyra](https://github.com/maplexrain/unyra) 的导师智能体先读懂资料，再规划学习路线。

> 配套主仓库：[maplexrain/unyra](https://github.com/maplexrain/unyra)。
> 本仓库是独立发布的插件源码与安装包，不是 unyra 主仓库的官方组成部分。

## 功能

- 用浏览器原生 `webkitdirectory` 选择一个真实文件夹（绕过宿主只支持单文件选择的限制）。
- 生成 Markdown 索引：目录骨架 + 核心文档摘录 + SKILL.md 元数据 + 模块要点 + 文件清单 + 给导师的提示词。
- 三重预算：单文件字节上限、单文件字数、累计字数；超预算只留路径，不把全文塞进上下文。
- 三路交付：插入当前讲义、复制到剪贴板、存到插件私有 `files/digests/`。
- 索引生成时把正文里的半角 `@` 转成全角 `＠`，避免粘进群聊时被 `@` 成员提及闸门拦截；索引头部会注明转义次数。

## 安装

### 方式一：拖入 `.uxt`（推荐）

1. 从本仓库的 **Releases** 下载 `*.uxt`；
2. 打开 Unyra → **设置 → 插件**；
3. 把 `.uxt` 拖进插件页；
4. 在列表里打开「文件夹导入器」开关。

导入后默认不启用，需要手动打开。

### 方式二：从源码目录安装（开发）

把本仓库目录复制到 Unyra 数据目录的 `plugins/{uuid}/` 下，目录名必须是 UUID：

```text
%APPDATA%\unyra\plugins\3f2a9c11-0000-4000-8000-000000000000\
```

然后在 `plugins/enabled.json` 的 `enabled` 数组里加入这个 uuid。宿主支持直接加载 `.tsx` 源码，开发时不需要先构建。

## 从源码构建 `.uxt`

需要 Node.js 24+：

```bash
npm install
npm run build
```

构建脚本 `scripts/build.mjs` 会：

1. 用 esbuild 把 `.ts/.tsx` 转成 CJS；
2. 把入口和模块合并成单个 `main.js`（`unyra` / `react` 由宿主注入，保持 external）；
3. 把 `main.js`、`manifest.json`、`cover.*`、`assets/` 打包成 `dist/*.uxt`。

产物是 ZIP 容器的单文件插件包，可以直接拖进 Unyra 设置 → 插件页安装。

## 兼容性

- 插件 API：`apiVersion: 4`
- 目标宿主：Unyra `0.9.0` 及兼容 API v4 的版本
- 权限：`files`（插件私有目录）、`docs`（插入当前文档）、`clipboard`（复制索引）；不联网

## 目录

```text
manifest.json          插件清单（name/version/main/apiVersion/permissions）
main.tsx               入口：注册页面与命令
src/scan.ts            纯扫描/索引逻辑（不依赖 DOM）
src/store.ts           配置与索引持久化
src/FolderImportPanel.tsx  插件页面
unyra.d.ts             宿主 API 类型
scripts/build.mjs      独立构建脚本
```

## 开发

```bash
npm install
npm run typecheck
npm run build
```

## 许可

MIT。插件面向 [maplexrain/unyra](https://github.com/maplexrain/unyra) 的公开插件 API 开发；Unyra 本身的版权归其作者所有。
