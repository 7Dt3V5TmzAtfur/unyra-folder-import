/**
 * 本插件用到的 unyra API 类型子集。完整版由应用「设置 → 插件 → 类型声明」生成。
 * 只声明实际调用的成员；运行时以宿主为准。
 */
declare module 'unyra' {
  import type { ComponentType } from 'react'

  export type PluginPermission = 'network' | 'notifications' | 'openExternal' | 'files' | 'clipboard' | 'docs' | 'page' | 'speech'

  export interface PluginManifest {
    name?: string
    version?: string
    description?: string
    author?: string
    apiVersion?: string
    permissions?: PluginPermission[]
  }

  export interface PluginKvStore {
    get<T = unknown>(key: string): Promise<T | undefined>
    set(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
    keys(): Promise<string[]>
  }

  export interface PluginStorage {
    read<T = unknown>(): Promise<T[]>
    write(values: unknown[]): Promise<void>
    append(value: unknown): Promise<void>
    readonly kv: PluginKvStore
  }

  export interface PluginFileEntry {
    name: string
    path: string
    kind: 'file' | 'dir'
    size: number
    mtime: number
  }

  export interface PluginFiles {
    home(): Promise<{ root: string; maxBytes: number; fileMaxBytes: number }>
    list(relPath?: string): Promise<PluginFileEntry[]>
    readText(relPath: string): Promise<string>
    writeText(relPath: string, text: string): Promise<void>
    mkdir(relPath: string): Promise<void>
    remove(relPath: string, opts?: { recursive?: boolean }): Promise<void>
  }

  export interface PluginDocSnapshot {
    tabId: string
    nodeId: string
    title: string
    kind: string
    note?: string
    content: string
    dirty: boolean
    canInsert: boolean
  }

  export interface PluginDocs {
    active(): PluginDocSnapshot | null
    insert(text: string, opts?: { position?: 'start' | 'end' }): Promise<boolean>
  }

  export interface PluginSettingsPageDef {
    id?: string
    title: string
    description?: string
    component: ComponentType
  }

  export interface PluginCommandDef {
    id: string
    title: string
    description?: string
    run(): void | Promise<void>
  }

  export interface PluginThemeColors {
    canvas: string
    card: string
    inset: string
    elevated: string
    code: string
    text: string
    textStrong: string
    textSoft: string
    border: string
    borderStrong: string
    accent: string
  }

  export interface PluginTheme {
    readonly colors: Readonly<PluginThemeColors>
    readonly fonts: Readonly<{ sans: string; mono: string }>
    readonly radius: Readonly<{ sm: string; md: string; lg: string }>
  }

  export interface PluginUi {
    toast(message: string, opts?: { action?: { label: string; onClick: () => void } }): void
    confirm(opts: { title: string; message?: string } | string): Promise<boolean>
  }

  export interface PluginLogger {
    (...args: unknown[]): void
    debug(...args: unknown[]): void
    info(...args: unknown[]): void
    warn(...args: unknown[]): void
    error(...args: unknown[]): void
  }

  export const manifest: Readonly<PluginManifest>
  export const storage: PluginStorage
  export const files: PluginFiles
  export const docs: PluginDocs
  export const clipboard: { writeText(text: string): Promise<void> }
  export const ui: PluginUi
  export const theme: PluginTheme
  export const pages: { open(id?: string): boolean; list(): string[] }
  export const commands: {
    register(command: PluginCommandDef): void
    execute(id: string): Promise<void>
    list(): PluginCommandDef[]
  }
  export const log: PluginLogger
  export function registerPage(page: PluginSettingsPageDef): () => void
  export function onDispose(fn: () => void): () => void
}
