import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { rebuildSafely } from '@/cli/build'
import { startViteServer } from '@/server/vite-server'
import { CONFIG_FILE } from '@/config'

export async function dev(root: string, port: number) {
  if (!existsSync(join(root, CONFIG_FILE))) {
    throw new Error(`No ${CONFIG_FILE} found in ${root}`)
  }

  await rebuildSafely(root)

  await startViteServer(root, port)
}
