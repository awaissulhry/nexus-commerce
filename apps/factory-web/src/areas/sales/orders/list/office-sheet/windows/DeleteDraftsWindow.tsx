'use client'

import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useOfficeApi } from '../../../../../../lib/session/context'
import { useT } from '../../../../../../lib/i18n/provider'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { overrideWarningsOf, type OverrideWarning } from '../../../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../../../lib/window-shell/view/DoItAnywayWindow'
import { discardDraft, type SheetRowRead } from '../api'
import { NS } from '../map'
import { refusalWordsOf } from '../use-office-sheet'

/**
 * owb-of3 step 3 — Delete this draft: it asks first (a draft was never sent, so no record is lost; a sent order is never deleted), then
 * today's office discard for each row it is given, at the version read; what was refused is said with its count. owb-of-wf2 (O6): the
 * sheet opens it for ONE draft, from the P row's bin (the design's office bulk bar has no "Delete the drafts").
 * owr-s2-14: the factory Modal (lib/i18n/ds-parts) with the design's head tile — `prototype/js/app.js:65` bindraft askModal('trash',
 * 'red', 'Delete this draft?') (lucide Trash2, red).
 * owr-s2-24 (look W-14b; `prototype/js/ui.js:280` askModal): the design's window — 520 wide (`.modal.paymodal`, owr-b-18's `width`),
 * "Delete this draft?" with "<number> · <subject>" under it (D7: a draft has no number, so its subject alone), ONE sentence as the
 * body, Cancel · the danger "Delete the draft" with its bin. Many drafts (`app.js:65` bindrafts): "Delete the selected drafts?", no
 * line under it, its own sentence, "Delete the drafts".
 * owr-s2-ov1a (BLOCKS A4; P core.js:630 binDraft): a draft the customer started is a warning, not a refusal — the server's 409
 * `override/CUSTOMER_DRAFT` opens the ONE "Do it anyway…" window (lib/window-shell): the warning, a reason, the same "Delete the draft";
 * the reason stays in the history.
 */
export function DeleteDraftsWindow({ rows, onClose, onDone }: { rows: readonly SheetRowRead[]; onClose: () => void; onDone: (words: string | null) => void }) {
  const api = useOfficeApi()
  const t = useT(NS)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // owr-s2-ov1a: the drafts the server held with a warning (the customer's own), and its warnings — asked once, with one reason.
  const [anyway, setAnyway] = useState<{ readonly rows: readonly SheetRowRead[]; readonly warnings: readonly OverrideWarning[]; readonly done: number } | null>(null)

  const run = async (those: readonly SheetRowRead[], override?: OverrideInput, before = 0) => {
    setBusy(true)
    setProblem(null)
    let done = before
    let last: unknown = null
    const held: SheetRowRead[] = []
    const warnings = new Map<string, OverrideWarning>()
    for (const row of those) {
      try {
        await discardDraft(api, row.id, row.version, override)
        done++
      } catch (error) {
        const said = override ? null : overrideWarningsOf(error)
        if (said) {
          held.push(row)
          for (const warning of said) warnings.set(warning.code, warning)
        } else last = error
      }
    }
    if (held.length > 0) {
      setAnyway({ rows: held, warnings: [...warnings.values()], done })
      setBusy(false)
      return
    }
    if (done === rows.length) onDone(t('office.delete.done', { count: done }))
    else if (done > 0) onDone(`${t('office.delete.done', { count: done })} · ${t('office.bulk.refused', { count: rows.length - done })}`)
    else {
      setAnyway(null)
      setProblem(refusalWordsOf(last, t))
      setBusy(false)
    }
  }

  const one = rows.length === 1 ? rows[0] : null
  if (anyway) {
    return (
      <DoItAnywayWindow
        open
        onClose={onClose}
        warnings={anyway.warnings}
        act={{ words: t('office.delete.go', { count: anyway.rows.length }), busy, run: (override) => void run(anyway.rows, override, anyway.done) }}
      />
    )
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      width={520}
      icon={Trash2}
      tone="red"
      title={t('office.delete.title', { count: rows.length })}
      subtitle={one ? [one.number, one.subject ?? t('part.noSubject')].filter(Boolean).join(' · ') : undefined}
      footer={
        <>
          <Button onClick={onClose}>{t('office.cancel')}</Button>
          <Button variant="danger" disabled={busy} onClick={() => void run(rows)}>
            <Trash2 size={14} aria-hidden /> {t('office.delete.go', { count: rows.length })}
          </Button>
        </>
      }
    >
      {problem && <Banner tone="danger" title={problem} />}
      <p className="fw-osp-muted">{t('office.delete.body', { count: rows.length })}</p>
    </Modal>
  )
}
