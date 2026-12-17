import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { rebuildSafely } from '@/cli/build'
import { startServeServer } from '@/server/serve-server'
import { CONFIG_FILE } from '@/config'

export async function serve(root: string, port: number) {
  if (!existsSync(join(root, CONFIG_FILE))) {
    throw new Error(`No ${CONFIG_FILE} found in ${root}`)
  }

  await rebuildSafely(root)

  await startServeServer(root, port)
}
