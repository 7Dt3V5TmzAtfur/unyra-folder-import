/**
 * 纯函数：把一个文件夹里的文件列表变成「索引」。
 *
 * 这里不 import 'unyra'，也不碰 DOM：输入是已经读好的 { path, size, text }，
 * 输出是结构化结果和 Markdown 摘要。这样测试可以跑在 Node 里，
 * 而读取文件（webkitdirectory + File.text()）只发生在 UI 层。
 *
 * 设计目标：把「整个文件夹」压成一份**索引**，不是把全文塞进上下文。
 * 这与本仓 docs/sandbox-api.md 的口径一致：原文太长会落盘、只回大纲树。
 */

export type FileKind = 'text' | 'binary' | 'skipped'

export interface ScanOptions {
  /** 最多处理多少个文件（含跳过的），防止超大目录卡住 UI */
  maxFiles: number
  /** 单个文件超过这个字节数就不读正文，只在清单里留名字和体积 */
  maxBytesPerFile: number
  /** 单文件正文最多保留多少字符 */
  maxCharsPerFile: number
  /** 全部正文累计上限；到了就停止收录正文，但仍列文件名 */
  maxTotalChars: number
  /** 命中的目录段直接跳过 */
  skipDirs: string[]
  /** 认为「可读为文本」的扩展名（不含点） */
  textExts: string[]
}

export const DEFAULT_SCAN_OPTIONS: ScanOptions = {
  maxFiles: 600,
  maxBytesPerFile: 2 * 1024 * 1024,
  maxCharsPerFile: 3000,
  maxTotalChars: 48000,
  skipDirs: ['node_modules', '.git', 'dist', 'build', '.cache', '.plugin-build', 'coverage'],
  textExts: [
    'md', 'mdx', 'txt', 'json', 'jsonl', 'yaml', 'yml', 'toml',
    'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'css', 'html', 'htm',
    'py', 'rs', 'go', 'java', 'kt', 'c', 'h', 'cpp', 'cs', 'rb', 'php', 'sh', 'sql',
    'svg', 'csv', 'xml', 'graphql', 'proto', 'env',
  ],
}

/** UI 读文件后交给扫描器的最小形状 */
export interface PickedFile {
  /** webkitRelativePath，例如 "skills-main/skills/engineering/tdd/SKILL.md" */
  path: string
  size: number
  text?: string
}

export interface ScannedFile {
  path: string
  size: number
  kind: FileKind
  /** 分类原因，例如「扩展名 .png 不在文本白名单」 */
  reason?: string
  /** 实际保留的正文字符数 */
  chars: number
  /** 正文被截短过 */
  truncated: boolean
  text?: string
  /**
   * SKILL.md 的 YAML 头。独立于正文预算提取：frontmatter 只有几百字，
   * 是整份索引里最有价值的结构化信息，不能因为根目录 README 先吃光预算就被丢掉。
   */
  meta?: Record<string, string>
}

/** basename 是 SKILL.md（不区分大小写） */
function isSkillFile(path: string): boolean {
  return /(^|\/)SKILL\.md$/i.test(path)
}

export interface ScanResult {
  root: string
  total: number
  text: number
  binary: number
  skipped: number
  truncated: number
  budgetStopped: boolean
  totalChars: number
  files: ScannedFile[]
}

/** 第一层目录名 = 文件夹名 */
export function rootNameOf(paths: string[]): string {
  for (const p of paths) {
    const first = p.split('/')[0]
    if (first && first !== '.') return first
  }
  return '文件夹'
}

/** 路径任一段命中 skipDirs 就跳过 */
export function shouldSkip(path: string, skipDirs: string[]): boolean {
  const parts = path.split('/').slice(0, -1)
  return parts.some((seg) => skipDirs.includes(seg))
}

export function extOf(path: string): string {
  const name = path.split('/').pop() ?? ''
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i + 1).toLowerCase()
}

export function classify(path: string, options: ScanOptions): { kind: FileKind; reason?: string } {
  if (shouldSkip(path, options.skipDirs)) return { kind: 'skipped', reason: '位于忽略目录' }
  const ext = extOf(path)
  if (ext && options.textExts.includes(ext)) return { kind: 'text' }
  if (!ext) return { kind: 'text' }
  return { kind: 'binary', reason: `扩展名 .${ext} 不在文本白名单` }
}

/**
 * 带省略标记的截断，保证结果一眼看得出「这不是全文」。
 * 硬约束：返回文本长度绝不超过 maxChars —— 剩余空间太小时只给标记，
 * 不能让标记本身把累计预算顶穿（这条曾有真实用例钉着）。
 */
export function excerpt(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false }
  const keep = Math.max(0, maxChars - 40)
  const rawMarker = `\n…（省略 ${text.length - keep} 字，正文已截断）`
  const marker = rawMarker.slice(0, maxChars)
  const head = text.slice(0, Math.max(0, maxChars - marker.length))
  return { text: `${head}${marker}`, truncated: true }
}

/**
 * 扫描并施加预算。正文按 maxCharsPerFile 截断保留（摘录原料）。
 * **累计摘录预算不在这里按目录顺序消耗**——那会让 docs/ 这类字母序靠前的目录把预算吃光，
 * 排在后面的 SKILL.md 正文全部落空（真实 skills-main 上发生过）。
 * 索引正文的真正预算在 coreDocExcerpts 里按「根文档 → SKILL → docs」优先级分配。
 */
export function scanFiles(picked: PickedFile[], options: ScanOptions): ScanResult {
  const files: ScannedFile[] = []
  let truncated = 0

  for (const item of picked.slice(0, options.maxFiles)) {
    const verdict = classify(item.path, options)
    // SKILL.md 的 frontmatter 无论如何都要抽：它是索引里最值钱的一行信息
    const meta = verdict.kind === 'text' && isSkillFile(item.path) && item.text
      ? parseFrontmatter(item.text)
      : undefined
    if (verdict.kind !== 'text') {
      files.push({
        path: item.path,
        size: item.size,
        kind: verdict.kind,
        reason: verdict.reason,
        chars: 0,
        truncated: false,
      })
      continue
    }
    if (item.size > options.maxBytesPerFile) {
      files.push({
        path: item.path,
        size: item.size,
        kind: 'text',
        reason: `超过单文件字节上限（${options.maxBytesPerFile}）`,
        chars: 0,
        truncated: false,
        ...(meta ? { meta } : {}),
      })
      continue
    }
    const cut = excerpt(item.text ?? '', options.maxCharsPerFile)
    if (cut.truncated) truncated += 1
    files.push({
      path: item.path,
      size: item.size,
      kind: 'text',
      chars: cut.text.length,
      truncated: cut.truncated,
      text: cut.text,
      ...(meta ? { meta } : {}),
    })
  }

  const counted = files.filter((f) => f.kind === 'text').length
  return {
    root: rootNameOf(picked.map((p) => p.path)),
    total: files.length,
    text: counted,
    binary: files.filter((f) => f.kind === 'binary').length,
    skipped: files.filter((f) => f.kind === 'skipped').length,
    truncated,
    budgetStopped: false,
    totalChars: files.reduce((sum, f) => sum + f.chars, 0),
    files,
  }
}

/** 从路径列表画一棵树（只画到出现的文件，不画空目录） */
export function buildTree(paths: string[], maxDepth = 4): string {
  interface Node { children: Map<string, Node> }
  const root: Node = { children: new Map() }
  for (const raw of paths) {
    const parts = raw.split('/').filter(Boolean)
    let cursor = root
    for (const part of parts.slice(0, maxDepth)) {
      let next = cursor.children.get(part)
      if (!next) {
        next = { children: new Map() }
        cursor.children.set(part, next)
      }
      cursor = next
    }
  }
  const lines: string[] = []
  const walk = (node: Node, prefix: string, depth: number): void => {
    const entries = [...node.children.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
    entries.forEach(([name, child], i) => {
      const last = i === entries.length - 1
      lines.push(`${prefix}${last ? '└─' : '├─'}${name}${child.children.size ? '/' : ''}`)
      if (child.children.size && depth + 1 < maxDepth) walk(child, `${prefix}${last ? '   ' : '│  '}`, depth + 1)
    })
  }
  walk(root, '', 0)
  return lines.join('\n')
}

/** 解析 SKILL.md 的 YAML 头：只取顶层标量、aliases 行内数组/块列表 */
export function parseFrontmatter(text: string): Record<string, string> {
  const normalized = text.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---')) return {}
  const end = normalized.indexOf('\n---', 3)
  if (end < 0) return {}
  const header = normalized.slice(3, end)
  const out: Record<string, string> = {}
  const lines = header.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^([A-Za-z][\w-]*):\s*(.*)$/)
    if (!m) continue
    const key = m[1]
    let value = m[2].trim().replace(/^["']|["']$/g, '')
    if (!value && /^aliases:/.test(lines[i])) {
      const items: string[] = []
      for (let j = i + 1; j < lines.length; j += 1) {
        const item = lines[j].match(/^\s+-\s+(.+)$/)
        if (!item) break
        items.push(item[1].trim())
      }
      value = items.join(' / ')
    }
    if (value) out[key] = value
  }
  return out
}

export interface SkillMeta {
  path: string
  dir: string
  name: string
  invocation: string
  description: string
  aliases: string
}

/** 从扫描结果里抽出所有 SKILL.md 的元数据 */
export function buildSkillIndex(result: ScanResult): SkillMeta[] {
  return result.files
    .filter((f) => f.kind === 'text' && isSkillFile(f.path) && (f.meta || f.text))
    .map((f) => {
      // meta 独立于正文预算抽取；旧数据没有 meta 时回退到从正文解析
      const meta = f.meta ?? parseFrontmatter(f.text ?? '')
      const seg = f.path.split('/')
      const dir = seg.length >= 2 ? seg[seg.length - 2] : '(root)'
      const userInvoked = meta['disable-model-invocation'] === 'true'
      return {
        path: f.path,
        dir,
        name: meta['name'] || dir,
        invocation: userInvoked ? '用户调用' : '模型调用',
        description: (meta['description'] || '').replace(/\s+/g, ' ').trim().slice(0, 110),
        aliases: meta['aliases'] || '',
      }
    })
    .sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'))
}

/**
 * 群聊输入框把正文里**任何**半角 `@` 都当成成员提及：只要有 `@` 却没解析出成员，
 * 发送就会被拦下（`GroupChatPanel.tsx` 的 `body.includes('@')` 闸门）。
 * 文件夹里的 README、邮箱、npm scope 天然带 `@`，直接复制索引必然发不出去（bug B2）。
 * 生成索引时统一把半角 @ 写成全角 ＠：视觉上可辨、不再触发提及解析；
 * 返回替换次数，供索引头部给出一次性说明。
 */
export function escapeAtSigns(text: string): { text: string; count: number } {
  const count = text.split('@').length - 1
  return { text: count ? text.replace(/@/g, '＠') : text, count }
}

const ROOT_DOC = /^[^/]+\/(README|CLAUDE|GLOSSARY|SCOPE|AGENTS|CONTRIBUTING)\.md$/i
const MODULE_DOC = /(?:SKILL\.md|docs\/[a-z]+\/[a-z0-9-]+\.md)$/i

/** 去掉 YAML 头，取正文开头（frontmatter 已进第 3 节表格，摘录放正文更有用） */
function stripFrontmatter(text: string): string {
  if (!text.startsWith('---')) return text
  const end = text.indexOf('\n---', 3)
  return end < 0 ? text : text.slice(end + 4).trimStart()
}

export interface DocExcerpt {
  path: string
  kind: 'root' | 'module'
  text: string
}

/**
 * 索引正文摘录，带**摘录总预算**（maxTotalChars 的真正消费方）：
 * - 根文档（README/CLAUDE/GLOSSARY/SCOPE…）：2200 字/份——学习地图的直接输入，最优先；
 * - SKILL.md 正文开头：500 字/份——每个模块"教什么"的最小线索，次优先（配合第 3 节元数据表）；
 * - docs 页开头：500 字/份——人类向说明，最后。
 * 全量场景（6 根文档 + 40 SKILL + 27 docs）≈ 46.7k 字，落在 48k 默认预算内；
 * 预算不足时低优先级的模块要点先缺席，缺席文件在清单里可见、可点名导入。
 */
export function coreDocExcerpts(
  result: ScanResult,
  rootLimit = 2200,
  moduleLimit = 500,
  totalBudget = Infinity,
): { excerpts: DocExcerpt[]; budgetExhausted: boolean } {
  const roots = result.files.filter((f) => f.kind === 'text' && ROOT_DOC.test(f.path) && f.text)
  const skillBodies = result.files.filter(
    (f) => f.kind === 'text' && isSkillFile(f.path) && f.text && !ROOT_DOC.test(f.path),
  )
  const humanDocs = result.files.filter(
    (f) => f.kind === 'text' && MODULE_DOC.test(f.path) && f.text && !isSkillFile(f.path) && !ROOT_DOC.test(f.path),
  )

  const out: DocExcerpt[] = []
  let used = 0
  let budgetExhausted = false
  const push = (path: string, kind: DocExcerpt['kind'], text: string, limit: number): boolean => {
    const cut = excerpt(text, limit)
    if (used + cut.text.length > totalBudget) {
      budgetExhausted = true
      return false
    }
    used += cut.text.length
    out.push({ path, kind, text: cut.text })
    return true
  }
  for (const f of roots.slice(0, 6)) push(f.path, 'root', f.text ?? '', rootLimit)
  for (const f of skillBodies.slice(0, 45)) push(f.path, 'module', stripFrontmatter(f.text ?? ''), moduleLimit)
  for (const f of humanDocs.slice(0, 30)) push(f.path, 'module', stripFrontmatter(f.text ?? ''), moduleLimit)
  return { excerpts: out, budgetExhausted }
}

function csvCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

/** 生成最终 Markdown 索引：目录骨架 + 核心文档摘录 + SKILL 表 + 文件清单 + 交接提示。
 *  末尾统一做半角 @ → 全角 ＠ 转义，保证「复制索引 → 粘进对话」不会被 @ 提及闸门拦截。 */
export function buildDigest(result: ScanResult, options: ScanOptions, generatedAt: string): string {
  const skills = buildSkillIndex(result)
  const { excerpts, budgetExhausted } = coreDocExcerpts(result, 2200, 500, options.maxTotalChars)
  const rootDocs = excerpts.filter((d) => d.kind === 'root')
  const moduleDocs = excerpts.filter((d) => d.kind === 'module')
  const parts: string[] = []

  parts.push(`# 文件夹导读：${result.root}`)
  parts.push('')
  parts.push(
    `> 由 unyra「文件夹导入器」生成于 ${generatedAt}。` +
    `扫描 ${result.total} 个文件：正文 ${result.text} / 二进制 ${result.binary} / 跳过 ${result.skipped}；` +
    `截断 ${result.truncated} 处。` +
    (budgetExhausted ? ' **摘录总预算已用尽，排在后面的模块要点缺席——需要时单独导入那几份文件。**' : ''),
  )
  parts.push('>')
  parts.push('> 这是一份**索引**，不是全文。请导师先读本页建立地图，再按需要让我导入具体文件的全文；')
  parts.push('> 正文里的省略标记表示那里没有原文，不要凭空补全。')
  parts.push('')

  parts.push('## 1. 目录骨架')
  parts.push('')
  parts.push('```text')
  parts.push(buildTree(result.files.map((f) => f.path)) || '（没有可展示的路径）')
  parts.push('```')
  parts.push('')

  if (rootDocs.length) {
    parts.push('## 2. 核心文档（摘录）')
    parts.push('')
    for (const doc of rootDocs) {
      parts.push(`### ${doc.path}`)
      parts.push('')
      parts.push(doc.text)
      parts.push('')
    }
  }

  if (moduleDocs.length) {
    parts.push('## 2b. 模块要点（SKILL.md 正文 / docs 页开头，每份 500 字）')
    parts.push('')
    for (const doc of moduleDocs) {
      parts.push(`### ${doc.path}`)
      parts.push('')
      parts.push(doc.text)
      parts.push('')
    }
  }

  if (skills.length) {
    parts.push('## 3. SKILL.md 元数据索引')
    parts.push('')
    parts.push('| 目录 | name | 调用方式 | description |')
    parts.push('| --- | --- | --- | --- |')
    for (const s of skills) {
      parts.push(`| ${csvCell(s.dir)} | ${csvCell(s.name)} | ${s.invocation} | ${csvCell(s.description)} |`)
    }
    parts.push('')
  }

  parts.push('## 4. 文件清单')
  parts.push('')
  parts.push('| 路径 | 字节 | 类别 | 说明 |')
  parts.push('| --- | ---: | --- | --- |')
  // 清单也要有闸门：大文件夹时数百行表格会把摘录预算之外的空间吃光
  const LIST_CAP = 120
  for (const f of result.files.slice(0, LIST_CAP)) {
    const note = f.truncated ? '正文截断' : f.reason ?? ''
    parts.push(`| ${csvCell(f.path)} | ${f.size} | ${f.kind} | ${csvCell(note)} |`)
  }
  if (result.files.length > LIST_CAP) {
    parts.push(`| …（其余 ${result.files.length - LIST_CAP} 个文件未列出，完整路径见目录骨架） | | | |`)
  }
  parts.push('')

  parts.push('## 5. 交给导师的提示词')
  parts.push('')
  parts.push('```text')
  parts.push(
    `我导入了文件夹「${result.root}」，上面是它的索引（共 ${result.total} 个文件）。` +
    `请先把这份索引当作学习材料读一遍，梳理它的目录结构和核心模块，` +
    `然后按「学习路线规划」的流程给我一条分阶段的学习路线：` +
    `每个阶段写清目标、前置依赖、学习内容、实践任务、完成标准，并指明用索引里的哪些本地资料。` +
    `如果某一处需要看全文，直接告诉我是哪个路径，我会单独把那份文件再导入。`,
  )
  parts.push('```')
  parts.push('')

  parts.push(`<!-- 预算：maxFiles=${options.maxFiles}, maxBytesPerFile=${options.maxBytesPerFile}, ` +
    `maxCharsPerFile=${options.maxCharsPerFile}, maxTotalChars=${options.maxTotalChars} -->`)
  // B2：索引正文里任何半角 @ 都会让群聊输入框判定「@ 但没有匹配成员」而拒绝发送。
  const escaped = escapeAtSigns(parts.join('\n'))
  if (!escaped.count) return escaped.text
  const note =
    `> 为避免聊天输入框把半角 at 符号误认成成员提及，本索引里的半角 at 符号已统一写成全角 ＠（共 ${escaped.count} 处）；` +
    '需要按原文执行命令时，请把全角 ＠ 换回半角符号。'
  return escaped.text.replace('> 这是一份**索引**', `${note}\n>\n> 这是一份**索引**`)
}
