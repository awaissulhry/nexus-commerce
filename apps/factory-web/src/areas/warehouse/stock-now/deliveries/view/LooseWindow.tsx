'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Camera, Check, PackagePlus, Plus, X } from 'lucide-react'
import { Banner, Field, type SuggestItem } from '@nexus/ui/components'
import { SuggestField } from '../../../../../lib/suggest-field/SuggestField'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, Input, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import { DOOR_KINDS, doorUnits, sameName, type DoorKind } from '@nexus/factory-domain/inventory/deliveries/own'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { useLocale } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { quantity } from '../../../../_shared/buying/model'
import type { LooseChoices, LooseItem, Uom } from '../api'
import { amountOf, areasOf, isLeather, isNewName, looseHeld, onlyWords, LOOSE_LIMITS, usualPlace, withKind, type LooseDraft, type LooseLine, type LooseSupplier } from '../loose-model'
import type { Phrase } from '../model'
import { KindTile } from '../../view/KindTile'
import { useStockWords } from '../../words'
import { PhotoPick } from './PhotoPick'
import { useDoubt } from '../../../../../lib/use-doubt'
import '../../../../purchasing/buying/buying-now.css'
import '../../stock-now.css'

export interface LooseState extends LooseDraft {
  readonly sites: readonly { readonly id: string; readonly name: string }[]
  readonly supplierQ: string
  readonly itemQ: string
  /** Which box asks now, and whether its answers are of what is typed there now. */
  readonly asking: 'supplier' | 'item' | null
  readonly answered: boolean
  /** The photo of their paper that is looked at, beside the fields it is copied into. */
  readonly shown: { readonly id: string; readonly url: string; /** The browser cannot draw it: it is offered as a file. */ readonly undrawn?: boolean } | null
  readonly photos: readonly File[]
  readonly busy: boolean
  readonly problem: Phrase | null
  /** The window of a new site, for who may make one; null: they may not. */
  readonly newSiteHref?: string | null
}
export interface LooseActions {
  readonly onSite: (siteId: string) => void
  readonly onFindSupplier: (q: string) => void
  readonly onSupplier: (supplier: LooseSupplier) => void
  readonly onFindItem: (q: string) => void
  readonly onItem: (item: LooseItem) => void
  readonly onNewItem: (name: string) => void
  readonly onLine: (key: string, next: Partial<LooseLine> | null) => void
  readonly onDraft: (next: Partial<Pick<LooseDraft, 'paper' | 'word' | 'keep'>>) => void
  /** Open the window of an order instead: these goods are its goods. */
  readonly onOrder: (purchaseOrderId: string) => void
  /** Shows a photo of their paper that came with the note, or puts it away. */
  readonly onPhoto: (fileId: string) => void
  readonly onPhotoUndrawn: () => void
  readonly onPhotos: (photos: readonly File[]) => void
  readonly onPress: () => void
  readonly onClose: () => void
}

/**
 * "Goods without an order…": who brought it, what, how much. A name nobody wrote down yet is taken as it is, in the same box. Who may decide
 * says "it is ours" and it is in stock with one press; else it waits aside. View only.
 */
export function LooseWindow({ state, actions }: { readonly state: LooseState; readonly actions: LooseActions }) {
  const t = useStockWords()
  const { selectableCard } = useDsWords()
  const { choices } = state
  const held = choices ? looseHeld(state) : { key: 'reading' }
  const words = onlyWords(state)
  const ours = state.keep && !words
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      width={760}
      icon={PackagePlus}
      tone="yellow"
      title={t('loose.title')}
      subtitle={t(words ? 'loose.hintWords' : ours ? 'loose.hintKeep' : 'loose.hint')}
      closeHeld={state.busy ? t('busy') : null}
      act={{ words: t(words ? 'loose.write' : ours ? 'came.press' : 'loose.press'), icon: <Check size={14} aria-hidden />, onAct: actions.onPress, held: held ? t(held.key, held.params) : null, busy: state.busy }}
      more={<span className="fw-bn-foot">{t(words ? 'loose.wordsBack' : !ours ? 'loose.back' : choices?.may.takeBack ? 'came.backPossible' : 'came.backOther')}</span>}
    >
      <div className="fw-bn-stack">
        {state.problem ? (
          <Banner tone="danger" title={t(state.problem.key, state.problem.params)}>
            {state.problem.key === 'loose.noSite' && state.newSiteHref ? <Link href={state.newSiteHref}>{t('loose.noSiteAdd')}</Link> : null}
          </Banner>
        ) : null}
        {state.sites.length > 1 ? (
          <Field label={t('loose.site')}>
            <Select value={state.siteId} onChange={(event) => actions.onSite(event.target.value)}>
              {state.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {state.note ? <Banner tone="info" title={t(state.note.by ? 'loose.fromNoteBy' : 'loose.fromNote', { name: state.note.by ?? '' })}>{state.note.word || state.note.photos.length > 0 ? (
              <span className="fw-sn-photos">
                {state.note.word}
                {state.note.photos.map((photo, index) => (
                  <Button key={photo} size="sm" aria-pressed={state.shown?.id === photo} onClick={() => actions.onPhoto(photo)}>
                    <Camera size={14} aria-hidden /> {t('loose.paperPhoto', { number: index + 1 })}
                  </Button>
                ))}
              </span>
            ) : null}</Banner> : null}
        {state.note && state.shown?.undrawn ? (
          <Banner tone="warning" title={t('loose.paperUndrawn')}>
            <a href={state.shown.url} target="_blank" rel="noreferrer">
              {t('loose.paperFile')}
            </a>
          </Banner>
        ) : state.note && state.shown ? (
          <img className="fw-sn-paper" src={state.shown.url} alt={t('loose.paperPhoto', { number: state.note.photos.indexOf(state.shown.id) + 1 })} onError={() => actions.onPhotoUndrawn()} />
        ) : null}
        {choices === null && !state.problem ? <Skeleton height={48} /> : null}
        <Who state={state} actions={actions} />
        <TheirOrders state={state} onOrder={actions.onOrder} />
        {state.lines.length > 0 ? (
          <ul className="fw-sn-loose">
            {state.lines.map((line) => (
              <Line key={line.key} line={line} choices={choices} keep={ours} onChange={(next) => actions.onLine(line.key, next)} />
            ))}
          </ul>
        ) : null}
        <What state={state} actions={actions} />
        <div className="fw-bn-two">
          <Field label={t('came.paper')} hint={t('came.paperHint')}>
            <Input value={state.paper} maxLength={60} placeholder={t('came.paperExample')} onChange={(event) => actions.onDraft({ paper: event.target.value })} />
          </Field>
          {choices?.may.photos ? (
            <Field label={t('came.paperPhoto')} hint={t('came.paperPhotoHint')}>
              <PhotoPick photos={state.photos} label={t('came.paperPhoto')} onChange={actions.onPhotos} />
            </Field>
          ) : null}
        </div>
        {choices?.may.keep && !words ? (
          <div className="fw-bn-two" role="radiogroup" aria-label={t('loose.whose')}>
            <SelectableCard labels={selectableCard} role="radio" title={t('loose.ours')} selected={state.keep} onSelect={() => actions.onDraft({ keep: true })}>
              {t('loose.oursHint')}
            </SelectableCard>
            <SelectableCard labels={selectableCard} role="radio" title={t('loose.aside')} selected={!state.keep} onSelect={() => actions.onDraft({ keep: false })}>
              {t('loose.asideHint')}
            </SelectableCard>
          </div>
        ) : null}
        {ours ? null : (
          <>
            <Field label={t('loose.note')}>
              <Input value={state.word} maxLength={500} onChange={(event) => actions.onDraft({ word: event.target.value })} />
            </Field>
            {choices && !words ? <p className="fw-bn-hint">{t('loose.waits', { place: choices.waitsAt?.name ?? t('wrong.holdPlace') })}</p> : null}
          </>
        )}
      </div>
    </WindowShell>
  )
}

const NEW = 'new'

function Who({ state, actions }: { readonly state: LooseState; readonly actions: LooseActions }) {
  const t = useStockWords()
  const { choices, supplier, supplierQ } = state
  if (supplier) {
    return (
      <Field label={t('loose.who')} hint={supplier.id === null ? t(choices?.may.newSupplier ? 'loose.newSupplierHint' : 'loose.asItIs') : undefined}>
        <span className="fw-sn-photo">
          <b>{supplier.name}</b>
          {supplier.id === null ? <Tag tone="info">{t('loose.isNew')}</Tag> : null}
          <Button size="sm" variant="quiet" aria-label={t('loose.another')} onClick={() => actions.onFindSupplier('')}>
            <X size={12} aria-hidden />
          </Button>
        </span>
      </Field>
    )
  }
  const known = choices?.suppliers ?? []
  const offer = choices !== null && isNewName(supplierQ, known)
  const items: SuggestItem[] = known.map((entry) => ({ id: entry.id, name: entry.name, desc: entry.code, onSelect: () => actions.onSupplier(entry) }))
  if (offer) items.push({ id: NEW, name: <NewName name={supplierQ} />, desc: t('loose.newSupplierDesc'), onSelect: () => actions.onSupplier({ id: null, name: plain(supplierQ) }) })
  return (
    <Field label={t('loose.who')}>
      <SuggestField
        value={supplierQ}
        onChange={actions.onFindSupplier}
        open={state.asking === 'supplier' && state.answered}
        items={items}
        note={items.length === 0 ? t('loose.nobody') : undefined}
        ariaLabel={t('loose.who')}
        placeholder={t('loose.whoType')}
        onEnter={(typed) => {
          const same = known.find((entry) => sameName(entry.name, typed))
          if (same) actions.onSupplier(same)
          else if (state.answered && offer) actions.onSupplier({ id: null, name: plain(typed) })
        }}
      />
    </Field>
  )
}

function What({ state, actions }: { readonly state: LooseState; readonly actions: LooseActions }) {
  const t = useStockWords()
  const { choices, itemQ } = state
  if (state.lines.length >= LOOSE_LIMITS.lines) return <p className="fw-bn-hint">{t('loose.full', { count: LOOSE_LIMITS.lines })}</p>
  const known = choices?.items ?? []
  const typedAlready = state.lines.filter((line) => line.item === null)
  const offer = choices !== null && isNewName(itemQ, [...known, ...typedAlready])
  const items: SuggestItem[] = known.map((item) => ({ id: item.id, name: item.name, desc: item.code, onSelect: () => actions.onItem(item) }))
  if (offer) items.push({ id: NEW, name: <NewName name={itemQ} />, desc: t('loose.newItemDesc'), onSelect: () => actions.onNewItem(itemQ) })
  return (
    <Field label={t(state.lines.length === 0 ? 'loose.what' : 'loose.whatMore')}>
      <SuggestField
        value={itemQ}
        onChange={actions.onFindItem}
        open={state.asking === 'item' && state.answered}
        items={items}
        note={items.length === 0 ? t('loose.nothing') : undefined}
        ariaLabel={t('loose.what')}
        placeholder={t('loose.whatType')}
        onEnter={(typed) => {
          const same = known.find((item) => sameName(item.name, typed))
          if (same) actions.onItem(same)
          else if (state.answered && offer) actions.onNewItem(typed)
        }}
      />
    </Field>
  )
}

/** An order of theirs still waits here: said before anything is typed, with its own window one press away. */
function TheirOrders({ state, onOrder }: { readonly state: LooseState; readonly onOrder: (purchaseOrderId: string) => void }) {
  const t = useStockWords()
  /** The order asked for while something is typed already: said once more before the typed things are left. */
  const [leaving, setLeaving] = useState<{ readonly id: string; readonly number: string } | null>(null)
  const orders = state.supplier?.openOrders ?? []
  const typed = state.lines.length > 0 || state.photos.length > 0 || state.paper.trim() !== '' || state.note !== null
  if (orders.length === 0) return null
  if (leaving && typed) {
    return (
      <Banner tone="warning" title={t('loose.leave', { number: leaving.number })}>
        <span className="fw-sn-photos">
          <Button size="sm" variant="primary" onClick={() => onOrder(leaving.id)}>
            {t('loose.leaveYes', { number: leaving.number })}
          </Button>
          <Button size="sm" onClick={() => setLeaving(null)}>
            {t('loose.leaveNo')}
          </Button>
        </span>
      </Banner>
    )
  }
  return (
    <Banner tone="info" title={t('loose.theirOrders', { count: orders.length, name: state.supplier!.name })}>
      <span className="fw-sn-photos">
        {orders.map((order) => (
          <Button key={order.id} size="sm" heldReason={state.busy ? t('busy') : null} onClick={() => (typed ? setLeaving(order) : onOrder(order.id))}>
            {t('loose.ofOrder', { number: order.number })}
          </Button>
        ))}
      </span>
    </Banner>
  )
}

const plain = (name: string): string => name.trim().replace(/\s+/g, ' ')
function NewName({ name }: { readonly name: string }) {
  const t = useStockWords()
  return (
    <>
      <Plus size={14} aria-hidden /> {t('loose.makeNew', { name: plain(name) })}
    </>
  )
}

/** One thing: what it is, how much, and where it goes when it is ours. */
function Line({ line, choices, keep, onChange }: { readonly line: LooseLine; readonly choices: LooseChoices | null; readonly keep: boolean; readonly onChange: (next: Partial<LooseLine> | null) => void }) {
  const t = useStockWords()
  const doubt = useDoubt()
  const locale = useLocale()
  const thing = line.name
  const leather = isLeather(line)
  const units: readonly Uom[] = line.item ? line.item.uoms : line.kind ? doorUnits(line.kind) : []
  const each = areasOf(line)
  const amount = amountOf(line)
  const usual = choices ? choices.places.find((place) => place.id === usualPlace(line, choices)) : undefined
  return (
    <li className="fw-sn-thing">
      <span className="fw-sn-what">
        <KindTile kind={line.item?.kind ?? line.kind ?? ''} />
        <span>
          <b>{thing}</b> {line.item ? null : <Tag tone="info">{t('loose.isNew')}</Tag>}
        </span>
        <Button size="sm" variant="quiet" aria-label={t('loose.remove', { thing })} onClick={() => onChange(null)}>
          <X size={14} aria-hidden />
        </Button>
      </span>
      <div className="fw-sn-facts">
        {line.item ? null : (
          <Field label={t('loose.kind')}>
            <Select value={line.kind ?? ''} onChange={(event) => onChange(withKind(line, event.target.value as DoorKind))}>
              <option value="" disabled>
                {t('loose.choose')}
              </option>
              {DOOR_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`loose.kinds.${kind}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {line.item && line.item.colours.length > 0 ? (
          <Field label={t('loose.colour')}>
            <Select value={line.colourId} onChange={(event) => onChange({ colourId: event.target.value })}>
              <option value="" disabled>
                {t('loose.choose')}
              </option>
              {line.item.colours.map((colour) => (
                <option key={colour.id} value={colour.id}>
                  {colour.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {each === null ? (
          <Field label={t('loose.howMuch')} error={doubt(line.quantity)}>
            <Input inputMode="decimal" aria-label={t('came.howManyOf', { thing })} value={line.quantity} onChange={(event) => onChange({ quantity: event.target.value })} />
          </Field>
        ) : null}
        <Field label={t('loose.unit')}>
          <Select aria-label={t('loose.unitOf', { thing })} value={line.uom ?? ''} disabled={units.length === 0} onChange={(event) => onChange({ uom: event.target.value as Uom })}>
            {units.length === 0 ? <option value="">{t('loose.choose')}</option> : null}
            {units.map((uom) => (
              <option key={uom} value={uom}>
                {t(`uom.${uom}`)}
              </option>
            ))}
          </Select>
        </Field>
        {leather && each === null ? (
          <Field label={t('leather.sumHides')}>
            <Input inputMode="numeric" value={line.hides} onChange={(event) => onChange({ hides: event.target.value })} />
          </Field>
        ) : null}
        {keep && choices && choices.places.length > 0 ? (
          <Field label={t('loose.place')}>
            <Select aria-label={t('came.placeOf', { thing })} value={line.placeId ?? ''} onChange={(event) => onChange({ placeId: event.target.value || null })}>
              <option value="">{usual ? usual.name : t('came.place.DOCK')}</option>
              {choices.places
                .filter((place) => place.id !== usual?.id)
                .map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.name}
                  </option>
                ))}
            </Select>
          </Field>
        ) : null}
      </div>
      {leather && each !== null ? (
        <Field
          label={t('loose.areas', { uom: line.uom ? t(`uom.${line.uom}`) : '' })}
          hint={amount.quantity ? t('loose.areasSum', { hides: t('hides', { count: amount.hides ?? 0 }), quantity: quantity(amount.quantity, locale), uom: t(`uom.${line.uom}`) }) : t('loose.areasHint')}
        >
          <Input inputMode="text" value={line.areas ?? ''} placeholder="44,5  43  45,2" onChange={(event) => onChange({ areas: event.target.value })} />
        </Field>
      ) : null}
      {leather && keep ? (
        <p className="fw-bn-hint">
          {each === null ? t('loose.shares') : null}{' '}
          <Button size="sm" variant="link" onClick={() => onChange(each === null ? { areas: '' } : { areas: null })}>
            {t(each === null ? 'loose.eachHide' : 'loose.onlySum')}
          </Button>
        </p>
      ) : null}
      {leather && keep ? <p className="fw-bn-hint">{t('loose.waitsTest')}</p> : null}
    </li>
  )
}
