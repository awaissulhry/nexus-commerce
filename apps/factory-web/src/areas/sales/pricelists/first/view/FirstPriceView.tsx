'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Tag as TagIcon } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, RadioCard, Skeleton } from '@nexus/ui/primitives'
import { Combobox } from '../../../../../lib/i18n/ds-parts'
import { formatDate, formatMoney } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { elsewhereOf, everyoneWords, heldOf, nothingLeft, placeNow, priceOf, type FirstPriceModel, type Whose } from '../model'
import { useFirstPriceWords } from '../words'
import '../first-price.css'

export interface FirstPriceActions {
  readonly onClose?: () => void
  readonly onProduct?: (id: string) => void
  readonly onTyped?: (text: string) => void
  readonly onWhose?: (whose: Whose) => void
  readonly onCustomer?: (id: string) => void
  readonly onFindCustomer?: (text: string) => void
  readonly onSave?: () => void
  readonly onAgain?: () => void
  /** The page under the window makes a whole price list itself; absent: a link to the page that does. */
  readonly onWhole?: () => void
}

/**
 * "What does it cost?": one product, one price, for every customer or for one, and Save. It counts at once; where it is kept is made behind it,
 * and the whole price list is one press away for who wants it. It fetches nothing.
 */
export function FirstPriceView({ model, actions = {} }: { readonly model: FirstPriceModel; readonly actions?: FirstPriceActions }) {
  const p = useFirstPriceWords()
  const locale = useLocale()
  const { answer, product } = model
  const held = heldOf(model)
  const place = placeNow(model)
  const currency = answer?.currency ?? 'EUR'
  const name = product?.name ?? ''
  const customer = model.customer?.name ?? ''
  const none = nothingLeft(model)
  const options = product && !model.products.some((row) => row.id === product.id) ? [product, ...model.products] : model.products
  const typedWrong = model.typed.trim() !== '' && priceOf(model.typed) === null
  const no = place?.no ?? null
  const elsewhere = no && place ? elsewhereOf(no, place, model.prefix) : null
  const words = no === 'PRICED' && place?.price == null ? 'no.PRICED_SOME' : `no.${no}`
  const oneOnly = answer !== null && !answer.may.everyone
  const whole = actions.onWhole ? (
    <Button size="sm" variant="ghost" onClick={actions.onWhole}>
      {p('whole')}
    </Button>
  ) : (
    <Link className="nds-btn sm ghost" href={`${model.prefix}/sales/price-lists?new=1`}>
      {p('whole')}
    </Link>
  )
  return (
    <WindowShell
      open
      icon={TagIcon}
      tone="emerald"
      title={product ? p('title', { product: name }) : p('titleNone')}
      subtitle={product ? [product.code, answer?.company.name].filter(Boolean).join(' · ') : answer?.company.name}
      onClose={() => actions.onClose?.()}
      closeHeld={model.busy ? p('held.busy') : null}
      more={whole}
      act={none || model.reading === 'failed' ? null : { words: p('save'), held: held ? p(held) : null, busy: model.busy, onAct: () => actions.onSave?.() }}
    >
      <div className="fw-fp">
        {model.problem ? <Banner tone="danger" title={p(model.problem)} /> : null}
        {model.reading === 'failed' ? (
          <Banner tone="danger" title={p('problem.read')}>
            <Button size="sm" onClick={() => actions.onAgain?.()}>
              {p('again')}
            </Button>
          </Banner>
        ) : answer === null ? (
          <Skeleton height={160} />
        ) : (
          <>
            <div className="fw-fp-whose" role="radiogroup" aria-label={p('whose')}>
              <RadioCard
                name="fp-whose"
                title={p('everyone.title')}
                description={p(oneOnly ? 'everyone.notYours' : everyoneWords(answer), { count: answer.notReached })}
                checked={model.whose === 'everyone'}
                selected={model.whose === 'everyone'}
                disabled={oneOnly}
                onChange={() => actions.onWhose?.('everyone')}
              />
              {answer.may.customer ? <RadioCard name="fp-whose" title={p('one.title')} description={p('one.words')} checked={model.whose === 'one'} selected={model.whose === 'one'} onChange={() => actions.onWhose?.('one')} /> : null}
            </div>
            {model.whose === 'one' ? (
              <div onInput={(event) => actions.onFindCustomer?.((event.target as HTMLInputElement).value)}>
                <Labelled id="fp-customer" label={p('one.pick')}>
                  <Combobox className="fw-fp-pick" labelledBy="fp-customer" options={model.customers.map((row) => ({ value: row.id, label: row.name }))} value={model.customer?.id ?? ''} placeholder={p('one.find')} onChange={(id) => actions.onCustomer?.(id)} />
                </Labelled>
              </div>
            ) : null}
            {none ? (
              <Banner tone="success" title={p(model.whose === 'one' ? 'noneOne' : 'none', { customer })} />
            ) : (
              <>
                {model.picks && (model.whose === 'everyone' || model.customer !== null) ? (
                  <Labelled id="fp-product" label={p('product')}>
                    <Combobox className="fw-fp-pick" labelledBy="fp-product" options={options.map((row) => ({ value: row.id, label: `${row.name} · ${row.code}` }))} value={product?.id ?? ''} placeholder={p('productPick')} onChange={(id) => actions.onProduct?.(id)} />
                  </Labelled>
                ) : null}
                <Field label={p('price', { currency })} error={typedWrong ? p('held.unclear') : undefined}>
                  <Input className="fw-fp-price" inputMode="decimal" autoFocus={!model.picks || product !== null} placeholder={p('example')} value={model.typed} onChange={(event) => actions.onTyped?.(event.target.value)} />
                </Field>
              </>
            )}
            {no ? (
              <Banner tone="info" title={p(words, { customer, price: place?.price == null ? '' : formatMoney(Number(place.price), currency, locale) })}>
                {elsewhere ? (
                  <Link className="nds-btn sm" href={elsewhere.href}>
                    {p(elsewhere.words)}
                  </Link>
                ) : null}
              </Banner>
            ) : product !== null && place !== null ? (
              <>
                {answer.closes ? <Banner tone="warning" title={p('closes', { count: answer.closes })} /> : null}
                <p className="fw-fp-note">{place.until ? p('until', { date: formatDate(place.until, { locale }) }) : p('atOnce')}</p>
              </>
            ) : null}
          </>
        )}
      </div>
    </WindowShell>
  )
}

/** A label over a typeahead, which names its own input by the label's id. */
function Labelled({ id, label, children }: { readonly id: string; readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="fw-fp-field">
      <span id={id} className="nds-field-lbl">
        {label}
      </span>
      {children}
    </div>
  )
}
