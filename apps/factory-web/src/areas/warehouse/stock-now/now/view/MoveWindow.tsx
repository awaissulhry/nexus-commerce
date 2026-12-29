'use client'

import { Check, MapPin } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { typed } from '../../deliveries/model'
import { movable, moveHeld, placesFor, sourcesOf, thingName, type MoveDraft } from '../model'
import type { Say } from '../say'
import type { MoveState } from '../use-move'
import { PlaceField } from './PlaceField'
import { WhichGarments } from './WhichGarments'
import { useDoubt } from '../../../../../lib/use-doubt'

/** "Move": to which place, how much. Where from and which lot are asked only when there is more than one. View only. */
export function MoveWindow({ state, say, onDraft, onPress, onAgain, onClose }: { readonly state: MoveState; readonly say: Say; readonly onDraft: (draft: MoveDraft) => void; readonly onPress: () => void; readonly onAgain: () => void; readonly onClose: () => void }) {
  const doubt = useDoubt()
  const { t } = say
  const { item, draft } = state
  const sources = item ? sourcesOf(item.lying) : []
  const source = sources.find((entry) => entry.key === draft.source)
  const uom = item?.item.baseUom ?? 'PCS'
  const { waits } = state
  const held = item && waits ? moveHeld(source, draft, waits) : { key: 'reading' }
  const places = placesFor(state.places, source, item?.item.kind === 'FINISHED')
  const nothing = item !== null && sources.length === 0
  const pickSource = (key: string) => {
    const next = sources.find((entry) => entry.key === key)
    if (next) onDraft({ ...draft, source: key, which: {}, lotId: null, to: draft.to && placesFor(state.places, next, item?.item.kind === 'FINISHED').some((place) => place.id === draft.to!.id) ? draft.to : null, amount: typed(next.quantity, say.comma), hideIds: next.hides.map((hide) => hide.id) })
  }
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={MapPin}
      tone="blue"
      title={t('move.title')}
      subtitle={item && source ? t('move.sub', { thing: thingName(item), quantity: say.amount(source.quantity, uom), place: source.code }) : item ? thingName(item) : undefined}
      closeHeld={state.busy ? t('busy') : null}
      act={nothing || state.failed ? null : { words: t('move.press'), icon: <Check size={14} aria-hidden />, onAct: onPress, held: held ? t(held.key, held.params) : null, busy: state.busy }}
    >
      <div className="fw-bn-stack">
        {state.problem ? <Banner tone="danger" title={state.problem} /> : null}
        {state.failed ? <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={onAgain}>{t('again')}</Button>} /> : null}
        {item === null && !state.failed ? <Skeleton height={96} /> : null}
        {nothing ? <Banner tone="info" title={t('move.held.nothing')} /> : null}
        {item && source ? (
          <>
            {sources.length > 1 ? (
              <Field label={t('move.from')}>
                <Select value={draft.source} onChange={(event) => pickSource(event.target.value)}>
                  {sources.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {[entry.code, say.amount(entry.quantity, uom), entry.onHold ? t('onHold') : null].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {source.onHold && source.lots.length > 0 ? <Banner tone="warning" title={t('move.onHold')} /> : null}
            {source.inRolls ? <Banner tone="info" title={t('move.held.rolls')} /> : null}
            <PlaceField label={t('move.to')} places={places} place={draft.to} text={draft.toText} onText={(toText) => onDraft({ ...draft, toText })} onPlace={(to) => onDraft({ ...draft, to, toText: '' })} />
            {source.lots.length > 1 && source.hides.length === 0 ? (
              <Field label={t('move.lot')}>
                <Select value={draft.lotId ?? ''} onChange={(event) => onDraft({ ...draft, lotId: event.target.value || null, amount: typed(movable(source, event.target.value || null), say.comma) })}>
                  <option value="">{t('move.everyLot')}</option>
                  {source.lots.map((lot) => (
                    <option key={lot.id} value={lot.id}>
                      {lot.code} · {say.amount(lot.quantity, uom)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {source.hides.length > 0 ? (
              <div role="group" aria-label={t('move.which')} className="fw-bn-ways">
                <span className="fw-bn-label">{t('move.which')}</span>
                <ul className="fw-sn-hides">
                  {source.hides.map((hide) => (
                    <li key={hide.id}>
                      <Checkbox checked={draft.hideIds.includes(hide.id)} onChange={(event) => onDraft({ ...draft, hideIds: event.target.checked ? [...draft.hideIds, hide.id] : draft.hideIds.filter((id) => id !== hide.id) })} label={`${hide.code} · ${say.amount(hide.quantity, uom)}`} />
                    </li>
                  ))}
                </ul>
                <span className="fw-bn-hint">{t('move.chosen', { count: draft.hideIds.length, all: source.hides.length })}</span>
              </div>
            ) : waits === null ? (
              <Skeleton height={64} />
            ) : waits.asks ? (
              <WhichGarments waits={waits} picks={draft.which} say={say} onPicks={(which) => onDraft({ ...draft, which })} />
            ) : (
              <Field label={t('howMany')} hint={t('move.all', { quantity: say.amount(movable(source, draft.lotId), uom) })} error={doubt(draft.amount)}>
                <Input inputMode="decimal" suffix={uom === 'PCS' ? undefined : t(`uom.${uom}`)} value={draft.amount} onChange={(event) => onDraft({ ...draft, amount: event.target.value })} />
              </Field>
            )}
          </>
        ) : null}
      </div>
    </WindowShell>
  )
}
