'use client'

import type { ReactNode } from 'react'
import { ArrowLeftRight, Check, Image as ImageIcon, ImageOff, Minus, Plus, Search, ShieldCheck, Shirt } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, RadioCard, Select, Skeleton } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { UsualSizes } from '../../../../../lib/usual-sizes/UsualSizes'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { storeUrl } from '../../../../../record-panels/store'
import type { TypeChip } from '../../list/list-model'
import type { Design, LikeProduct, Offer } from '../api'
import { certificateOf, designOf, footOf, NEW_NS, partRows, productOf, shownWider, sizingOf, TO_MEASURE, WAYS, withPart, withProduct, withWay, type NewForm, type PartRow, type SizeList, type Way } from '../model'
import '../new-product.css'

export interface NewProductModel {
  readonly form: NewForm
  /** What the window offers; null: it is being read. */
  readonly offer: Offer | null
  readonly find: string
  /** DESIGN: the product it is like is being chosen again ("Another…"). */
  readonly choosing: boolean
  readonly kinds: readonly TypeChip[]
  /** The customers it can be for; null: the person may not list them (then only "all customers", and the source's own). */
  readonly customers: readonly { readonly id: string; readonly name: string }[] | null
  /** EMPTY: the factory's size lists; null: they are being read. */
  readonly lists: readonly SizeList[] | null
  /** EMPTY: its kinds or its size lists are on their way: the button shows that it works, a press would find nothing to make it with. */
  readonly reading?: boolean
  readonly busy: boolean
  /** Why "Make it" waits, in words; said when it is pressed, at its own field. */
  readonly held: string | null
  readonly heldAt: 'NAME' | 'KIND' | 'PROTECTS'
  readonly tried: boolean
  readonly problem: string | null
  /** The problem is a "no" this person may not say: the product can be made without the answer. */
  readonly later?: boolean
}
export interface NewProductActions {
  readonly onForm: (form: NewForm) => void
  readonly onFind: (find: string) => void
  readonly onChoosing: (on: boolean) => void
  readonly onMake: () => void
  readonly onLater?: () => void
  /** The size lists were made: read them. */
  readonly onLists?: () => void
  readonly onClose: () => void
}

const WAY_ICON: Readonly<Record<Way, ReactNode>> = { LIKE: <ArrowLeftRight size={16} />, DESIGN: <ImageIcon size={16} />, EMPTY: <Plus size={16} /> }

/** Products › "A new product": like one we make (picked, named, made), from a customer's design, or empty. One press makes it and puts it into use. */
export function NewProductWindow({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const { form, offer } = model
  const waiting = offer?.designs.length ?? 0
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      icon={Shirt}
      tone="pink"
      width={980}
      title={t('title')}
      subtitle={form.way === 'DESIGN' && offer ? t('waiting', { count: waiting }) : t('line')}
      closeHeld={model.busy ? t('busy') : null}
      more={<span className="fw-np-foot">{footOf(form, offer, t)}</span>}
      act={{ words: t('make'), onAct: actions.onMake, busy: model.busy || model.reading === true, icon: <Check size={14} /> }}
    >
      <div className="fw-np">
        <div className="fw-np-ways" role="radiogroup" aria-label={t('ways')}>
          {WAYS.map((way) => (
            <RadioCard key={way} name="fw-np-way" checked={form.way === way} selected={form.way === way} leading={<span className="fw-np-way-i" aria-hidden>{WAY_ICON[way]}</span>} markAt="end" title={t(`way.${way}`)} description={t(`wayLine.${way}`)} onChange={() => actions.onForm(withWay(form, way, offer))} />
          ))}
        </div>
        {model.problem ? <Banner tone={model.later ? 'warning' : 'danger'} title={model.problem} action={model.later && actions.onLater ? <Button size="sm" onClick={actions.onLater}>{t('protects.later')}</Button> : undefined} /> : null}
        {model.tried && model.held && form.way === 'DESIGN' ? <Banner tone="warning" title={model.held} /> : null}
        {form.way === 'LIKE' ? <LikeWay model={model} actions={actions} /> : form.way === 'DESIGN' ? <DesignWay model={model} actions={actions} /> : <EmptyWay model={model} actions={actions} />}
      </div>
    </WindowShell>
  )
}

function Picture({ of }: { readonly of: Pick<LikeProduct | Design, 'picture'> }) {
  const src = of.picture?.src
  return src ? <img className="fw-np-pic" src={src.startsWith('data:image/') ? src : storeUrl(src)} alt="" loading="lazy" decoding="async" /> : <span className="fw-np-pic is-none"><ImageOff size={18} aria-hidden /></span>
}

/** The products to be like: a search and the ones ordered last first. One press picks. */
function Picker({ model, actions, onPicked }: { readonly model: NewProductModel; readonly actions: NewProductActions; readonly onPicked?: () => void }) {
  const t = useT(NEW_NS)
  const locale = useLocale()
  const products = model.offer?.products ?? null
  return (
    <div className="fw-np-picker">
      <Input leadingIcon={<Search size={14} />} value={model.find} maxLength={100} placeholder={t('find')} aria-label={t('find')} onChange={(event) => actions.onFind(event.target.value)} />
      {products === null ? (
        <div className="fw-np-tiles" aria-busy="true">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} height={116} />)}</div>
      ) : products.length === 0 ? (
        <EmptyState title={t(model.find.trim() ? 'none.find' : 'none.products')} description={model.find.trim() ? undefined : t('none.productsLine')} />
      ) : (
        <div className="fw-np-tiles" role="group" aria-label={t('products')}>
          {products.map((product) => (
            <button key={product.id} type="button" className="fw-np-tile" aria-pressed={model.form.fromId === product.id} onClick={() => {
              actions.onForm(withProduct(model.form, product))
              onPicked?.()
            }}>
              <Picture of={product} />
              <b>{product.name}</b>
              <span className="fw-np-sub">{[product.customer?.name, product.ordered ? t('ordered', { day: formatDate(`${product.ordered}T12:00:00Z`, { locale }) }) : null].filter(Boolean).join(' · ') || product.code}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function NameField({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  return (
    <Field label={t('name')} error={model.tried && model.held && model.heldAt === 'NAME' ? model.held : undefined}>
      <Input value={model.form.name} maxLength={200} autoFocus placeholder={t('namePlaceholder')} onChange={(event) => actions.onForm({ ...model.form, name: event.target.value })} />
    </Field>
  )
}

/** For whom, and which kind: both follow the product it is like until the person says otherwise. */
function WhoAndKind({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const { form } = model
  const own = productOf(model.offer, form)?.customer ?? null
  const named = [form.them, own].filter((one): one is { id: string; name: string } => !!one)
  const customers = [...named.filter((one, index) => named.findIndex((other) => other.id === one.id) === index && !(model.customers ?? []).some((other) => other.id === one.id)), ...(model.customers ?? [])]
  return (
    <div className="fw-np-two">
      <Field label={t('for')}>
        <Select value={form.brandPartyId ?? ''} onChange={(event) => actions.onForm({ ...form, brandPartyId: event.target.value || null })}>
          <option value="">{t('forAll')}</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.name}
            </option>
          ))}
        </Select>
      </Field>
      {model.kinds.length > 0 ? (
        <Field label={t('kind')} error={model.tried && model.held && model.heldAt === 'KIND' ? model.held : undefined}>
          <Select value={form.kindId ?? ''} onChange={(event) => actions.onForm({ ...form, kindId: event.target.value || null })}>
            {form.kindId === null ? <option value="">{t('kindPick')}</option> : null}
            {model.kinds.map((kind) => (
              <option key={kind.id} value={kind.id}>
                {kind.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </div>
  )
}

function Part({ row, model, actions }: { readonly row: PartRow; readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const comes = row.key === 'SIZES' ? row.has : row.ticked === true
  const body = (
    <>
      <span className={comes ? 'fw-np-mark is-on' : 'fw-np-mark'} aria-hidden>{comes ? <Check size={14} /> : <Minus size={14} />}</span>
      <span className="fw-np-part-t">
        <b>{t(`partName.${row.key}`)}</b>
        <span className="fw-np-sub">{row.words}</span>
      </span>
    </>
  )
  // The sizes always come along, and what the source does not have cannot: no box that does nothing.
  if (row.key === 'SIZES' || row.ticked === null) return <div className="fw-np-part">{body}</div>
  const part = row.key
  return (
    <label className="fw-np-part is-press">
      {body}
      <Checkbox checked={row.ticked} aria-label={t(`partName.${part}`)} onChange={(event) => actions.onForm(withPart(model.form, part, event.target.checked))} />
    </label>
  )
}

/** What the law asks, said here and not only at the print. Off until a person who may say it does. */
function Certificate({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const { form } = model
  const product = productOf(model.offer, form)
  const kind = certificateOf(product, model.offer)
  if (kind === null || !product) return null
  const words = (
    <>
      <ShieldCheck size={16} aria-hidden />
      <span className="fw-np-part-t">
        <b>{t(`certificate.${kind}`, { name: product.name })}</b>
        <span className="fw-np-sub">{t(`certificateLine.${kind}`)}</span>
      </span>
    </>
  )
  if (kind === 'NONE') return <div className="fw-np-law">{words}</div>
  return (
    <label className="fw-np-law is-press">
      {words}
      {kind === 'SAY' ? (
        <Checkbox checked={form.certificate} aria-label={t('certificate.SAY')} onChange={(event) => actions.onForm({ ...form, certificate: event.target.checked })} />
      ) : (
        <Checkbox checked={form.askCertificate} aria-label={t('certificate.ASK')} onChange={(event) => actions.onForm({ ...form, askCertificate: event.target.checked })} />
      )}
    </label>
  )
}

function LikeWay({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const product = productOf(model.offer, model.form)
  const wider = shownWider(product, model.form)
  return (
    <div className="fw-np-cols">
      <Picker model={model} actions={actions} />
      <div className="fw-np-side">
        <NameField model={model} actions={actions} />
        <WhoAndKind model={model} actions={actions} />
        {wider ? <Banner tone="warning" title={t(model.form.brandPartyId === null ? 'wider.all' : 'wider.other', { name: wider })} /> : null}
        {product ? (
          <div className="fw-np-along">
            <h3 className="fw-np-h">{t('along', { name: product.name })}</h3>
            <div className="fw-np-two">
              {partRows(product, model.form, t).map((row) => (
                <Part key={row.key} row={row} model={model} actions={actions} />
              ))}
            </div>
            <Certificate model={model} actions={actions} />
          </div>
        ) : (
          <p className="fw-np-hint">{t('pickFirst')}</p>
        )}
      </div>
    </div>
  )
}

function DesignWay({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const locale = useLocale()
  const { offer, form } = model
  if (offer === null) return <Skeleton height={160} />
  if (offer.designs.length === 0) return <EmptyState title={t('none.designs')} description={t('none.designsLine')} />
  const product = productOf(offer, form)
  return (
    <div className="fw-np-design">
      <h3 className="fw-np-h">{t('which')}</h3>
      <div className="fw-np-rows" role="radiogroup" aria-label={t('which')}>
        {offer.designs.map((design) => (
          <RadioCard
            key={design.id}
            name="fw-np-design"
            checked={form.designId === design.id}
            selected={form.designId === design.id}
            leading={<Picture of={design} />}
            markAt="end"
            title={design.name}
            description={[design.customer?.name, design.order ? t('fromOrder', { number: design.order.number }) : t('fromPortal', { day: formatDate(`${design.madeOn}T12:00:00Z`, { locale }) }), design.files > 0 ? t('files', { count: design.files }) : null].filter(Boolean).join(' · ')}
            onChange={() => actions.onForm({ ...form, designId: design.id, fromId: null, certificate: false })}
          />
        ))}
      </div>
      <h3 className="fw-np-h">{t('makeLike')}</h3>
      {product && !model.choosing ? (
        <div className="fw-np-guess">
          <Picture of={product} />
          <span className="fw-np-part-t">
            <b>{product.name}</b>
            <span className="fw-np-sub">{[t(product.parts.label ? 'fromIt' : 'fromItNoLabel'), offer.guess === product.id ? t('guess') : null].filter(Boolean).join(' · ')}</span>
          </span>
          <Button size="sm" variant="link" onClick={() => actions.onChoosing(true)}>{t('another')}</Button>
        </div>
      ) : (
        <>
          {!product && !model.choosing ? <p className="fw-np-hint">{t('noGuess')}</p> : null}
          <Picker model={model} actions={actions} onPicked={() => actions.onChoosing(false)} />
        </>
      )}
      <Certificate model={model} actions={actions} />
      {designOf(offer, form) === null ? <p className="fw-np-hint">{t('held.design')}</p> : null}
    </div>
  )
}

function EmptyWay({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  return (
    <div className="fw-np-side">
      <NameField model={model} actions={actions} />
      <WhoAndKind model={model} actions={actions} />
      <Protects model={model} actions={actions} />
      <SizesAndColours model={model} actions={actions} />
      {model.lists && !model.lists.some((list) => list.codes.length > 1) && actions.onLists ? <UsualSizes none onMade={actions.onLists} /> : null}
    </div>
  )
}

/** "Does it protect the rider?": the law asks a certificate of what does. No answer stands there before the person gives it. */
function Protects({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const { form } = model
  const wrong = model.tried && model.heldAt === 'PROTECTS' ? model.held : null
  return (
    <fieldset className="fw-np-protects">
      <legend>{t('protects.ask')}</legend>
      <div className="fw-np-two">
        {([true, false] as const).map((answer) => (
          <RadioCard key={String(answer)} name="fw-np-protects" checked={form.protects === answer} selected={form.protects === answer} markAt="end" title={t(answer ? 'protects.yes' : 'protects.no')} description={t(answer ? 'protects.yesLine' : 'protects.noLine')} onChange={() => actions.onForm({ ...form, protects: answer })} />
        ))}
      </div>
      {wrong ? (
        <p className="fw-np-wrong" role="alert">
          {wrong}
        </p>
      ) : null}
    </fieldset>
  )
}

/** In which sizes, and in which colours: what the fields show is what the product gets. Both can be changed later on its page. */
function SizesAndColours({ model, actions }: { readonly model: NewProductModel; readonly actions: NewProductActions }) {
  const t = useT(NEW_NS)
  const { form, lists } = model
  const words = (list: SizeList): string => (list.codes.length > 1 ? t('sizeList', { from: list.codes[0]!, to: list.codes.at(-1)! }) : list.name)
  return (
    <div className="fw-np-two">
      <Field label={t('sizes')}>
        <Select value={form.sizing === TO_MEASURE ? TO_MEASURE : (sizingOf(form, lists ?? [])?.sizeScaleId ?? '')} disabled={lists === null || lists.length === 0} onChange={(event) => actions.onForm({ ...form, sizing: event.target.value })}>
          {(lists ?? []).map((list) => (
            <option key={list.id} value={list.id}>
              {words(list)}
            </option>
          ))}
          {lists && lists.length > 0 ? <option value={TO_MEASURE}>{t('toMeasure')}</option> : null}
        </Select>
      </Field>
      <Field label={t('colours')}>
        <Input value={form.colours} maxLength={400} placeholder={t('coloursPlaceholder')} onChange={(event) => actions.onForm({ ...form, colours: event.target.value })} />
      </Field>
    </div>
  )
}
