/**
 * 页面：选文件夹 → 扫描 → 生成索引 → 插入讲义 / 复制 / 存盘。
 *
 * 选文件夹走浏览器标准的 <input webkitdirectory>：宿主 unyra.files.pick 只支持 openFile，
 * 选不了目录；webkitdirectory 是渲染层能力，拿 webkitRelativePath 即可，无需绝对路径。
 * 注意：File.text() 只在渲染层可用，所以读文件放在这里，纯扫描逻辑在 scan.ts。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as unyra from 'unyra'
import {
  buildDigest,
  escapeAtSigns,
  scanFiles,
  type ScanOptions,
  type ScanResult,
} from './scan'
import {
  copyText,
  defaultOptions,
  insertIntoCurrentDoc,
  lastDigest,
  listDigests,
  loadOptions,
  readDigest,
  saveDigest,
  saveOptions,
  type DigestRecord,
  type FilePick,
} from './store'

const c = unyra.theme.colors
const R = unyra.theme.radius

const css: Record<string, React.CSSProperties> = {
  wrap: {
    maxWidth: 860,
    margin: '0 auto',
    padding: '24px 28px 56px',
    boxSizing: 'border-box',
    color: c.text,
    fontFamily: unyra.theme.fonts.sans,
    lineHeight: 1.65,
  },
  title: { margin: 0, fontSize: 19, fontWeight: 650, color: c.textStrong },
  sub: { margin: '6px 0 0', fontSize: 12.5, color: c.textSoft },
  card: {
    marginTop: 18,
    padding: '16px 18px',
    border: `1px solid ${c.border}`,
    borderRadius: R.lg,
    background: c.card,
  },
  h2: { margin: '0 0 12px', fontSize: 14, fontWeight: 620, color: c.textStrong },
  hint: { margin: '8px 0 0', fontSize: 12, color: c.textSoft },
  row: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' },
  btn: {
    height: 34,
    padding: '0 14px',
    border: `1px solid ${c.borderStrong}`,
    borderRadius: R.md,
    background: c.elevated,
    color: c.text,
    fontSize: 12.5,
    fontFamily: 'inherit',
    cursor: 'pointer',
  },
  primary: {
    height: 34,
    padding: '0 14px',
    border: `1px solid ${c.accent}`,
    borderRadius: R.md,
    background: c.accent,
    color: c.canvas,
    fontSize: 12.5,
    fontFamily: 'inherit',
    cursor: 'pointer',
  },
  disabled: { opacity: 0.5, cursor: 'not-allowed' },
  input: {
    height: 32,
    width: 96,
    padding: '0 8px',
    boxSizing: 'border-box' as const,
    border: `1px solid ${c.borderStrong}`,
    borderRadius: R.md,
    background: c.inset,
    color: c.text,
    fontSize: 12.5,
    fontFamily: 'inherit',
  },
  label: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: c.textSoft },
  field: { display: 'flex', flexDirection: 'column' as const, gap: 5 },
  pre: {
    margin: 0,
    padding: 14,
    maxHeight: 420,
    overflow: 'auto',
    whiteSpace: 'pre-wrap' as const,
    wordBreak: 'break-word' as const,
    background: c.code,
    color: c.text,
    borderRadius: R.md,
    fontSize: 12,
    fontFamily: unyra.theme.fonts.mono,
    lineHeight: 1.6,
  },
  stat: { fontSize: 12, color: c.textSoft, marginTop: 10 },
  item: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    padding: '7px 0',
    borderBottom: `1px solid ${c.border}`,
    fontSize: 12.5,
  },
}

/** 读一个 File 为文本；超限或读失败都返回空串，不让单个文件拖垮整次扫描 */
async function readOne(file: File, maxBytes: number): Promise<FilePick> {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
  if (file.size > maxBytes) return { path: rel, size: file.size }
  try {
    return { path: rel, size: file.size, text: await file.text() }
  } catch {
    return { path: rel, size: file.size }
  }
}

export function FolderImportPanel() {
  const [options, setOptions] = useState<ScanOptions>(defaultOptions)
  const [picked, setPicked] = useState<FilePick[]>([])
  const [result, setResult] = useState<ScanResult | null>(null)
  const [digest, setDigest] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<DigestRecord[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const refreshHistory = useCallback(async () => {
    setHistory(await listDigests())
  }, [])

  useEffect(() => {
    void (async () => {
      setOptions(await loadOptions())
      await refreshHistory()
      const last = await lastDigest()
      if (last) {
        const text = await readDigest(last.path)
        if (text) {
          // 旧索引可能是修复前生成的，仍带半角 @：载入时补一次转义，保证复制路径可用
          setDigest(escapeAtSigns(text).text)
          setResult(null)
        }
      }
    })()
  }, [refreshHistory])

  const counts = useMemo(() => {
    if (!result) return null
    return `${result.total} 个文件 · 正文 ${result.text} · 二进制 ${result.binary} · 跳过 ${result.skipped} · 截断 ${result.truncated}`
  }, [result])

  const onPick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (!files.length) return
    setBusy(true)
    setDigest('')
    setResult(null)
    try {
      const reads = await Promise.all(files.slice(0, options.maxFiles).map((f) => readOne(f, options.maxBytesPerFile)))
      setPicked(reads)
      unyra.ui.toast(`已读取 ${reads.length} 个文件，正在生成索引`)
    } finally {
      setBusy(false)
      event.target.value = ''
    }
  }

  const generate = async () => {
    if (!picked.length) {
      unyra.ui.toast('先选一个文件夹')
      return
    }
    setBusy(true)
    try {
      const scanned = scanFiles(picked, options)
      const at = new Date().toISOString()
      const text = buildDigest(scanned, options, at)
      setResult(scanned)
      setDigest(text)
      await saveOptions(options)
      const record = await saveDigest(text, scanned.root, at, scanned.total, text.length)
      await refreshHistory()
      unyra.ui.toast(`索引已生成并存到 ${record.path}（${text.length} 字）`)
      requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: 0 }))
    } catch (err) {
      unyra.log.error('生成索引失败', err)
      unyra.ui.toast(`生成失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const patch = (key: keyof ScanOptions, value: number) => {
    setOptions((prev) => ({ ...prev, [key]: value }))
  }

  return (
    <div style={css.wrap}>
      <h1 style={css.title}>文件夹导入器</h1>
      <p style={css.sub}>
        选一个真实文件夹，把它压成一份<strong>索引</strong>（目录骨架 + 核心文档摘录 + SKILL 元数据 + 文件清单）。
        插件不调用模型；索引交给导师读，模型部分仍由应用里的智能体完成。
      </p>

      <div style={css.card}>
        <h2 style={css.h2}>1 · 选择文件夹</h2>
        <input
          ref={inputRef}
          type="file"
          multiple
          webkitdirectory=""
          style={{ display: 'none' }}
          onChange={(e) => void onPick(e)}
        />
        <div style={css.row}>
          <button style={css.primary} disabled={busy} onClick={() => inputRef.current?.click()}>
            {busy ? '读取中…' : '选择文件夹'}
          </button>
          <button
            style={{ ...css.btn, ...(picked.length ? {} : css.disabled) }}
            disabled={busy || !picked.length}
            onClick={() => void generate()}
          >
            生成索引
          </button>
          {counts && <span style={css.stat}>{counts}</span>}
        </div>
        <p style={css.hint}>
          目录选择器是浏览器原生能力（宿主的文件选择器只能选单个文件）。只读取文本白名单内的文件，
          二进制只在清单里留下名字和体积；超预算的文件只列路径。
        </p>
      </div>

      <div style={css.card}>
        <h2 style={css.h2}>2 · 预算参数（改完点「生成索引」生效并保存）</h2>
        <div style={css.row}>
          <div style={css.field}>
            <span style={css.label}>最多文件数</span>
            <input style={css.input} type="number" value={options.maxFiles}
              onChange={(e) => patch('maxFiles', Number(e.target.value))} />
          </div>
          <div style={css.field}>
            <span style={css.label}>单文件字节上限</span>
            <input style={css.input} type="number" value={options.maxBytesPerFile}
              onChange={(e) => patch('maxBytesPerFile', Number(e.target.value))} />
          </div>
          <div style={css.field}>
            <span style={css.label}>单文件字数</span>
            <input style={css.input} type="number" value={options.maxCharsPerFile}
              onChange={(e) => patch('maxCharsPerFile', Number(e.target.value))} />
          </div>
          <div style={css.field}>
            <span style={css.label}>累计字数上限</span>
            <input style={css.input} type="number" value={options.maxTotalChars}
              onChange={(e) => patch('maxTotalChars', Number(e.target.value))} />
          </div>
        </div>
        <p style={css.hint}>
          默认 48,000 字累计上限：低于学习.md 里文本附件的 6 万字，留出导师提示词的空间。
        </p>
      </div>

      <div style={css.card}>
        <h2 style={css.h2}>3 · 索引预览与交付</h2>
        <div style={css.row}>
          <button
            style={{ ...css.btn, ...(digest ? {} : css.disabled) }}
            disabled={!digest}
            onClick={() => void (async () => {
              const ok = await insertIntoCurrentDoc(digest)
              unyra.ui.toast(ok ? '已插入当前文档末尾（记得 Ctrl+S 保存）' : '当前没有可插入的文档，先打开一篇讲义')
            })()}
          >
            插入当前文档
          </button>
          <button
            style={{ ...css.btn, ...(digest ? {} : css.disabled) }}
            disabled={!digest}
            onClick={() => void (async () => {
              await copyText(digest)
              unyra.ui.toast('索引已复制，可粘进对话')
            })()}
          >
            复制索引
          </button>
          {result && (
            <button style={css.btn} onClick={() => void (async () => {
              const text = buildDigest(result, options, new Date().toISOString())
              await copyText(text)
              unyra.ui.toast('已按当前参数重新生成并复制')
            })()}>
              按当前参数重新生成
            </button>
          )}
        </div>
        <div ref={scrollRef} style={{ marginTop: 12 }}>
          <pre style={css.pre}>{digest || '（还没有索引。选一个文件夹并点「生成索引」。）'}</pre>
        </div>
      </div>

      <div style={css.card}>
        <h2 style={css.h2}>4 · 历史索引（存在插件私有 files/digests/）</h2>
        {history.length === 0 ? (
          <p style={css.hint}>暂无。生成一次索引后会出现在这里。</p>
        ) : (
          history.map((h) => (
            <div key={h.path} style={css.item}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={h.path}>
                {h.root} · {h.chars} 字
              </span>
              <button style={css.btn} onClick={() => void (async () => {
                const text = await readDigest(h.path)
                if (text == null) unyra.ui.toast('读不到这份索引')
                else {
                  // 同上：历史索引同样走一遍 @ 转义
                  setDigest(escapeAtSigns(text).text)
                  setResult(null)
                  unyra.ui.toast('已载入预览')
                }
              })()}>
                载入
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
