import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'

import { headingSpacing } from '@/client/heading-spacing'
import { paragraphSpacing } from '@/client/paragraph-spacing'

// No gutters, line numbers, fold UI, autocomplete, or search panel
// CodeMirror, not a plain textarea, since textareas can't render per-line heading styles
export const baseExtensions: Extension[] = [
  history(),
  keymap.of([...defaultKeymap, ...historyKeymap]),
  EditorView.lineWrapping,
  markdown(),
  paragraphSpacing,
  headingSpacing,
]
