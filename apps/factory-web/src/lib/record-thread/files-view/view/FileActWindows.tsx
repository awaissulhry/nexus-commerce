'use client'

import type { FileActsState } from '../model'
import { DeleteDocumentDialog } from './DeleteDocumentDialog'
import type { FileActActions } from './FileActParts'
import { RenameDialog } from './RenameDialog'
import { WhoCanSeeDialog } from './WhoCanSeeDialog'
import './files-tab.css'

/**
 * F-OF-303 (order FILES tab W3; 10-design §7) — the file windows, drawn once by the body that opens them (the order's tab and its thread
 * window; the Files window on every record for Delete): Who can see…, Rename…, Delete…. Centred DS Modals (a sheet at 375), footer ≤ 2
 * buttons, each says what happens, the customer and what never changes; a refusal in the window. Draws the state; fetches nothing.
 * owr-s2-13 (M-59): New version… and Mark as priced? went into "Versions and details…" (FileDetailsWindow: the order's body draws it, as
 * it needs the file from the order's read) — the design's ONE window per file.
 */
export function FileActWindows({ state, actions }: { state: FileActsState | undefined; actions?: FileActActions | undefined }) {
  const window = state?.window ?? null
  if (!state || !window) return null
  if (window.kind === 'whoCanSee') return <WhoCanSeeDialog window={window} state={state} actions={actions} />
  if (window.kind === 'rename') return <RenameDialog window={window} state={state} actions={actions} />
  if (window.kind === 'delete') return <DeleteDocumentDialog window={window} state={state} actions={actions} />
  return null // owr-s2-13: 'details' — drawn by the order's body (FileDetailsWindow)
}
