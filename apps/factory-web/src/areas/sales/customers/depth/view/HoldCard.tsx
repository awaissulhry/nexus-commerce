'use client'

import { Pause } from 'lucide-react' // owr-s2-20: the design's red pause tile and button (prototype rec.js:477 `ic('pause')`)
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import type { Holds } from '../api'
import { holdDraftProblem, HOLD_WHY_MAX, type DepthCan, type HoldDialog, type Read } from '../model'
import { useSay } from './parts'

/**
 * The hold window (B-W2b-324; SAL-023): Put on hold… and Release… the words. F-CT-531 (ct-w2 W2.4): the old Hold card went — Terms &
 * requirements' Hold section draws the holds (cu/record/view/terms/HoldSection.tsx); this window stays the ONE hold window Terms, Money
 * and the record's More actions menu open (HoldDialogView), mounted ONCE per record (cu/record/CustomerRecord.tsx). Fetches nothing.
 * owr-s2-20 (the Owner, 2026-11-30 "One hold": the customer's menu item opens the same Hold as the Terms tab, the separate Block goes;
 * prototype rec.js:476-479 `ohold`): Put on hold… wears the design's face — the red pause tile, "Put <name> on hold?", "<code> · for new
 * orders", ONE paragraph, "Why (if you want)" on one line (200 characters), Cancel · Put on hold. No reason to pick. None typed sends
 * "No reason given" (the server keeps words with a hold).
 * owr-s2-29 (look round 3, C-O10d hold window; prototype rec.js:476-479): the design's paragraph word for word, no company to pick (the
 * design has none: the hold is the customer's, CustomerDepth names its company), the design's width 520 (owr-b-18 `width`). The lift is
 * ONE press (Terms' "Lift the hold", use-depth `liftHold`): no release window any more.
 */

export interface HoldCardModel {
  readonly read: Read<Holds>
  readonly can: DepthCan
  readonly status: string
  readonly prefix: string
  readonly dialog: HoldDialog | null
  /** owr-s2-20: the customer the window names ("Put <name> on hold?", "<code> · for new orders"). */
  readonly party: { readonly name: string; readonly code: string }
}

export interface HoldCardActions {
  onPlace?: () => void
  /** owr-s2-29: ONE press lifts the hold; `words` go with the release (the reader's "No reason given"). */
  onRelease?: (hold: Holds['holds'][number], words: string) => void
  onDraft?: (dialog: HoldDialog) => void
  /** owr-s2-20: `noWhy` — the window's "No reason given" (the reader's words), sent when no why was typed. */
  onConfirm?: (noWhy?: string) => void
  onClose?: () => void
  onRetry?: () => void
}

/** F-CM-301 (customer MONEY tab, 13-backend §4.2): exported — the Money tab's Credit & terms opens this same window (one state with Terms). */
export function HoldDialogView({ model, actions }: { model: HoldCardModel; actions?: HoldCardActions | undefined }) {
  const { t, say } = useSay()
  const dialog = model.dialog
  if (!dialog) return null
  const problem = holdDraftProblem(dialog.draft)
  const shown = dialog.tried ? problem : null
  const { name, code } = model.party
  const confirm = () => actions?.onConfirm?.(t('hold.dialog.noWhy'))
  // owr-s2-20 (prototype rec.js:477-479): the factory Modal with the design's icon + tone; no key hint (key hints live in ONE ⓘ).
  // owr-s2-29: the design's width 520 (`.paymodal`).
  return (
    <Modal
      open
      onClose={() => actions?.onClose?.()}
      icon={Pause}
      tone="red"
      title={t('hold.dialog.title', { name })}
      subtitle={t('hold.dialog.sub', { code })}
      size="md"
      width={520}
      busy={dialog.busy}
      footer={
        <>
          <span className="grow" />
          <Button onClick={() => actions?.onClose?.()}>{t('dialog.cancel')}</Button>
          <Button variant="danger" onClick={confirm} heldReason={dialog.busy ? t('dialog.saving') : shown ? say(shown) : null}>
            <Pause size={14} aria-hidden /> {t('hold.dialog.confirmPlace')}
          </Button>
        </>
      }
    >
      <form
        className="fw-cdp-stack"
        onSubmit={(event) => {
          event.preventDefault()
          confirm()
        }}
      >
        {dialog.failed ? <Banner tone="danger" title={t(dialog.failed)} /> : null}
        <p className="fw-cdp-hold-p">{t('hold.dialog.body', { name })}</p>
        <Field label={t('hold.dialog.why')} error={shown ? say(shown) : undefined}>
          <Input autoFocus value={dialog.draft.words} maxLength={HOLD_WHY_MAX} placeholder={t('hold.dialog.whyHint')} onChange={(event) => actions?.onDraft?.({ ...dialog, draft: { ...dialog.draft, words: event.target.value } })} />
        </Field>
      </form>
    </Modal>
  )
}
