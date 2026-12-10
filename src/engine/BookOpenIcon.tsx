import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { PACKAGE_ROOT } from '@/package-root'

const SVG_PATH = join(PACKAGE_ROOT, 'dist/assets/icons/book-open.svg')

if (!existsSync(SVG_PATH)) {
  throw new Error(
    `Icon asset not found at ${SVG_PATH}. Check that the build copies src/assets into dist/assets.`,
  )
}

const SVG = readFileSync(SVG_PATH, 'utf-8')

interface BookOpenIconProps {
  className?: string
}

export function BookOpenIcon({ className }: BookOpenIconProps) {
  return <span className={className} dangerouslySetInnerHTML={{ __html: SVG }} />
}
