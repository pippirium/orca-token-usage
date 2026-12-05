declare module 'node:fs' {
  export interface Dirent { name: string; isDirectory(): boolean; isFile(): boolean }
  export interface MkdirOptions { recursive?: boolean }
  export interface WriteFileOptions { encoding?: string; mode?: number; flag?: string }
  export function existsSync(path: string): boolean
  export function mkdirSync(path: string, options?: MkdirOptions): void
  export function readFileSync(path: string, encoding: string): string
  export function writeFileSync(path: string, data: string, options?: WriteFileOptions | string): void
  export function renameSync(oldPath: string, newPath: string): void
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
  export function readdirSync(path: string, options?: { withFileTypes?: boolean }): string[] | Dirent[]
  export function statSync(path: string): { mtimeMs: number; size: number; isFile(): boolean; isDirectory(): boolean }
  export function copyFileSync(source: string, target: string): void
  export function openSync(path: string, flags: string): number
  export function closeSync(fd: number): void
  export function unlinkSync(path: string): void
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  export function basename(path: string): string
  export function resolve(...parts: string[]): string
  export function sep(): string
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
  export function platform(): string
}

declare module 'node:crypto' {
  export function createHash(algorithm: string): { update(data: string | Uint8Array): { digest(encoding: string): string } }
  export function randomUUID(): string
}

declare module 'node:child_process' {
  export interface SpawnOptions {
    cwd?: string
    env?: Record<string, string | undefined>
    shell?: boolean
    timeout?: number
    maxBuffer?: number
    windowsHide?: boolean
  }
  export function spawn(command: string, args: readonly string[], options: SpawnOptions): {
    stdout: { on(event: 'data', listener: (chunk: Uint8Array) => void): void }
    stderr: { on(event: 'data', listener: (chunk: Uint8Array) => void): void }
    on(event: 'error', listener: (error: Error) => void): void
    on(event: 'close', listener: (code: number | null, signal: string | null) => void): void
    kill(signal?: string): void
    pid?: number
  }
}

declare module 'node:util' {
  export function stripVTControlCharacters(text: string): string
}

declare const process: {
  env: Record<string, string | undefined>
  platform: string
  arch: string
  pid: number
  cwd(): string
  execPath: string
}

