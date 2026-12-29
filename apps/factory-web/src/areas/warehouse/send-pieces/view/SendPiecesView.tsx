'use client'

import { useId, useRef, type ReactElement, type ReactNode } from 'react'
import { Globe2, Paperclip, PackageOpen, Printer, ScanLine } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, RadioCard } from '@nexus/ui/primitives'
import { COLLECTION_LIMITS } from '@nexus/factory-domain/shipping/collection/rules'
import type { TransportBy } from '@nexus/factory-domain/shipping/shipments'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { NumberStepper } from '../../../../lib/number-field/NumberField'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { PartReading } from '../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { CountrySelect } from '../../../parties/_shared/view/dialogs'
import { countryName, PAPERS_NS } from '../../papers-needed/model'
import type { Pieces } from '../api'
import { OpenPoints } from '../../leaving/view/OpenPoints'
import { asksOf, addressOf, chosen, crossesBorder, everything, freeOf, numbersToChoose, packageOf, PIECES_NS, placeOf, withPackage, type PiecesDraft, type PiecesProblem } from '../model'
import { sized } from '../../../../lib/size'
import '../../pack-window/pack-window.css'
import '../send-pieces.css'

/** The window "Send pieces…": what goes, to whom, who brings it. Draws its model. */
export interface SendPiecesModel {
  readonly facts: Pieces | null
  readonly draft: PiecesDraft | null
  readonly readFailed: boolean
  /** Why the button waits, a key of the catalogue. */
  readonly held: string | null
  readonly busy: boolean
  readonly problem: PiecesProblem | null
  readonly file: string | null
  readonly pictures?: ReadPictures | null
  /** "Send on": the whole box. */
  readonly whole?: boolean
  /** The customer's own label prints with it. */
  readonly theirLabel?: boolean
}
export interface SendPiecesActions {
  readonly onClose: () => void
  readonly onRetry?: () => void
  readonly onDraft?: (draft: PiecesDraft) => void
  readonly onFile?: (file: File | null) => void
  readonly onSend?: () => void
}

const WAYS: readonly TransportBy[] = ['CARRIER', 'SENDER', 'RECIPIENT']

export function SendPiecesView({ model, actions }: { readonly model: SendPiecesModel; readonly actions: SendPiecesActions }): ReactElement {
  const t = useT(PIECES_NS)
  const { facts, draft } = model
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      icon={PackageOpen}
      tone="emerald"
      title={facts?.warehouse ? t(model.whole ? 'titleWhole' : 'title', { warehouse: facts.warehouse.name }) : t('titleShort')}
      subtitle={facts ? t('sub', { number: facts.shipment.number, pieces: t('pieces', { count: facts.left }) }) : undefined}
      closeHeld={model.busy ? t('held.busy') : null}
      act={{ words: t('act.print'), onAct: () => actions.onSend?.(), held: !facts || !draft ? t('held.reading') : model.held ? t(model.held) : null, busy: model.busy, icon: <Printer size={14} aria-hidden /> }}
      more={facts?.note ? <span className="fw-pww-foot">{t('foot')}</span> : undefined}
    >
      <div className="fw-pww">
        {model.readFailed ? <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={actions.onRetry}>{t('retry')}</Button>} /> : null}
        {!facts && !model.readFailed ? <PartReading rows={4} /> : null}
        {facts?.held ? <Banner tone="warning" title={t(`why.${facts.held.code}`)} /> : null}
        {facts && draft && !(facts.held && facts.goods.length === 0) ? <Parts {...{ model, actions, facts, draft }} /> : null}
        {model.problem ? <Banner tone="danger" title={t(model.problem.key)}>{model.problem.detail}</Banner> : null}
      </div>
    </WindowShell>
  )
}

const Step = ({ n, words, children, act }: { readonly n: number; readonly words: string; readonly children: ReactNode; readonly act?: ReactNode }) => (
  <section className="fw-pww-step">
    <h3 className="fw-sendpc-h">
      <span>
        {n} · {words}
      </span>
      {act}
    </h3>
    {children}
  </section>
)

function Parts({ model, actions, facts, draft }: { readonly model: SendPiecesModel; readonly actions: SendPiecesActions; readonly facts: Pieces; readonly draft: PiecesDraft }): ReactElement {
  const t = useT(PIECES_NS)
  const p = useT(PAPERS_NS)
  const locale = useLocale()
  const picker = useRef<HTMLInputElement>(null)
  const country = useId()
  const set = (more: Partial<PiecesDraft>) => actions.onDraft?.({ ...draft, ...more })
  const type = (more: Partial<PiecesDraft['typed']>) => set({ typed: { ...draft.typed, ...more } })
  const toggle = (serial: string) => set({ serials: draft.serials.includes(serial) ? draft.serials.filter((entry) => entry !== serial) : [...draft.serials, serial] })
  const pack = packageOf(facts, draft)
  const packName = (seq: number | null) => (seq === null ? t('pack.noNumber') : t('pack.name', { seq }))
  const free = facts.goods.reduce((sum, row) => sum + freeOf(row), 0)
  const all = free > 0 && free === chosen(draft)
  return (
    <>
      {(facts.packages ?? []).length > 0 ? (
        <div className="fw-pww-cards" role="radiogroup" aria-label={t('pack.which')}>
          {facts.packages!.map((entry) => (
            <RadioCard
              key={entry.id}
              name="pieces-package"
              checked={pack?.id === entry.id}
              selected={pack?.id === entry.id}
              onChange={() => actions.onDraft?.(withPackage(facts, draft, entry, locale))}
              title={packName(entry.seq)}
              description={[t('pieces', { count: entry.pieces.reduce((sum, piece) => sum + piece.quantity, 0) }), [entry.to.name, entry.to.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
            />
          ))}
          <RadioCard name="pieces-package" checked={pack === null} selected={pack === null} disabled={free === 0} onChange={() => actions.onDraft?.(withPackage(facts, draft, null, locale))} title={t('pack.none')} description={free === 0 ? t('pack.noneFree') : t('pack.free', { count: free })} />
        </div>
      ) : null}
      <Step
        n={1}
        words={t('what.title')}
        act={
          pack === null && free > 1 ? (
            <Button size="sm" variant="quiet" onClick={() => set({ pieces: all ? {} : everything(facts), serials: [] })}>
              {t(all ? 'what.none' : 'what.all')}
            </Button>
          ) : null
        }
      >
        <ul className="fw-pww-in fw-sendpc-list">
          {facts.goods.filter((row) => pack === null || (draft.pieces[row.shipmentLineId] ?? 0) > 0).map((row) => {
            const quantity = draft.pieces[row.shipmentLineId] ?? 0
            const name = [`${row.name} ${row.colour}`.trim(), sized(row.size)].filter(Boolean).join(', ')
            const put = (next: number) => set({ pieces: { ...draft.pieces, [row.shipmentLineId]: next } })
            return (
              <li key={row.shipmentLineId}>
                <RecordPicture source="order" recordId={row.orderId} number={row.order} size="log" read={model.pictures ?? null} />
                <span className="fw-pww-piece">
                  {name} <small>{[row.order, row.left > 1 ? t('what.there', { count: row.left }) : null, pack === null && freeOf(row) < row.left ? t('what.asked', { count: row.left - freeOf(row) }) : null].filter(Boolean).join(' · ')}</small>
                </span>
                {pack !== null ? (
                  <strong>{t('pieces', { count: quantity })}</strong>
                ) : freeOf(row) === 0 ? null : freeOf(row) === 1 ? (
                  <Checkbox checked={quantity === 1} aria-label={name} onChange={(event) => put(event.target.checked ? 1 : 0)} />
                ) : (
                  <NumberStepper emptied="zero" size="sm" min={0} max={freeOf(row)} value={quantity} onChange={put} aria-label={t('what.howMany', { piece: name })} decrementLabel={t('what.less')} incrementLabel={t('what.more')} />
                )}
              </li>
            )
          })}
        </ul>
        {numbersToChoose(facts, draft).map((row) => (
          <div key={row.shipmentLineId} className="fw-pww-numbers" role="group" aria-label={`${row.name} ${sized(row.size)}`}>
            <span>{t('what.numbers', { count: draft.pieces[row.shipmentLineId] ?? 0, piece: `${row.name} ${row.colour}, ${sized(row.size)}` })}</span>
            <span className="fw-pww-chips">
              {row.serials.map((serial) => (
                <FilterChip key={serial} checked={draft.serials.includes(serial)} onClick={() => toggle(serial)}>
                  {serial}
                </FilterChip>
              ))}
            </span>
          </div>
        ))}
      </Step>

      <Step n={2} words={t('to.title')}>
        {pack !== null && placeOf(pack) ? (
          <>
            <p className="fw-sendpc-to">
              <strong>{draft.typed.name}</strong>
              <span>{[draft.typed.line1, [draft.typed.postalCode, draft.typed.city].filter(Boolean).join(' '), pack.to.country ? countryName(pack.to.country, locale) : null].filter(Boolean).join(', ')}</span>
            </p>
            {pack.to.country ? null : (
              <Field label={t('to.country')} htmlFor={country}>
                <CountrySelect id={country} value={draft.typed.country} onChange={(value) => type({ country: value })} />
              </Field>
            )}
          </>
        ) : (
          <>
          <div className="fw-pww-cards" role="radiogroup" aria-label={t('to.title')}>
            {facts.addresses.map((address, index) => (
              <RadioCard key={index} name="pieces-to" checked={draft.to === index} selected={draft.to === index} onChange={() => set({ to: index })} title={address.name} description={[address.line1, [address.postalCode, address.city].filter(Boolean).join(' '), countryName(address.country, locale)].filter(Boolean).join(', ')} />
            ))}
            <RadioCard name="pieces-to" checked={draft.to === 'typed'} selected={draft.to === 'typed'} onChange={() => set({ to: 'typed' })} title={t('to.other')} description={t('to.otherText')} />
          </div>
          {draft.to === 'typed' ? (
            <div className="fw-pww-two">
              <Field label={t('to.name')} className="fw-pww-whole">
                <Input value={draft.typed.name} maxLength={200} autoComplete="off" onChange={(event) => type({ name: event.target.value })} />
              </Field>
              <Field label={t('to.street')} className="fw-pww-whole">
                <Input value={draft.typed.line1} maxLength={200} autoComplete="off" onChange={(event) => type({ line1: event.target.value })} />
              </Field>
              <Field label={t('to.postalCode')}>
                <Input value={draft.typed.postalCode} maxLength={20} autoComplete="off" onChange={(event) => type({ postalCode: event.target.value })} />
              </Field>
              <Field label={t('to.city')}>
                <Input value={draft.typed.city} maxLength={120} autoComplete="off" onChange={(event) => type({ city: event.target.value })} />
              </Field>
              <Field label={t('to.country')} htmlFor={country}>
                <CountrySelect id={country} value={draft.typed.country} onChange={(value) => type({ country: value })} />
              </Field>
            </div>
          ) : null}
          </>
        )}
        {crossesBorder(facts, draft) ? (
          <div className="fw-pww-line">
            <Globe2 size={18} aria-hidden />
            <span>
              <strong>{p('customs.way', { from: countryName(facts.customs.from, locale), to: countryName(addressOf(facts, draft)?.country ?? null, locale) })}</strong>
              <small>{p(`customs.by.${facts.customs.by}`)}</small>
            </span>
          </div>
        ) : null}
      </Step>

      <Step n={3} words={t('who.title')}>
        <div className="fw-pww-cards" role="radiogroup" aria-label={t('who.title')}>
          {WAYS.filter((way) => !pack?.transportBy || way === pack.transportBy).map((way) => (
            <RadioCard key={way} name="pieces-who" checked={draft.by === way} selected={draft.by === way} onChange={() => set({ by: way })} title={t(`who.${way}`)} />
          ))}
        </div>
        {draft.by === 'CARRIER' ? (
          <div className="fw-pww-two">
            <Field label={t('who.name')} className="fw-pww-whole">
              <Input value={draft.carrier} maxLength={120} readOnly={Boolean(pack?.carrierName)} onChange={(event) => set({ carrier: event.target.value })} />
            </Field>
            <Field label={t('who.number')} hint={t('who.later')}>
              {/* A hand scanner types into the field like a keyboard. */}
              <Input value={draft.number} maxLength={100} trailing={<ScanLine size={16} aria-hidden />} onChange={(event) => set({ number: event.target.value })} />
            </Field>
          </div>
        ) : null}
        {draft.by === 'RECIPIENT' ? (
          <div className="fw-pww-two">
            <Field label={t('who.taker')} className="fw-pww-whole">
              <Input value={draft.taker.name} maxLength={COLLECTION_LIMITS.name} autoComplete="off" onChange={(event) => set({ taker: { ...draft.taker, name: event.target.value } })} />
            </Field>
            <Field label={t('who.plate')} hint={t('who.plateHint')}>
              <Input value={draft.taker.plate} maxLength={COLLECTION_LIMITS.plate} autoComplete="off" onChange={(event) => set({ taker: { ...draft.taker, plate: event.target.value } })} />
            </Field>
          </div>
        ) : null}
        <div className="fw-sendpc-foot">
          <span className="fw-pww-weight">
            <span aria-hidden>{t('weight.title')}</span>
            <Input size="sm" inputMode="decimal" aria-label={t('weight.title')} maxLength={12} value={draft.weight} suffix="kg" onChange={(event) => set({ weight: event.target.value, weighed: true })} />
          </span>
          <span className="fw-pww-weight">
            <span aria-hidden>{t('weight.boxes')}</span>
            <NumberStepper size="sm" min={1} max={99} value={draft.packages} onChange={(packages) => set({ packages, counted: true })} aria-label={t('weight.boxes')} decrementLabel={t('what.less')} incrementLabel={t('what.more')} />
          </span>
          {draft.by === 'CARRIER' ? (
            <>
              <input ref={picker} type="file" hidden accept="application/pdf,image/png,image/jpeg" onChange={(event) => actions.onFile?.(event.target.files?.[0] ?? null)} />
              <Button size="sm" onClick={() => picker.current?.click()}>
                <Paperclip size={14} aria-hidden /> {model.file ?? t('who.label')}
              </Button>
            </>
          ) : null}
        </div>
        {pack?.ownLabel ? <small>{t(pack.ownLabel.came ? 'pack.label' : 'pack.noLabel')}</small> : model.theirLabel && !model.file ? <small>{t('pack.label')}</small> : null}
        {!draft.weighed && draft.weight !== '' ? <small>{t('weight.guess')}</small> : null}
      </Step>

      {asksOf(facts).length > 0 ? (
        <>
        <OpenPoints kinds={asksOf(facts)} shipmentIds={[facts.shipment.id]} />
        <label className="fw-pww-tick is-warning">
          <Checkbox checked={draft.unpaid} onChange={(event) => set({ unpaid: event.target.checked })} />
          <span>
            <strong>{t(facts.paymentDue ? 'unpaid.title' : 'asks.title')}</strong>
            <small>{t('unpaid.text')}</small>
          </span>
        </label>
        </>
      ) : null}
    </>
  )
}
