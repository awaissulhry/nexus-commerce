'use client'

import { ArrowRight, Check } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { giveAmount, giveHeld, giveHides, isOver, looseOf, needKey, thingName, withOrder, type GiveDraft } from '../model'
import type { Say } from '../say'
import type { GiveState } from '../use-give'
import { useDoubt } from '../../../../../lib/use-doubt'

/** "Give to an order": which order, how much; leather hide by hide. View only. */
export function GiveWindow({ state, say, onDraft, onPress, onAgain, onClose }: { readonly state: GiveState; readonly say: Say; readonly onDraft: (draft: GiveDraft) => void; readonly onPress: () => void; readonly onAgain: () => void; readonly onClose: () => void }) {
  const doubt = useDoubt()
  const { t } = say
  const { item, draft } = state
  const held = item ? giveHeld(item, draft) : { key: 'reading' }
  const amount = item ? giveAmount(item, draft) : null
  const uom = item?.item.baseUom ?? 'PCS'
  const hides = item ? giveHides(item) : []
  const over = item !== null && isOver(item, draft)
  const nothing = item !== null && item.needs.length === 0
  const chosen = item?.needs.find((need) => needKey(need) === draft.needKey)
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={ArrowRight}
      tone="blue"
      title={t('give.title')}
      subtitle={item ? t('give.sub', { thing: thingName(item), quantity: say.amount(looseOf(item), uom) }) : undefined}
      closeHeld={state.busy ? t('busy') : null}
      act={nothing || state.failed ? null : { words: amount ? t('give.press', { quantity: say.amount(amount, uom) }) : t('give.pressPlain'), icon: <Check size={14} aria-hidden />, onAct: onPress, held: held ? t(held.key, 'params' in held ? held.params : undefined) : null, busy: state.busy }}
    >
      <div className="fw-bn-stack">
        {state.problem ? <Banner tone="danger" title={state.problem} /> : null}
        {state.failed ? <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={onAgain}>{t('again')}</Button>} /> : null}
        {item === null && !state.failed ? <Skeleton height={96} /> : null}
        {nothing ? <Banner tone="info" title={t('give.nobody')}>{t('give.nobodyHint')}</Banner> : null}
        {item && !nothing ? (
          <>
            <Field label={t('give.order')} hint={chosen && Number(chosen.needs) > 0 ? t('give.needs', { quantity: say.amount(chosen.needs, uom) }) : undefined}>
              <Select value={draft.needKey} onChange={(event) => onDraft(withOrder(item, draft, event.target.value, say.comma))}>
                {item.needs.map((need) => (
                  <option key={needKey(need)} value={needKey(need)}>
                    {[need.number, need.customer, Number(need.needs) > 0 ? t('give.needs', { quantity: say.amount(need.needs, uom) }) : t('give.hasAll')].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </Select>
            </Field>
            {item.item.tracking === 'HIDE' ? (
              <div role="group" aria-label={t('give.which')} className="fw-bn-ways">
                <span className="fw-bn-label">{t('give.which')}</span>
                <ul className="fw-sn-hides">
                  {hides.map((part) => (
                    <li key={part.hide!.id}>
                      <Checkbox
                        checked={draft.hideIds.includes(part.hide!.id)}
                        onChange={(event) => onDraft({ ...draft, hideIds: event.target.checked ? [...draft.hideIds, part.hide!.id] : draft.hideIds.filter((id) => id !== part.hide!.id) })}
                        label={[part.hide!.code, say.amount(part.quantity, uom), part.place.code, part.lot?.code, part.owner].filter(Boolean).join(' · ')}
                      />
                    </li>
                  ))}
                </ul>
                <span className="fw-bn-hint">{amount ? t('give.together', { quantity: say.amount(amount, uom), hides: t('hides', { count: draft.hideIds.length }) }) : null}</span>
              </div>
            ) : (
              <Field label={t('howMany')} error={doubt(draft.amount)}>
                <Input inputMode="decimal" autoFocus suffix={uom === 'PCS' ? undefined : t(`uom.${uom}`)} value={draft.amount} onChange={(event) => onDraft({ ...draft, amount: event.target.value })} />
              </Field>
            )}
            {over && item.may.over ? (
              <Field label={t('give.why')} hint={t('give.whyHint')}>
                <Input value={draft.overReason} maxLength={300} placeholder={t('give.whyExample')} onChange={(event) => onDraft({ ...draft, overReason: event.target.value })} />
              </Field>
            ) : null}
            {draft.shadeAsked ? (
              <Field label={t('give.shade')}>
                <Input value={draft.shadeReason} maxLength={300} onChange={(event) => onDraft({ ...draft, shadeReason: event.target.value })} />
              </Field>
            ) : null}
            {item.item.tracking !== 'HIDE' && Number(item.numbers.inRolls) > 0 ? <p className="fw-bn-hint">{t('give.rolls', { quantity: say.amount(item.numbers.inRolls, uom) })}</p> : null}
            {Number(item.numbers.onHold) > 0 ? <p className="fw-bn-hint">{t('give.onHold', { quantity: say.amount(item.numbers.onHold, uom) })}</p> : null}
          </>
        ) : null}
      </div>
    </WindowShell>
  )
}
