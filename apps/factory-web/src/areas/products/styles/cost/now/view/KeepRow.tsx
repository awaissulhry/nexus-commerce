'use client'

import { AlertTriangle, Check } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { KEEP_REASON_MAX, type Words } from '../model'
import '../cost.css'

/**
 * owb-pd5b step 5.3 (S4; design plan § 5zh "Keep", § 10 R59; S4 settle 9) — Keep: the cost now as the standard cost, with a why. ONE
 * command on the server: where the company lets one person keep a cost, it is kept at once ("version n"); else it goes to Finance for
 * approval (four eyes, the default); the row's words say which before the press. owb-pd-lm4/5 (LOOK MATCH, prototype cost.js `ckeep`):
 * an INLINE row at the foot of "Cost of one piece, now" — yellow when the cost now differs ("The factory counts with € 190. The cost
 * now is € 185.60. The margin of every order with this product reads the standard cost." · Why · Keep € 185.60 as the standard cost),
 * green when it is the same ("The standard cost is the cost now: € x."). A refusal is said in words under it.
 */

export interface KeepRowModel {
  /** "The factory counts with …" (the kept standard cost) or the rough standard of its kind. */
  readonly counts: Words
  readonly costNow: string
  /** owb-pd-f4w: the garments per carton typed under More that Keep sends and keeps with the version; null: none typed. */
  readonly carton?: number | null
  /** The cost now is the standard cost already (the green row, no field, no button). */
  readonly same: boolean
  readonly reason: string
  /** true: one person may keep a cost (the company's switch and the approve right); false: Finance approves it. */
  readonly alone: boolean
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: Words | null
}

export function KeepRow({ model, onReason, onKeep }: { model: KeepRowModel; onReason: (text: string) => void; onKeep: () => void }) {
  const t = useT('products-cost')
  const say = (words: Words) => t(words.key, words.params)
  if (model.same)
    return (
      <div className="fw-ct-keep" data-tone="same">
        <Check size={16} aria-hidden />
        <p className="fw-ct-keep-words">
          <b>{t('keep.same', { amount: model.costNow })}</b> {t('keep.sameRead')}
        </p>
      </div>
    )
  return (
    <div className="fw-ct-keep-room">
      <div className="fw-ct-keep" data-tone="differs">
        <AlertTriangle size={16} aria-hidden />
        <p className="fw-ct-keep-words">
          <b>{say(model.counts)}</b> {t('keep.differs', { amount: model.costNow })} {model.carton ? `${t('keep.carton', { count: model.carton })} ` : ''}{t(model.alone ? 'keep.alone' : 'keep.fourEyes')}
        </p>
        <Input value={model.reason} maxLength={KEEP_REASON_MAX} placeholder={t('keep.reasonPlaceholder')} aria-label={t('keep.reason')} onChange={(event) => onReason(event.target.value)} />
        <Button size="sm" heldReason={model.held ? say(model.held) : null} onClick={onKeep}>
          <Check size={13} aria-hidden /> {t(model.alone ? 'keep.actAlone' : 'keep.actSend', { amount: model.costNow })}
        </Button>
      </div>
      {model.problem && <Banner tone="danger" title={say(model.problem)} />}
    </div>
  )
}
