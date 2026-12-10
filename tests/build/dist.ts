import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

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
