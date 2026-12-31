import type { Instance, Loader } from './data'
import type { Picture } from './picture'

export type Result = { name: string } | { error: string; saved?: boolean } | null

export type Found = { key: string; from: string; name: string; version: string; loader: Loader; loaderVersion?: string; icon?: Uint8Array<ArrayBuffer>; own?: Picture }
export type Progress = { id: string; what: string; n: number }
export type Update = { state: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed'; version?: string; n?: number }
type Failed = { error: string }
export type Spec = { version: string; loader: Loader; loaderVersion?: string; memory?: number; auto?: boolean; size?: string; args?: string; pack?: string; mods?: string[] }
export type Tune = { cpu: string; threads: number; total: number; memory: number; groups: string[][] }
export type Brought = { mods: { file: string; sha1: string }[]; worlds: string[]; shots: string[] }

declare global {
  interface Window {
    daggry?: {
      signIn(): Promise<Result>
      restore(): Promise<Result>
      cancel(): Promise<void>
      signOut(): Promise<void>
      load(): Promise<Instance[]>
      save(list: Instance[]): Promise<void>
      accent(): Promise<string>
      find(): Promise<Found[]>
      findIn(): Promise<Found[] | null>
      bring(id: string, key: string): Promise<Brought | Failed>
      copy(id: string, from: string): Promise<Brought | Failed>
      tune(id: string, version: string): Promise<Tune>
      tryArgs(version: string, memory: number, args: string): Promise<{ error?: string }>
      folder(id: string): Promise<void>
      setup(id: string, spec: Spec, bytes?: Uint8Array): Promise<(Brought & Spec & { skipped: number; error?: string }) | Failed>
      addMods(id: string, spec: Spec, ids: string[]): Promise<(Brought & { skipped: number }) | Failed>
      play(id: string, spec: Spec): Promise<{ error?: string }>
      quit(): Promise<void>
      onClosed(fn: (c: Brought & { id: string; bad: boolean }) => void): () => void
      stop(id: string): Promise<void>
      mod(id: string, file: string, on: boolean): Promise<string>
      remove(id: string): Promise<{ error?: string }>
      removeMod(id: string, file: string): Promise<{ error?: string }>
      checkUpdate(): Promise<void>
      updateState(): Promise<Update & { now: string }>
      update(): Promise<void>
      onUpdate(fn: (u: Update) => void): () => void
      onProgress(fn: (p: Progress) => void): () => void
      onStep(fn: (step: string) => void): () => void
      onAccent(fn: (color: string) => void): () => void
    }
  }
}

export const desktop = window.daggry

export const steps: Record<string, string> = {
  browser: 'Waiting for your browser',
  xbox: 'Signing in to Xbox',
  minecraft: 'Signing in to Minecraft',
  owns: 'Checking for Minecraft',
}

export const errors: Record<string, string> = {
  notowned: "This account doesn't own Minecraft: Java Edition",
  unapproved: "Minecraft hasn't approved Daggry yet",
  noname: 'This account needs a Minecraft username first',
  noxbox: "This account doesn't have an Xbox profile",
  child: 'An adult has to add this account to a Microsoft family',
  adult: 'This account needs an age check on xbox.com',
  country: "Xbox isn't available in this account's country",
  banned: 'This account is banned from Xbox',
  offline: "Couldn't connect",
  busy: "Microsoft isn't answering right now",
  slow: 'Sign-in timed out',
  cancelled: '',
  odd: "Sign-in didn't work",
}

export const problems: Record<string, string> = {
  offline: "Couldn't download the game",
  damaged: 'A download came through damaged',
  space: 'Not enough disk space',
  inuse: 'Some files are in use, close the game first',
  patch: "Couldn't patch the game for this loader",
  noloader: "This loader doesn't support this version",
  nojava: "There's no Java for this computer",
  badpack: "Couldn't read this pack",
  missing: "Couldn't find this on Modrinth",
  running: 'A game is already running',
  notowned: "This account doesn't own Minecraft: Java Edition",
  expired: 'Sign in again',
  busy: "Microsoft isn't answering right now",
  noversion: "Mojang doesn't have this version",
  odd: "That didn't work",
}

export const reasons: [RegExp, string][] = [
  [/UseZGC/, 'Cleans up memory while you play, so fewer freezes'],
  [/UseG1GC/, 'Cleans up memory in short steps'],
  [/CompactObjectHeaders/, 'Uses a little less memory'],
  [/AlwaysPreTouch/, 'Claims memory up front instead of mid-game'],
  [/StringDeduplication/, "Doesn't store the same text twice"],
]

export const sampleTune: Tune = { cpu: 'Ryzen 7 7800X3D', threads: 16, total: 31.2, memory: 4, groups: [['-XX:+UseZGC'], ['-XX:+UseCompactObjectHeaders'], ['-XX:+AlwaysPreTouch'], ['-XX:+UseStringDeduplication']] }

const light = (c: number[]) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function paint(color: string) {
  if (!/^[0-9a-f]{6}/i.test(color)) return
  let c = [0, 2, 4].map((i) => parseInt(color.slice(i, i + 2), 16))
  while (1.05 / (light(c) + 0.05) < 4.5) c = c.map((v) => v * 0.95)
  document.documentElement.style.setProperty('--accent', `rgb(${c.map(Math.round).join(' ')})`)
}
