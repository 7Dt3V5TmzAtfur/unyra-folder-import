/**
 * 文件夹导入器 —— 入口。只做注册，具体逻辑在 src/。
 *
 * 能力边界（与 docs/plugins.md 一致）：
 * - 插件没有 LLM 调用面，不能自己"理解"文件夹；它只把目录压成一份索引。
 * - 理解与规划交给智能体：用户把索引插入讲义或直接粘进对话，导师读后走内置的
 *   「学习路线规划」工作流（src/agent/workflow/registry.ts 的 learning-path）。
 * - 选文件夹用渲染层的 webkitdirectory，因为 unyra.files.pick 只支持 openFile。
 */
import * as unyra from 'unyra'
import { FolderImportPanel } from './src/FolderImportPanel'
import { escapeAtSigns } from './src/scan'
import { lastDigest, readDigest } from './src/store'

const disposePage = unyra.registerPage({
  id: 'import',
  title: unyra.manifest.name || '文件夹导入器',
  description: '把真实文件夹压成结构化索引，交给导师读后规划学习路线',
  component: FolderImportPanel,
})

unyra.commands.register({
  id: 'open',
  title: '文件夹导入器：打开',
  description: '打开导入页面',
  run: () => {
    unyra.pages.open('import')
  },
})

/** 复制上次生成的索引：从插件私有 files/ 读，再走系统剪贴板 */
unyra.commands.register({
  id: 'copy-last',
  title: '文件夹导入器：复制上次索引',
  description: '把最近一次生成的文件夹索引复制到剪贴板',
  run: async () => {
    const last = await lastDigest()
    if (!last) {
      unyra.ui.toast('还没有生成过索引')
      return
    }
    const text = await readDigest(last.path)
    if (text == null) {
      unyra.ui.toast('索引文件读不到，可能已被清理')
      return
    }
    // 修复前生成的历史索引仍带半角 @：复制命令也要转义，否则粘进群聊同样被拦截
    const safe = escapeAtSigns(text).text
    await unyra.clipboard.writeText(safe)
    unyra.ui.toast(`已复制「${last.root}」的索引（${safe.length} 字）`)
  },
})

unyra.onDispose(disposePage)
