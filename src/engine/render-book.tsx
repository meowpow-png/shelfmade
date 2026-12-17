import { renderToStaticMarkup } from 'react-dom/server'

import { Preview } from '@/components/Preview'

export function renderBookBody() {
  return renderToStaticMarkup(<Preview />)
}
