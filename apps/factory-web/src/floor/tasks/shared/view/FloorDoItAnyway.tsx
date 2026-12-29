'use client'

import { useEffect, useId, useState, type ReactNode } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { FloorButton } from '@nexus/ui/floor'
import { ReasonGrid } from '@nexus/ui/floor/ReasonGrid/index'
import { OVERRIDE_REASON, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { OVERRIDE_REASONS } from '@nexus/factory-domain/production/guards/rules'
import { useReasonWords } from '../../../../lib/ds-words/reason-grid'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { INTL_LOCALE } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { reasonReady, warningWordsIn, type OverrideWarning } from '../../../../lib/window-shell/override'
import { overrideTiles, readyReasonsOf, type ReadyReason } from '../override-reasons'
import { TaskLine } from './TaskParts'
import { useDataLanguage } from '../../../../lib/floor-words/data-words'

/**
 * owr-b-64 — THE FLOOR's "Do it anyway…" (the override kit's floor form; the Owner 2026-12-04: "in manufacturing, everything should be
 * able to be overridden"; the lead's ask for S5's ov-c… and the F builder's floor rows). The kit's rules, the floor's window and its
 * fewer taps:
 *   the warnings the act stopped on (each a warning line)
 *   the ready answers to what stopped it (../override-reasons.tsx readyReasonsOf; else the domain's OVERRIDE_REASONS): ONE tap; "Other"
 *     opens the reason box (3 characters or more)
 *   the act's OWN button, held until there is a reason; Cancel
 * Two taps when a tile fits (a tile, the act). The record's reason: the tile's English words (+ the note) — overrideReasonText. A
 * phone's bottom sheet, a tablet's window: the floor's dialog (`fw-floor-dialog`, no icon tile: the design's plain floor head), 64 px
 * buttons. Words: floor-tasks `override.*` (en, it, ur); the tiles' words en / it / ur. The same kit helpers as the office window
 * (lib/window-shell/override.ts) — no second copy. No PIN: who may do the act may override (no new right).
 */
export interface FloorDoItAnywayProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The warnings (`overrideWarningsOf` of the act's refusal). */
  readonly warnings: readonly OverrideWarning[]
  /** The act's own words and icon ("Report the bundle"), and what it does with the override (sends the act again). */
  readonly act: { readonly words: string; readonly icon?: ReactNode; readonly run: (override: OverrideInput) => void; readonly busy?: boolean }
  /** The window's own name, where "Do it anyway" says too little. */
  readonly title?: string | undefined
  /** Why the act was refused when it was sent with the reason. */
  readonly problem?: string | null | undefined
}

/** The reason for the record, from the tile picked and the words typed (null: not ready yet). */
export function floorOverrideReason(code: string | null, note: string, reasons: readonly ReadyReason[] = OVERRIDE_REASONS): string | null {
  if (!code) return null
  const tile = reasons.find((reason) => reason.code === code)
  if (!tile) return null
  if (tile.needsNote && !reasonReady(note)) return null
  const text = tile.needsNote ? `${tile.label.en}: ${note.trim()}` : tile.label.en
  return reasonReady(text) ? text : null
}

export function FloorDoItAnyway({ open, onClose, warnings, act, title, problem }: FloorDoItAnywayProps) {
  const t = useT('floor-tasks')
  const locale = useLocale()
  const lang = useDataLanguage() // owr-a-gh-floor-fixed-words: the tiles in the floor's language (their Urdu was there; the page locale hid it)
  const reasonWords = useReasonWords()
  const id = useId()
  const [code, setCode] = useState<string | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    if (open) {
      setCode(null)
      setNote('')
    }
  }, [open])
  const reasons = readyReasonsOf(warnings.map((warning) => warning.code))
  const reason = floorOverrideReason(code, note, reasons)
  const needsNote = reasons.find((tile) => tile.code === code)?.needsNote ?? false
  const held = act.busy ? t('override.busy') : reason ? null : needsNote ? t('override.reasonFirst') : t('override.pickFirst')
  return (
    <Modal open={open} onClose={onClose} title={title ?? t('override.title')} size="xl" className="fw-floor-dialog" icon={null}>
      <div className="fw-floor-dialog-body fw-anyway">
        <p className="fw-floor-subtitle">{t('override.lead')}</p>
        {warnings.map((warning) => (
          <TaskLine key={warning.code} tone="warning" icon={<AlertTriangle />}>
            {warningWordsIn(warning, locale)}
          </TaskLine>
        ))}
        <ReasonGrid label={t('override.reason')} reasons={overrideTiles(reasons, lang)} value={code} onChange={(picked) => setCode(picked)} words={reasonWords} locale={INTL_LOCALE[locale]} />
        {needsNote ? (
          <Field label={t('override.words')} hint={t('override.reasonHint')} htmlFor={id}>
            <Textarea id={id} value={note} rows={2} maxLength={OVERRIDE_REASON.max - 40} autoFocus onChange={(event) => setNote(event.target.value)} />
          </Field>
        ) : null}
        {problem ? (
          <TaskLine tone="danger" icon={<AlertTriangle />}>
            {problem}
          </TaskLine>
        ) : null}
        <FloorButton size="lg" variant="primary" icon={act.icon} heldReason={held} onClick={() => (reason && !act.busy ? act.run({ reason, codes: warnings.map((warning) => warning.code) }) : undefined)}>
          {act.words}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" icon={<X />} onClick={onClose}>
          {t('override.cancel')}
        </FloorButton>
      </div>
    </Modal>
  )
}
