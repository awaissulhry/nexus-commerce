'use client'

/**
 * The strip under the preview: what the frame above really shows. It never hides a problem:
 *   - the drawing itself: working, done at 14:03:12, or failed with the reason and "Try again" (the last good picture
 *     stays, dimmed);
 *   - every message of the drawing, the serious ones in red (a field was left out, or only the plain text is there);
 *   - which theme drew it: the saved one, the text without a theme, or edits that are not saved — with what a send
 *     would take instead;
 *   - is the description on eBay the newest one.
 */
import { Banner } from '@/design-system/components/Banner'
import { Button } from '@/design-system/primitives/Button'
import { Pill } from '@/design-system/primitives/Pill'
import { Spinner } from '@/design-system/primitives/Spinner'

import { StalenessPill } from './StalenessPill'
import { sayWarning, warningIsSevere } from './words'
import type { StalenessEntry } from './types'
import styles from './description-studio.module.css'

export interface RenderStatus {
  phase: 'idle' | 'rendering' | 'ok' | 'failed'
  /** Last GOOD html — survives failures so the frame dims instead of blanking. */
  html?: string
  /** HH:MM:SS of the last successful render. */
  renderedAt?: string
  themed?: boolean
  themeName?: string
  themeVersion?: number
  warnings: string[]
  errorStatus?: number
  errorBody?: string
}

/** Which theme drew the preview, and what a send would take. Pure. */
export function shownDesign({ dirty, isNew, savedName, savedVersion, allowPublish }: { dirty: boolean; isNew: boolean; savedName: string | null; savedVersion: number | null; allowPublish: boolean }): { text: string; unsaved: boolean } {
  const saved = savedName ? `${savedName} (version ${savedVersion ?? 'not known'})` : null
  if (!dirty) return { text: saved ? `Theme: ${saved}` : 'No theme is chosen.', unsaved: false }
  if (isNew) return { text: 'You see a new theme that is not saved.', unsaved: true }
  return { text: `You see changes that are not saved.${allowPublish && saved ? ` A send takes ${saved}.` : ''}`, unsaved: true }
}

export function StatusStrip({ render, onRetryRender, dirty, isNew, savedName, savedVersion, themeInactive, staleEntry, stalenessError, skuById, allowPublish }: {
  render: RenderStatus
  onRetryRender: () => void
  /** The editor holds unsaved edits — the preview shows the DRAFT html. */
  dirty: boolean
  /** No saved theme exists yet (new-theme draft). */
  isNew: boolean
  savedName: string | null
  savedVersion: number | null
  /** The SAVED theme is off — a send draws the standard theme instead. */
  themeInactive: boolean
  /** Staleness for the previewed product, if read. */
  staleEntry: StalenessEntry | null
  stalenessError: string | null
  skuById: Record<string, string>
  allowPublish: boolean
}) {
  const shown = shownDesign({ dirty, isNew, savedName, savedVersion, allowPublish })
  return (
    <div className={styles.strip} data-testid="description-status-strip">
      <div className={styles.stripLine} role="status">
        {render.phase === 'rendering' && <><Spinner size={14} /> <span>Drawing the preview…</span></>}
        {render.phase === 'ok' && <><Pill tone="success">Drawn at {render.renderedAt}</Pill><span>{shown.text}</span></>}
        {render.phase === 'idle' && <span>There is no preview yet.</span>}
        {render.phase === 'failed' && <span>The last good preview is shown.</span>}
        {render.phase !== 'ok' && shown.unsaved && <span>{shown.text}</span>}
        {themeInactive && <Pill tone="warning">Switched off: listings use the standard theme</Pill>}
      </div>
      {render.phase === 'failed' && (
        <Banner tone="danger" title="The preview could not be drawn" action={<Button size="sm" onClick={onRetryRender}>Try again</Button>}>
          {render.errorBody ?? 'The server did not say why.'}
        </Banner>
      )}
      {render.phase !== 'idle' && render.html !== undefined && render.themed === false && <Banner tone="danger" title="Only the text is shown">The theme was not used for this product.</Banner>}
      {render.warnings.filter(warningIsSevere).map((w) => <Banner key={w} tone="danger">{sayWarning(w)}</Banner>)}
      {render.warnings.some((w) => !warningIsSevere(w)) && <ul className={styles.plainList}>{render.warnings.filter((w) => !warningIsSevere(w)).map((w) => <li key={w} className={styles.muted}>{sayWarning(w)}</li>)}</ul>}
      <StalenessPill entries={staleEntry ? [staleEntry] : []} skuById={skuById} checkError={stalenessError} />
    </div>
  )
}
