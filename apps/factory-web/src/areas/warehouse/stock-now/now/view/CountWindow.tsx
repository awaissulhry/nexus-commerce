'use client'

import Link from 'next/link'
import { Check, ListChecks, Plus } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { SuggestField } from '../../../../../lib/suggest-field/SuggestField'
import { Button, Checkbox, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { CountRow, NowRow } from '../api'
import { countedOf, countHeld, countKey, differenceOf, thingName, type Difference } from '../model'
import type { Say } from '../say'
import type { CountActions, CountState } from '../use-count'
import { PlaceField } from './PlaceField'
import { Doubt } from '../../../../../lib/doubt/Doubt'

const SHOWN = 8

/** "Count": what the app says beside what a person counts; only the differences are typed. View only. */
export function CountWindow({ state, say, prefix, differences, actions }: { readonly state: CountState; readonly say: Say; readonly prefix: string; readonly differences: number; readonly actions: CountActions }) {
  const { t } = say
  const { facts, scope, draft } = state
  const byPlace = scope === null || 'placeId' in scope
  const title = facts?.place ? t('count.titlePlace', { place: facts.place.code }) : facts?.item ? t('count.titleThing', { thing: [facts.item.name, facts.item.colour].filter(Boolean).join(', ') }) : t('count.title')
  const held = scope === null ? { key: 'count.held.place' } : facts === null ? { key: 'reading' } : countHeld(facts, draft, say.comma)
  const lines = facts?.lines ?? []
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      width={760}
      icon={ListChecks}
      tone="blue"
      title={title}
      subtitle={facts ? `${t('things', { count: lines.length })} · ${t('count.sub')}` : undefined}
      closeHeld={state.busy ? t('busy') : null}
      act={state.failed ? null : { words: t('count.press'), icon: <Check size={14} aria-hidden />, onAct: actions.onPress, held: held ? t(held.key, 'params' in held ? held.params : undefined) : null, busy: state.busy }}
      more={<span className="fw-bn-foot">{facts && differences > 0 ? `${t('count.differences', { count: differences })} · ` : ''}{t(facts && !facts.mayCorrect ? 'count.other' : 'count.big')}</span>}
    >
      <div className="fw-bn-stack">
        {state.problem ? <Banner tone="danger" title={state.problem} /> : null}
        {state.failed ? <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={actions.onAgain}>{t('again')}</Button>} /> : null}
        {scope === null ? <PlaceField label={t('count.which')} places={state.places} place={null} text={state.placeText} onText={actions.onPlaceText} onPlace={(place) => (place ? actions.onPlace(place) : undefined)} /> : null}
        {scope !== null && facts === null && !state.failed ? <Skeleton height={140} /> : null}
        {facts ? (
          <>
            {facts.countedBy.length > 0 ? (
              <Banner tone="warning" title={t('count.held.counts', { count: facts.countedBy.length, number: facts.countedBy.join(', ') })}>
                <Link className="fw-bn-link" href={`${prefix}/warehouse/counts`}>
                  {t('count.openCounts')}
                </Link>
              </Banner>
            ) : null}
            {facts.tooMany ? <Banner tone="warning" title={t('count.held.many')} /> : null}
            {lines.length + draft.found.length > 0 ? (
              <div className="fw-bn-box">
                <table className="fw-bn-table fw-bn-rows">
                  <thead>
                    <tr>
                      <th scope="col">{byPlace ? t('col.what') : t('col.where')}</th>
                      <th scope="col" className="fw-bn-num">
                        {t('count.says')}
                      </th>
                      <th scope="col" className="fw-bn-num">
                        {t('count.you')}
                      </th>
                      <th scope="col" aria-label={t('count.difference')} />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <CountLine key={countKey(line)} line={line} byPlace={byPlace} inside={facts.place !== null && line.place !== facts.place.code} value={countedOf(line, draft, say.comma)} say={say} onValue={(value) => actions.onDraft({ ...draft, typed: { ...draft.typed, [countKey(line)]: value } })} />
                    ))}
                    {draft.found.map((line) => (
                      <tr key={line.key}>
                        <td>
                          <b>{byPlace ? line.name : line.place}</b>
                          <span className="fw-bn-hint">{t('count.found')}</span>
                        </td>
                        <td className="fw-bn-num" data-label={t('count.says')}>
                          0
                        </td>
                        <td className="fw-bn-num" data-label={t('count.you')}>
                          <Input size="sm" autoFocus inputMode="decimal" className="fw-sn-number" aria-label={t('count.howMany', { thing: byPlace ? line.name : line.place })} value={line.counted} onChange={(event) => actions.onDraft({ ...draft, found: draft.found.map((entry) => (entry.key === line.key ? { ...entry, counted: event.target.value } : entry)) })} />
                          <Doubt text={line.counted} />
                        </td>
                        <td className="fw-bn-end">
                          <Button size="sm" variant="quiet" onClick={() => actions.onDraft({ ...draft, found: draft.found.filter((entry) => entry.key !== line.key) })}>
                            {t('count.remove')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="fw-bn-hint">{t('count.empty')}</p>
            )}
            {state.adding === null ? (
              <span>
                <Button size="sm" variant="quiet" onClick={() => actions.onAdding('')}>
                  <Plus size={14} aria-hidden /> {t(byPlace ? 'count.more' : 'count.morePlace')}
                </Button>
              </span>
            ) : byPlace && facts.place ? (
              <Field label={t('count.more')} hint={t('count.moreHint')}>
                <SuggestField
                  value={state.adding.text}
                  onChange={actions.onAdding}
                  items={(state.adding.things ?? []).slice(0, SHOWN).map((row: NowRow) => ({ id: row.key, name: thingName(row), desc: row.item.code, onSelect: () => actions.onFound({ placeId: facts.place!.id, place: facts.place!.code, itemId: row.item.id, colourId: row.colour?.id ?? null, name: thingName(row), uom: row.item.baseUom }) }))}
                  note={state.adding.things !== null && state.adding.things.length === 0 ? t('count.noThing') : undefined}
                  ariaLabel={t('count.more')}
                  placeholder={t('count.type')}
                />
              </Field>
            ) : facts.item ? (
              <PlaceField
                label={t('count.morePlace')}
                places={state.places.filter((place) => !lines.some((line) => line.locationId === place.id))}
                place={null}
                text={state.adding.text}
                onText={actions.onAdding}
                onPlace={(place) => (place && scope && 'itemId' in scope ? actions.onFound({ placeId: place.id, place: place.code, itemId: scope.itemId, colourId: scope.colourId, name: facts.item!.name, uom: lines[0]?.item.baseUom ?? 'PCS' }) : undefined)}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </WindowShell>
  )
}

function CountLine({ line, byPlace, inside, value, say, onValue }: { readonly line: CountRow; readonly byPlace: boolean; readonly inside: boolean; readonly value: string; readonly say: Say; readonly onValue: (value: string) => void }) {
  const { t } = say
  const name = [thingName({ item: line.item, colour: line.colour }), line.hide?.code].filter(Boolean).join(' · ')
  const difference = differenceOf(line.says, value)
  const hints = [byPlace ? (inside ? line.place : null) : null, line.lot?.code, line.owner ? t('now.ofCustomer', { name: line.owner }) : null, line.onHold ? t('onHold') : null].filter(Boolean)
  return (
    <tr>
      <td>
        <b>{byPlace ? name : [line.place, line.hide?.code].filter(Boolean).join(' · ')}</b>
        {hints.length > 0 ? <span className="fw-bn-hint">{hints.join(' · ')}</span> : null}
      </td>
      <td className="fw-bn-num" data-label={t('count.says')}>
        {say.amount(line.says, line.item.baseUom)}
      </td>
      <td className="fw-bn-num" data-label={t('count.you')}>
        {line.hide ? (
          <Checkbox checked={difference.state === 'SAME'} aria-label={t('count.isHere', { thing: line.hide.code })} label={t('count.here')} onChange={(event) => onValue(event.target.checked ? line.says : '0')} />
        ) : (
          <Input size="sm" inputMode="decimal" className="fw-sn-number" aria-label={t('count.howMany', { thing: name })} value={value} onChange={(event) => onValue(event.target.value)} onFocus={(event) => event.target.select()} />
        )}
        {line.hide ? null : <Doubt text={value} />}
      </td>
      <td className="fw-bn-end">
        <DifferenceTag difference={difference} uom={line.item.baseUom} say={say} />
      </td>
    </tr>
  )
}

function DifferenceTag({ difference, uom, say }: { readonly difference: Difference; readonly uom: string; readonly say: Say }) {
  const { t } = say
  if (difference.state === 'SAME') return <Tag tone="success">{t('count.isSame')}</Tag>
  if (difference.state === 'NO_NUMBER') return <Tag tone="danger">{t('count.noNumber')}</Tag>
  return <Tag tone="warning">{t(difference.state === 'LESS' ? 'count.less' : 'count.moreBy', { quantity: say.amount(difference.by, uom) })}</Tag>
}
