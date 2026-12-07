import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { type ModuleNode, type ViteDevServer } from 'vite'

import { BOOK_CONFIG_FILE, CONFIG_FILE } from '@/config/load-config'
import { type BookConfig, type ShelfmadeConfig } from '@/config/types'

export interface LoadedConfigViaVite {
  config: ShelfmadeConfig
  // Stylesheets imported by the config's components, for the caller to ship
  css: string[]
}

export interface LoadedBookConfigViaVite {
  config: BookConfig
  // Stylesheets imported by the book's components, for the caller to ship
  css: string[]
}

// Vite's SSR transform reduces .css imports to a no-op stub, so this is the only place they surface
async function collectCssFromModuleGraph(
  server: ViteDevServer,
  entryUrl: string,
): Promise<string[]> {
  const entryModule = await server.moduleGraph.getModuleByUrl(entryUrl, true)
  if (!entryModule) return []

  const css: string[] = []
  const seen = new Set<ModuleNode>()

  const walk = (mod: ModuleNode) => {
    if (seen.has(mod)) return
    seen.add(mod)

    if (mod.file?.endsWith('.css') && !css.includes(mod.file)) css.push(mod.file)
    for (const imported of mod.importedModules) walk(imported)
  }

  walk(entryModule)
  return css
}

// Loads the book-project config the same way `loadConfig` does for `build`/`pdf`,
// but through Vite's own SSR module graph instead of a one-shot esbuild bundle.
// The caller's Vite server must have @vitejs/plugin-react configured so the
// config's component imports (.tsx) transform correctly.
export async function loadConfigViaVite(
  server: ViteDevServer,
  root: string,
): Promise<LoadedConfigViaVite> {
  const configPath = resolve(root, CONFIG_FILE)

  if (!existsSync(configPath)) {
    throw new Error(`No ${CONFIG_FILE} found in ${root}`)
  }

  const module = await server.ssrLoadModule(configPath)
  const config = module.default

  if (typeof config !== 'object' || config === null) {
    throw new Error(`${CONFIG_FILE} must export default defineConfig({ … })`)
  }

  return {
    config: config as ShelfmadeConfig,
    css: await collectCssFromModuleGraph(server, configPath),
  }
}

// Loads book.config.ts through Vite's SSR module graph instead of an esbuild bundle
export async function loadBookConfigViaVite(
  server: ViteDevServer,
  dir: string,
): Promise<LoadedBookConfigViaVite | undefined> {
  const configPath = join(dir, BOOK_CONFIG_FILE)

  if (!existsSync(configPath)) {
    return undefined
  }

  const module = await server.ssrLoadModule(configPath)
  const config = module.default

  if (typeof config !== 'object' || config === null) {
    throw new Error(`${BOOK_CONFIG_FILE} must export default defineBookConfig({ … })`)
  }

  return {
    config: config as BookConfig,
    css: await collectCssFromModuleGraph(server, configPath),
  }
}
