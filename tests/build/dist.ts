import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const DIST_DIR = resolve(__dirname, '../../dist')

function requireDist() {
  if (!existsSync(DIST_DIR)) {
    throw new Error(`dist/ not found at ${DIST_DIR} — run \`npm run build\` first`)
  }
}

export function distExists(...segments: string[]): boolean {
  requireDist()
  return existsSync(resolve(DIST_DIR, ...segments))
}

export function readDist(...segments: string[]): string {
  requireDist()
  return readFileSync(resolve(DIST_DIR, ...segments), 'utf-8')
}

export function listDist(...segments: string[]): string[] {
  requireDist()
  return readdirSync(resolve(DIST_DIR, ...segments))
}

export function listDistFilesRecursive(...segments: string[]): string[] {
  requireDist()
  return readdirSync(resolve(DIST_DIR, ...segments), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(DIST_DIR, resolve(entry.parentPath, entry.name)))
}

export function distFileSize(...segments: string[]): number {
  requireDist()
  return statSync(resolve(DIST_DIR, ...segments)).size
}
