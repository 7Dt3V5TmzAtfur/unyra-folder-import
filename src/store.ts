/**
 * 配置与产物持久化。只用公开的 unyra.storage / unyra.files：
 * - 配置（预算参数）存 storage.kv，2 MB 上限，存几个数字绰绰有余；
 * - 生成的索引存插件私有 files/digests/ 下（整目录 20 MB、单文件 5 MB）；
 * - 每次生成往 data.jsonl 追加一条记录，便于回溯。
 */
import * as unyra from 'unyra'
import { DEFAULT_SCAN_OPTIONS, type ScanOptions } from './scan'

export interface FilePick {
  /** 相对于所选文件夹根的路径，用 / 分隔 */
  path: string
  size: number
  text?: string
}

const CONFIG_KEY = 'scanOptions'
const LAST_KEY = 'lastDigest'

export function defaultOptions(): ScanOptions {
  return { ...DEFAULT_SCAN_OPTIONS, skipDirs: [...DEFAULT_SCAN_OPTIONS.skipDirs], textExts: [...DEFAULT_SCAN_OPTIONS.textExts] }
}

/** 读配置；字段逐个校验，坏值回退默认值（不信任磁盘上的旧数据） */
export async function loadOptions(): Promise<ScanOptions> {
  const base = defaultOptions()
  const raw = await unyra.storage.kv.get<Partial<ScanOptions>>(CONFIG_KEY)
  if (!raw || typeof raw !== 'object') return base
  const num = (value: unknown, fallback: number, min: number, max: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
  const list = (value: unknown, fallback: string[]): string[] =>
    Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : fallback
  return {
    maxFiles: num(raw.maxFiles, base.maxFiles, 10, 3000),
    maxBytesPerFile: num(raw.maxBytesPerFile, base.maxBytesPerFile, 1024, 5 * 1024 * 1024),
    maxCharsPerFile: num(raw.maxCharsPerFile, base.maxCharsPerFile, 200, 20000),
    maxTotalChars: num(raw.maxTotalChars, base.maxTotalChars, 2000, 120000),
    skipDirs: list(raw.skipDirs, base.skipDirs),
    textExts: list(raw.textExts, base.textExts),
  }
}

export async function saveOptions(options: ScanOptions): Promise<void> {
  await unyra.storage.kv.set(CONFIG_KEY, options)
}

/** 安全的索引文件名：只留字母数字与常见分隔，避免路径逃逸 */
function digestName(root: string, at: Date): string {
  const slug = root.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').slice(0, 40) || 'folder'
  const stamp = at.toISOString().replace(/[:.]/g, '-').slice(0, 19)
  return `${slug}-${stamp}.md`
}

export interface DigestRecord {
  path: string
  root: string
  generatedAt: string
  total: number
  chars: number
}

/** 写索引到私有 files/，同时追加日志、记住最后一份（命令用） */
export async function saveDigest(markdown: string, root: string, generatedAt: string, total: number, chars: number): Promise<DigestRecord> {
  const name = digestName(root, new Date(generatedAt))
  const rel = `digests/${name}`
  await unyra.files.writeText(rel, markdown)
  const record: DigestRecord = { path: rel, root, generatedAt, total, chars }
  await unyra.storage.append({ kind: 'digest', ...record })
  await unyra.storage.kv.set(LAST_KEY, record)
  return record
}

export async function lastDigest(): Promise<DigestRecord | null> {
  const raw = await unyra.storage.kv.get<DigestRecord>(LAST_KEY)
  if (!raw || typeof raw !== 'object' || typeof raw.path !== 'string') return null
  return raw
}

export async function readDigest(path: string): Promise<string | null> {
  if (path.includes('..') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return null
  try {
    return await unyra.files.readText(path)
  } catch {
    return null
  }
}

export async function listDigests(): Promise<DigestRecord[]> {
  try {
    const entries = await unyra.files.list('digests')
    return entries
      .filter((e) => e.kind === 'file' && e.name.toLowerCase().endsWith('.md'))
      .sort((a, b) => b.mtime - a.mtime)
      .map((e) => ({
        path: `digests/${e.name}`,
        root: e.name.replace(/-\d{4}-\d{2}-\d{2}T.*$/, ''),
        generatedAt: '',
        total: 0,
        chars: e.size,
      }))
  } catch {
    return []
  }
}

/** 插入当前焦点文档；返回 false 时 UI 会提示「先打开一篇教学文档」 */
export async function insertIntoCurrentDoc(markdown: string): Promise<boolean> {
  const active = unyra.docs.active()
  if (!active || !active.canInsert) return false
  return unyra.docs.insert(markdown, { position: 'end' })
}

export async function copyText(text: string): Promise<void> {
  await unyra.clipboard.writeText(text)
}
