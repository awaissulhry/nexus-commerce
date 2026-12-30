'use client'

import Link from 'next/link'
import { useRef, type KeyboardEvent } from 'react'
import { Check, ListPlus, MapPin, PackageCheck, Plus, X } from 'lucide-react'
import { Banner, Disclosure, Field } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, Checkbox, Input, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import type { DeliveryTell } from '@nexus/factory-domain/inventory/deliveries/came'
import { Textarea, useDsWords } from '../../../../../lib/i18n/ds-parts'
import { useLocale } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { quantity } from '../../../../_shared/buying/model'
import type { DeliveryFacts, DueLine } from '../api'
import { cameHeld, hidesCame, nameOf, newHide, oddHideOf, placeSaid, stateOf, supplierReads, troubleOf, wrongArea, wrongHides, type CameDraft, type CameLineDraft, type HideDraft, type LeatherWay, type Phrase } from '../model'
import { readTwoWays } from '../../../../../lib/typed-quantity'
import { KindTile } from '../../view/KindTile'
import { useStockWords } from '../../words'
import { cannotGo } from '../photos'
import { PhotoPick } from './PhotoPick'
import { useDoubt } from '../../../../../lib/use-doubt'
import { Doubt } from '../../../../../lib/doubt/Doubt'
import { counted, wordFor } from '@nexus/factory-domain/product/units/words'
import '../../../../purchasing/buying/buying-now.css'
import '../../stock-now.css'

export interface CameWindowModel {
  readonly facts: { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly value: DeliveryFacts }
  readonly draft: CameDraft | null
  /** Photos of what is not good (they go to the supplier), and of the delivery's own paper (they stay here). */
  readonly photos: readonly File[]
  readonly paperPhotos: readonly File[]
  readonly busy: boolean
  readonly problem: Phrase | null
  /** Where the company says how far a measure of leather may differ; null: this person may not open it. */
  readonly settingsHref?: string | null
}
export interface CameWindowActions {
  readonly onDraft: (next: Partial<CameDraft>) => void
  readonly onLine: (id: string, next: Partial<CameLineDraft>) => void
  /** Opens "Not good…" for a line, or for one hide of it. */
  readonly onNotGood: (lineId: string, hideKey: string | null) => void
  readonly onListText: (lineId: string, text: string) => void
  readonly onPhotos: (photos: readonly File[]) => void
  readonly onPaperPhotos: (photos: readonly File[]) => void
  readonly onPress: () => void
  readonly onRetry: () => void
  readonly onClose: () => void
}

/**
 * "It came": the order's things with their numbers filled in and the place each goes to. The person changes only what is different; what is
 * wrong is said in the same window, with the text the supplier gets. View only.
 */
export function CameWindow({ model, actions }: { readonly model: CameWindowModel; readonly actions: CameWindowActions }) {
  const t = useStockWords()
  const facts = model.facts.status === 'ready' ? model.facts.value : null
  const { draft } = model
  const held = facts && draft ? cameHeld(facts, draft) : { key: 'reading' }
  const subtitle = facts ? [t('deliveries.order', { number: facts.order.number }), t('things', { count: facts.lines.length }), facts.notice?.parcels ? t('came.boxes', { count: facts.notice.parcels }) : null].filter(Boolean).join(' · ') : undefined
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      width={760}
      icon={PackageCheck}
      tone="emerald"
      title={facts ? t('came.title', { supplier: facts.supplier.name }) : t('came.titleReading')}
      subtitle={subtitle}
      closeHeld={model.busy ? t('busy') : null}
      act={{ words: t('came.press'), icon: <Check size={14} aria-hidden />, onAct: actions.onPress, held: held ? t(held.key, held.params as Record<string, string>) : null, busy: model.busy }}
      more={<span className="fw-bn-foot">{facts ? t(facts.may.takeBack ? 'came.backPossible' : 'came.backOther') : ''}</span>}
    >
      {model.facts.status === 'error' ? (
        <Banner
          tone="danger"
          title={t('came.readFailed')}
          action={
            <Button size="sm" onClick={actions.onRetry}>
              {t('again')}
            </Button>
          }
        />
      ) : facts === null || draft === null ? (
        <div className="fw-bn-stack" aria-busy>
          <Skeleton height={28} />
          <Skeleton height={56} />
          <Skeleton height={56} />
        </div>
      ) : (
        <div className="fw-bn-stack">
          {model.problem ? <Banner tone="danger" title={t(model.problem.key, model.problem.params)} /> : null}
          <p className="fw-bn-hint">{t(facts.lines.every((line) => line.item.tracking === 'HIDE') ? 'came.filledHides' : 'came.filled')}</p>
          <Things settingsHref={model.settingsHref ?? null} facts={facts} draft={draft} actions={actions} />
          <div className="fw-bn-two">
            <Field label={t('came.paper')} hint={t('came.paperHint')}>
              <Input value={draft.paper} maxLength={60} placeholder={t('came.paperExample')} onChange={(event) => actions.onDraft({ paper: event.target.value })} />
            </Field>
            {facts.may.photos ? (
              <Field label={t('came.paperPhoto')} hint={t('came.paperPhotoHint')}>
                <PhotoPick photos={model.paperPhotos} label={t('came.paperPhoto')} onChange={actions.onPaperPhotos} />
              </Field>
            ) : null}
          </div>
          <Wrong model={model} facts={facts} draft={draft} actions={actions} />
        </div>
      )}
    </WindowShell>
  )
}

// ---- the things ----
function Things({ settingsHref, facts, draft, actions }: { readonly settingsHref: string | null; readonly facts: DeliveryFacts; readonly draft: CameDraft; readonly actions: CameWindowActions }) {
  const t = useStockWords()
  const locale = useLocale()
  return (
    <div className="fw-bn-box">
      <table className="fw-bn-table fw-bn-lines">
        <thead>
          <tr>
            <th scope="col">{t('came.col.what')}</th>
            <th scope="col" className="fw-bn-num">
              {t('came.col.due')}
            </th>
            <th scope="col" className="fw-bn-num">
              {t('came.col.came')}
            </th>
            <th scope="col" aria-label={t('acts')} />
          </tr>
        </thead>
        {facts.lines.map((line) => {
          const own = draft.lines.find((entry) => entry.id === line.purchaseOrderLineId)!
          const state = stateOf(line, own)
          const leather = line.item.tracking === 'HIDE'
          const thing = nameOf(line)
          return (
            <tbody key={line.purchaseOrderLineId}>
              <tr>
                <td>
                  <span className="fw-sn-what">
                    <KindTile kind={line.item.kind} />
                    <span>
                      <b>{thing}</b>
                      <PlacePick facts={facts} line={line} value={own.placeId} onChange={(placeId) => actions.onLine(own.id, { placeId })} />
                      {line.waitsTest ? <span className="fw-bn-hint">{t('came.waitsTest')}</span> : null}
                    </span>
                  </span>
                </td>
                <td className="fw-bn-num" data-label={t('came.col.due')}>
                  {counted(quantity(line.open, locale), t(`uom.${line.uom}`))}
                  {leather && line.hides ? <span className="fw-bn-hint">{t('came.about', { count: line.hides })}</span> : null}
                  {Number(line.cameBefore) > 0 ? <span className="fw-bn-hint">{t('came.before', { quantity: quantity(line.cameBefore, locale) })}</span> : null}
                </td>
                <td className="fw-bn-num" data-label={t('came.col.came')}>
                  {leather ? (
                    <b>
                      {state.came === null && hidesCame(own) === 0 ? (
                        '?'
                      ) : (
                        <>
                          {t('hides', { count: hidesCame(own) })}, {state.came === null ? '?' : quantity(state.came, locale)} {wordFor(state.came ?? 0, t(`uom.${line.uom}`))}
                        </>
                      )}
                    </b>
                  ) : (
                    <Input size="sm" inputMode="decimal" className="fw-sn-number" aria-label={t('came.howManyOf', { thing })} aria-invalid={state.came === null} value={own.came} onChange={(event) => actions.onLine(own.id, { came: event.target.value })} />
                  )}
                  {leather ? null : <Doubt text={own.came} />}
                  {!leather && own.came.trim() !== '' && readTwoWays(own.came) === null && state.came === null ? <WrongHere words={t('came.wrongNumber')} /> : null}
                </td>
                <td className="fw-bn-end">
                  {state.missing ? <Tag tone="warning">{t('came.missing', { quantity: quantity(state.missing, locale), uom: wordFor(quantity(state.missing, locale), t(`uom.${state.missingUom}`)) })}</Tag> : null}
                  {state.within ? (
                    <span className="fw-bn-hint">
                      {t('came.within', { quantity: quantity(state.within, locale), uom: wordFor(quantity(state.within, locale), t(`uom.${line.uom}`)), pct: quantity(line.underPct ?? '0', locale) })}{' '}
                      {line.toleranceFrom === 'LEATHER' && settingsHref ? <Link href={settingsHref}>{t('came.withinChange')}</Link> : null}
                    </span>
                  ) : null}
                  {leather ? null : own.notGood ? (
                    <Button size="sm" onClick={() => actions.onNotGood(own.id, null)}>
                      {t('came.badCount', { quantity: state.bad ? quantity(state.bad, locale) : '?' })}
                    </Button>
                  ) : state.came !== null && Number(state.came) > 0 ? (
                    <Button size="sm" onClick={() => actions.onNotGood(own.id, null)}>
                      {t('came.notGood')}
                    </Button>
                  ) : null}
                </td>
              </tr>
              {leather ? (
                <tr>
                  <td colSpan={4}>
                    <Leather facts={facts} line={line} own={own} actions={actions} />
                  </td>
                </tr>
              ) : null}
              {state.more ? (
                <tr>
                  <td colSpan={4}>
                    <Field label={t('came.more', { quantity: quantity(state.more, locale), uom: wordFor(quantity(state.more, locale), t(`uom.${line.uom}`)) })} hint={t('came.moreHint')}>
                      <Input value={own.moreReason} maxLength={300} placeholder={t('came.moreExample')} onChange={(event) => actions.onLine(own.id, { moreReason: event.target.value })} />
                    </Field>
                  </td>
                </tr>
              ) : null}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}

function PlacePick({ facts, line, value, onChange }: { readonly facts: DeliveryFacts; readonly line: DueLine; readonly value: string | null; readonly onChange: (placeId: string | null) => void }) {
  const t = useStockWords()
  const usual = line.place
  return (
    <span className="fw-sn-place">
      <MapPin size={12} aria-hidden />
      <Select size="sm" aria-label={t('came.placeOf', { thing: nameOf(line) })} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">{usual ? t(`came.place.${usual.why}`, { place: placeSaid(usual) }) : t('came.place.DOCK')}</option>
        {facts.places
          .filter((place) => place.id !== usual?.id)
          .map((place) => (
            <option key={place.id} value={place.id}>
              {placeSaid(place)}
            </option>
          ))}
      </Select>
    </span>
  )
}

const WAYS: readonly LeatherWay[] = ['EACH', 'LIST', 'SUM', 'NONE']

/** Leather: did it come? Each hide with its own number and area, their list read for you, only the sum, or none of it. */
function Leather({ facts, line, own, actions }: { readonly facts: DeliveryFacts; readonly line: DueLine; readonly own: CameLineDraft; readonly actions: CameWindowActions }) {
  const { selectableCard } = useDsWords()
  const t = useStockWords()
  const doubt = useDoubt()
  const locale = useLocale()
  const uom = t(`uom.${line.uom}`)
  const odd = oddHideOf(line, own)
  const list = useRef<HTMLUListElement>(null)
  /** Enter goes on to the next hide; after the last one it makes one. */
  const nextHide = (index: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    if (index === own.hides.length - 1) actions.onLine(own.id, { hides: [...own.hides, newHide()] })
    window.requestAnimationFrame(() => {
      const next = list.current?.querySelectorAll('li')[index + 1]
      next?.querySelector('input')?.focus()
      // All of the hide, with its quality: on a phone that stands under its area.
      next?.scrollIntoView({ block: 'nearest' })
    })
  }
  const set = (key: string, next: Partial<HideDraft>) => actions.onLine(own.id, { hides: own.hides.map((hide) => (hide.key === key ? { ...hide, ...next } : hide)) })
  return (
    <div className="fw-bn-stack fw-sn-leather">
      <b>{t('leather.did')}</b>
      <div className="fw-bn-three" role="radiogroup" aria-label={t('leather.did')}>
        {WAYS.map((way) => (
          <SelectableCard labels={selectableCard} key={way} role="radio" title={t(`leather.${way}`)} selected={own.way === way} onSelect={() => actions.onLine(own.id, { way })}>
            {t(`leather.${way}hint`, { uom })}
          </SelectableCard>
        ))}
      </div>
      {own.way === 'SUM' ? (
        <div className="fw-bn-two">
          <Field label={t('leather.sumArea', { uom })} error={doubt(own.sum.area) ?? (wrongArea(own.sum.area) ? t('leather.wrongArea', { uom }) : undefined)}>
            <Input inputMode="decimal" value={own.sum.area} onChange={(event) => actions.onLine(own.id, { sum: { ...own.sum, area: event.target.value } })} />
          </Field>
          <Field label={t('leather.sumHides')} hint={t('leather.sumHint')} error={wrongHides(own.sum.hides) ? t('leather.wrongHides') : undefined}>
            <Input inputMode="numeric" value={own.sum.hides} onChange={(event) => actions.onLine(own.id, { sum: { ...own.sum, hides: event.target.value } })} />
          </Field>
        </div>
      ) : null}
      {odd ? (
        <div className="fw-bn-stack" role="status">
          <span className="fw-bn-warn">{t('leather.odd', { area: quantity(odd.each, locale), uom })}</span>
          <Checkbox label={t('leather.oddYes')} checked={own.sure === odd.of} onChange={(event) => actions.onLine(own.id, { sure: event.target.checked ? odd.of : null })} />
        </div>
      ) : null}
      {own.way === 'LIST' ? (
        <Field label={t('leather.listLabel')} hint={t('leather.listHint')}>
          <ListRead onText={(text) => actions.onListText(own.id, text)} />
        </Field>
      ) : null}
      {own.way === 'EACH' || own.way === 'LIST' ? (
        <>
          <ul ref={list} className="fw-sn-hides" aria-label={t('leather.EACH')}>
            {own.hides.map((hide, index) => (
              <li key={hide.key}>
                <span className="fw-sn-no">{index + 1}</span>
                <Input size="sm" inputMode="decimal" suffix={uom} aria-label={t('leather.areaOf', { number: index + 1 })} aria-invalid={wrongArea(hide.area)} value={hide.area} onChange={(event) => set(hide.key, { area: event.target.value })} onKeyDown={nextHide(index)} />
                <Input size="sm" aria-label={t('leather.theirNumberOf', { number: index + 1 })} placeholder={t('leather.theirNumber')} value={hide.supplierCode} maxLength={60} onChange={(event) => set(hide.key, { supplierCode: event.target.value })} onKeyDown={nextHide(index)} />
                {facts.grades.length > 0 ? (
                  <span className="fw-sn-grades" role="radiogroup" aria-label={t('leather.gradeOf', { number: index + 1 })}>
                    {facts.grades.slice(0, 5).map((grade) => (
                      <Button key={grade} size="sm" role="radio" aria-checked={hide.grade === grade} active={hide.grade === grade} onClick={() => set(hide.key, { grade: hide.grade === grade ? null : grade })}>
                        {grade}
                      </Button>
                    ))}
                  </span>
                ) : null}
                <Button size="sm" active={hide.notGood !== null} tone="warning" heldReason={hide.area.trim() === '' ? t('leather.areaFirst') : null} onClick={() => actions.onNotGood(own.id, hide.key)}>
                  {t(hide.notGood ? 'came.isBad' : 'came.notGood')}
                </Button>
                <Button size="sm" variant="quiet" aria-label={t('leather.remove', { number: index + 1 })} onClick={() => actions.onLine(own.id, { hides: own.hides.filter((entry) => entry.key !== hide.key) })}>
                  <X size={14} aria-hidden />
                </Button>
                <Doubt text={hide.area} />
                {wrongArea(hide.area) ? <WrongHere words={t('leather.wrongArea', { uom })} /> : null}
              </li>
            ))}
          </ul>
          <div>
            <Button size="sm" variant="link" onClick={() => actions.onLine(own.id, { hides: [...own.hides, newHide()] })}>
              <Plus size={14} aria-hidden /> {t('leather.another')}
            </Button>
          </div>
        </>
      ) : null}
      {own.way === 'NONE' ? null : (
        <Field label={t('leather.lot')} hint={line.oneDyeBatch ? t('leather.oneBatch') : undefined}>
          <Input value={own.theirLot} maxLength={60} onChange={(event) => actions.onLine(own.id, { theirLot: event.target.value })} />
        </Field>
      )}
    </div>
  )
}

/** Their list as a text file or pasted lines; read in the page, looked at before the press. */
function ListRead({ onText }: { readonly onText: (text: string) => void }) {
  const t = useStockWords()
  return (
    <div className="fw-bn-stack">
      <Textarea rows={4} placeholder={t('leather.listExample')} aria-label={t('leather.listLabel')} onChange={(event) => onText(event.target.value)} />
      <label className="fw-sn-file">
        <ListPlus size={14} aria-hidden /> {t('leather.listFile')}
        <input
          type="file"
          accept=".csv,.txt,.tsv,text/plain,text/csv"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void file.text().then(onText)
          }}
        />
      </label>
    </div>
  )
}

// ---- what is wrong ----
const TELLS: readonly DeliveryTell[] = ['MAIL', 'OUTSIDE', 'LATER']

function Wrong({ model, facts, draft, actions }: { readonly model: CameWindowModel; readonly facts: DeliveryFacts; readonly draft: CameDraft; readonly actions: CameWindowActions }) {
  const { selectableCard } = useDsWords()
  const t = useStockWords()
  const locale = useLocale()
  const trouble = troubleOf(facts, draft)
  const says = [
    ...trouble.notGood.map((line) => t('wrong.bad', { quantity: quantity(line.quantity, locale), uom: wordFor(quantity(line.quantity, locale), t(`uom.${line.uom}`)), thing: [line.name, line.colour].filter(Boolean).join(', '), place: facts.holdPlace ?? t('wrong.holdPlace') })),
    ...trouble.missing.map((line) => t('wrong.missing', { quantity: quantity(line.quantity, locale), uom: wordFor(quantity(line.quantity, locale), t(`uom.${line.uom}`)), thing: [line.name, line.colour].filter(Boolean).join(', ') })),
  ]
  if (says.length === 0) return null
  const reads = supplierReads(facts, draft)
  return (
    <section className="fw-sn-wrong" aria-label={t('wrong.title')}>
      <Banner tone="warning" title={says.length === 1 ? says[0]! : t('wrong.title')}>
        {says.length > 1 ? (
          <ul className="fw-sn-list">
            {says.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        {trouble.missing.length > 0 ? <p className="fw-bn-hint">{t('wrong.stays')}</p> : null}
      </Banner>
      {facts.may.tell ? (
        <>
          <div className="fw-bn-three" role="radiogroup" aria-label={t('wrong.tell')}>
            {TELLS.map((tell) => (
              <SelectableCard labels={selectableCard} key={tell} role="radio" title={t(`wrong.${tell}`, { supplier: facts.supplier.name })} selected={draft.tell === tell} heldReason={tell === 'MAIL' && !facts.mail.ready ? t(`wrong.why.${facts.mail.why ?? 'NO_MAILBOX'}`) : null} onSelect={() => actions.onDraft({ tell })}>
                {tell === 'MAIL' ? (facts.mail.ready ? (facts.contact?.email ?? '') : t(`wrong.why.${facts.mail.why ?? 'NO_MAILBOX'}`)) : t(`wrong.${tell}hint`)}
              </SelectableCard>
            ))}
          </div>
          {trouble.notGood.length > 0 ? (
            <div className="fw-bn-chips" role="radiogroup" aria-label={t('wrong.ask')}>
              <span className="fw-bn-label">{t('wrong.ask')}</span>
              {(['REPLACEMENT', 'CREDIT'] as const).map((ask) => (
                <Button key={ask} size="sm" role="radio" aria-checked={draft.ask === ask} active={draft.ask === ask} onClick={() => actions.onDraft({ ask })}>
                  {t(`wrong.${ask}`)}
                </Button>
              ))}
            </div>
          ) : null}
          {trouble.notGood.length > 0 && facts.may.photos && draft.tell !== 'LATER' ? (
            <Field label={t('wrong.photos')} hint={t(draft.tell === 'MAIL' ? 'wrong.photosGo' : 'wrong.photosStay')}>
              <PhotoPick photos={model.photos} label={t('wrong.photos')} onChange={actions.onPhotos} />
            </Field>
          ) : null}
          {trouble.notGood.length > 0 && facts.may.photos && draft.tell === 'MAIL' && cannotGo(model.photos) > 0 ? (
            <Banner tone="warning" title={t(cannotGo(model.photos) === 1 ? 'wrong.photosCannot_one' : 'wrong.photosCannot_other', { count: cannotGo(model.photos) })} />
          ) : null}
          {draft.tell === 'MAIL' && reads ? (
            <Disclosure open summary={t(facts.language === 'it' ? 'wrong.readsItalian' : 'wrong.readsEnglish', { name: facts.contact?.name ?? facts.supplier.name })}>
              <div className="fw-bn-reads">
                <pre lang={facts.language}>{reads}</pre>
              </div>
              {trouble.notGood.length > 0 && facts.may.letter ? <p className="fw-bn-hint">{t('wrong.letter')}</p> : null}
              <Field label={t('wrong.word')} hint={t(facts.language === 'it' ? 'wrong.wordItalian' : 'wrong.wordEnglish')}>
                <Input value={draft.word} maxLength={500} onChange={(event) => actions.onDraft({ word: event.target.value })} />
              </Field>
            </Disclosure>
          ) : null}
        </>
      ) : (
        <p className="fw-bn-hint">{t('wrong.mayNot')}</p>
      )}
    </section>
  )
}

/** Under a field: what is wrong with the number in it, where the eye is. */
function WrongHere({ words }: { readonly words: string }) {
  return (
    <span className="fw-sn-wrong" role="status">
      {words}
    </span>
  )
}
