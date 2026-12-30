'use client'

import Link from 'next/link'
import { useRef, type ReactElement, type ReactNode } from 'react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, RadioCard } from '@nexus/ui/primitives'
import { Box, FileUp, Hand, MapPin, Package, Pause, Plus, Printer, ScanLine, Shirt, X } from 'lucide-react'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { Note } from '../../../../lib/note/Note'
import { NumberStepper } from '../../../../lib/number-field/NumberField'
import { PartReading } from '../../../../lib/record-sections/Kit'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { PaperRow } from '../../papers-needed/api'
import { openPapers } from '../../papers-needed/model'
import { PapersList } from '../../papers-needed/view/PapersList'
import type { CreditYes } from '../../shipments/holds/api'
import { CREDIT_NS, CreditYesPart, leadOf, type CreditYesActions, type CreditYesState } from '../../shipments/holds/view/CreditYes'
import type { PackFacts } from '../api'
import { OpenPoints } from '../../leaving/view/OpenPoints'
import type { WhereModel } from '../../../sales/orders/record/shipments/ways/where'
import { WhereStep, type WhereActions } from '../../../sales/orders/record/shipments/ways/view/WhereStep'
import { asksOf, leavesNow, leavesWith, anotherBox, contentsOf, isPacked, PACK_NS, piecesOf, putIn, waysFor, weightText, withoutBox, type BoxDraft, type PackDraft, type PackFor, type CompanyNeed, type PackProblem, type Said } from '../model'
import { sized } from '../../../../lib/size'
import '../pack-window.css'

/**
 * The window "Pack…": where it goes, the boxes with their weight, who brings it — and one press makes the paper and the label. Everything
 * the app knows is filled in, so the usual box needs its weight and the press. Draws its model; fetches nothing.
 */

export interface PackWindowModel {
  readonly target: PackFor
  readonly facts: PackFacts | null
  /** An order has no delivery address yet: where it goes is asked before anything else. */
  readonly where?: WhereModel | null
  readonly readFailed: boolean
  readonly draft: PackDraft | null
  /** Somebody else packs this box now (null: nobody, or me). `name` null: a person the site does not name. */
  readonly other: { readonly name: string | null } | null
  readonly held: Said | null
  readonly busy: boolean
  readonly problem: PackProblem | null
  readonly file: string | null
  /** The company's address in the web, for the way to a paper; `asking`: a question is on its way. */
  readonly prefix?: string
  /** Where the company's own data is typed, at the first thing that is missing; absent: not this person's to do. */
  readonly companyHref?: (needs: readonly CompanyNeed[]) => string
  readonly asking?: boolean
  /** Why it is on hold, once that is read: the app's own hold for the credit with its press, or who holds it and why. */
  readonly hold?: { readonly yes: { readonly of: CreditYes; readonly state: CreditYesState } } | { readonly yes?: undefined; readonly by: string | null; readonly why: string | null } | null
}
export interface PackWindowActions extends WhereActions {
  readonly onClose: () => void
  readonly onRetry: () => void
  readonly onDraft: (draft: PackDraft) => void
  readonly onTakeOver: () => void
  readonly onFile: (file: File | null) => void
  readonly onPack: () => void
  /** "Ask Quality…" for a paper that is missing. */
  readonly onAsk?: (row: PaperRow) => void
  /** Goods nobody planned yet: only planned, to pack later. */
  readonly onDraftOnly?: () => void
  /** "Yes, let it go" and "Ask for a yes". */
  readonly credit?: CreditYesActions
}

export function PackWindowView({ model, actions }: { readonly model: PackWindowModel; readonly actions: PackWindowActions }): ReactElement {
  const t = useT(PACK_NS)
  const locale = useLocale()
  const { target, facts, draft } = model
  const pieces = facts ? piecesOf(facts) : 0
  const title = target.kind === 'shipment' ? t('title.shipment', { name: target.name ?? facts?.shipment?.number ?? '' }) : target.orders.length > 1 ? t('title.orders', { count: target.orders.length, customer: facts?.customer.name ?? '' }) : t('title.order', { number: target.orders[0]?.number ?? '' })
  const subtitle = facts ? [facts.customer.name, target.kind === 'orders' && target.orders.length > 1 ? target.orders.map((order) => order.number).join(', ') : null, t('pieces', { count: pieces })].filter(Boolean).join(' · ') : undefined
  const makes = facts?.note.state === 'OFFICE' ? 'act.pack' : facts && draft && leavesWith(facts, draft) ? 'act.leaves' : facts?.note.state === 'NOT_NEEDED' ? 'act.label' : 'act.both'
  // Nothing to read again and nothing to press here: the pieces are gone from this list.
  const taken = model.problem?.key === 'problem.TAKEN'
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      icon={Package}
      tone="emerald"
      title={title}
      subtitle={subtitle}
      closeHeld={model.busy ? t('held.busy') : null}
      act={{ words: t(makes), onAct: actions.onPack, held: taken ? t('problem.TAKEN') : !facts || !draft ? t('held.reading') : model.held ? t(model.held.key, model.held.params) : null, busy: model.busy, icon: <Printer size={14} aria-hidden /> }}
      more={facts && facts.note.state === 'MADE' ? <span className="fw-pww-foot">{t('foot.number')}</span> : facts?.note.state === 'OFFICE' ? <span className="fw-pww-foot">{t('foot.office')}</span> : undefined}
      beside={
        target.kind === 'orders' && actions.onDraftOnly ? (
          <Button size="sm" heldReason={taken ? t('problem.TAKEN') : model.busy ? t('held.busy') : null} onClick={actions.onDraftOnly}>
            {t('act.draft')}
          </Button>
        ) : undefined
      }
    >
      <div className="fw-pww">
        {model.readFailed && !taken ? <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={actions.onRetry}>{t('retry')}</Button>} /> : null}
        {facts || model.readFailed ? null : model.where ? <WhereStep where={model.where} busy={model.busy} actions={actions} /> : <PartReading rows={4} />}
        {model.other ? (
          <Banner tone="warning" title={model.other.name ? t('other.named', { name: model.other.name }) : t('other.somebody')} action={<Button size="sm" onClick={actions.onTakeOver}><Hand size={14} aria-hidden /> {t('other.take')}</Button>}>
            {t('other.why')}
          </Banner>
        ) : null}
        {facts?.hold ? <Held {...{ model, actions, facts }} /> : null}
        {facts && draft && !taken ? <Parts {...{ model, actions, facts, draft }} /> : null}
        {model.problem?.company ? (
          <Banner
            tone="danger"
            title={t('problem.company', { what: new Intl.ListFormat(locale, { type: 'conjunction' }).format(model.problem.company.map((need) => t(`company.${need}`))) })}
            action={
              model.companyHref ? (
                <Button size="sm" asChild>
                  <a href={model.companyHref(model.problem.company)} target="_blank" rel="noopener">
                    {t('company.write')}
                  </a>
                </Button>
              ) : undefined
            }
          >
            {t(model.companyHref ? 'company.then' : 'company.ask')}
          </Banner>
        ) : model.problem ? (
          <Banner tone={taken ? 'warning' : 'danger'} title={t(model.problem.key)}>
            {!taken ? model.problem.detail : model.problem.detail ? t('problem.takenOne', { number: model.problem.detail }) : t('problem.takenHow')}
          </Banner>
        ) : null}
      </div>
    </WindowShell>
  )
}

/** On hold: why, and the way out where it stands. A person's hold is lifted on the shipment. */
function Held({ model, actions, facts }: { readonly model: PackWindowModel; readonly actions: PackWindowActions; readonly facts: PackFacts }): ReactElement {
  const t = useT(PACK_NS)
  const c = useT(CREDIT_NS)
  const { hold } = model
  if (hold?.yes)
    return (
      <Note tone="warn" icon={<Pause aria-hidden />} lead={c(leadOf(hold.yes.of))}>
        <CreditYesPart yes={hold.yes.of} state={{ ...hold.yes.state, busy: model.busy || hold.yes.state.busy }} actions={actions.credit} />
      </Note>
    )
  return (
    <Note tone="warn" icon={<Pause aria-hidden />} lead={t('hold')}>
      {[hold?.by, hold?.why].filter(Boolean).join(': ')}{' '}
      {facts.shipment && model.prefix ? <Link href={`${model.prefix}/warehouse/shipments/${encodeURIComponent(facts.shipment.id)}`}>{t('openIt', { number: facts.shipment.number })}</Link> : null}
    </Note>
  )
}

function Parts({ model, actions, facts, draft }: { readonly model: PackWindowModel; readonly actions: PackWindowActions; readonly facts: PackFacts; readonly draft: PackDraft }): ReactElement {
  const t = useT(PACK_NS)
  const set = (more: Partial<PackDraft>) => actions.onDraft({ ...draft, ...more })
  const ways = waysFor(model.target, facts)
  const orders = model.target.kind === 'orders' ? model.target.orders : []
  const place = [facts.to.lines, [facts.to.postcode, facts.to.city].filter(Boolean).join(' '), facts.to.country].filter(Boolean).join(', ')
  return (
    <>
      <Step n={1} words={t('where.title')}>
        {ways.length > 1 ? (
          <div className="fw-pww-cards" role="radiogroup" aria-label={t('where.title')}>
            {ways.map((way) => (
              <RadioCard
                key={way}
                name="pack-way"
                checked={draft.way === way}
                selected={draft.way === way}
                onChange={() => set({ way })}
                title={t(orders.length > 1 ? `where.${way}` : way === 'WAREHOUSE' ? 'where.WAREHOUSE' : 'where.CUSTOMER')}
                description={way === 'EACH' ? t('where.EACH_text', { count: orders.length }) : way === 'WAREHOUSE' ? t('where.WAREHOUSE_text', { name: facts.warehouses.find((site) => site.siteId === draft.warehouseId)?.name ?? '' }) : [facts.to.name, facts.to.city].filter(Boolean).join(', ')}
              />
            ))}
          </div>
        ) : (
          <div className="fw-pww-line">
            <MapPin size={18} aria-hidden />
            <span>
              <strong>{facts.warehouse ? t('where.toOurs', { name: facts.warehouse }) : facts.to.name}</strong>
              <small>{place || t('where.none')}</small>
            </span>
          </div>
        )}
      </Step>

      <Step n={2} words={t('boxes.title')}>
        {draft.way === 'EACH' && orders.length > 1 ? (
          orders.map((order) => (
            <div key={order.id} className="fw-pww-box">
              <Box size={18} aria-hidden />
              <span className="fw-pww-boxname">
                <strong>{t('boxes.for', { number: order.number })}</strong>
                <small>{t('pieces', { count: order.lines.reduce((sum, line) => sum + line.quantity, 0) })}</small>
              </span>
              <Weight label={t('boxes.weightOf', { box: order.number })} value={draft.weights[order.id] ?? ''} onChange={(value) => set({ weights: { ...draft.weights, [order.id]: value } })} />
            </div>
          ))
        ) : (
          <Boxes {...{ facts, draft, set }} />
        )}
      </Step>

      {facts.numbers.length > 0 ? <Numbers {...{ facts, draft, set }} /> : null}

      <Step n={3} words={t('who.title')}>
        <div className="fw-pww-cards" role="radiogroup" aria-label={t('who.title')}>
          {(['COURIER', 'OUR_DRIVER', 'THEY_COLLECT'] as const).map((kind) => (
            <RadioCard
              key={kind}
              name="pack-who"
              checked={draft.kind === kind}
              selected={draft.kind === kind}
              disabled={!facts.may.transport}
              onChange={() => set({ kind, ...(kind === 'COURIER' ? { leaves: false } : {}) })}
              title={kind === 'COURIER' ? draft.courier.name || t('who.COURIER') : t(`who.${kind}`)}
              description={t(kind === 'COURIER' ? 'who.COURIER_text' : 'who.noNumber')}
            />
          ))}
        </div>
        {draft.kind === 'COURIER' ? <Courier {...{ model, actions, facts, draft, set }} /> : null}
        {draft.kind !== 'COURIER' && leavesNow(facts) ? (
          <label className="fw-pww-tick">
            <Checkbox checked={draft.leaves} onChange={(event) => set({ leaves: event.target.checked })} />
            <span>
              <strong>{t('leaves.title')}</strong>
              <small>{t(facts.invoiceTravels ? 'leaves.invoice' : 'leaves.text')}</small>
            </span>
          </label>
        ) : null}
      </Step>

      {facts.papers && (openPapers(facts.papers).length > 0 || facts.papers.customs.destination === 'EXPORT' || facts.papers.customs.fromSaid === false || facts.papers.customs.other) ? (
        <section className="fw-pww-step">
          <h3>{t(openPapers(facts.papers).some((row) => row.stops) ? 'papers.stops' : 'papers.title')}</h3>
          <PapersList papers={facts.papers} rows={openPapers(facts.papers)} prefix={model.prefix ?? ''} shipmentId={facts.shipment?.id ?? null} busy={model.asking === true} onAsk={(row) => actions.onAsk?.(row)} />
        </section>
      ) : null}

      {/* One by one each order asks for itself at the door: what is read here is of the first one only. */}
      {draft.way !== 'EACH' && asksOf(facts).length > 0 && (facts.may.leave || leavesWith(facts, draft)) ? (
        <>
        <OpenPoints kinds={asksOf(facts)} shipmentIds={facts.shipment ? [facts.shipment.id] : []} />
        <label className="fw-pww-tick is-warning">
          <Checkbox checked={draft.unpaid} onChange={(event) => set({ unpaid: event.target.checked })} />
          <span>
            <strong>{facts.notPaid.length > 0 ? t('unpaid.title', { count: facts.notPaid.length, orders: facts.notPaid.join(', ') }) : t('open.title')}</strong>
            <small>{t('unpaid.text')}</small>
          </span>
        </label>
        </>
      ) : null}
    </>
  )
}

const Step = ({ n, words, children }: { readonly n: number; readonly words: string; readonly children: ReactNode }) => (
  <section className="fw-pww-step">
    <h3>
      {n} · {words}
    </h3>
    {children}
  </section>
)

function Weight({ label, value, onChange, autoFocus }: { readonly label: string; readonly value: string; readonly onChange: (value: string) => void; readonly autoFocus?: boolean }) {
  const t = useT(PACK_NS)
  return (
    <span className="fw-pww-weight">
      <span aria-hidden>{t('boxes.weight')}</span>
      <Input size="sm" inputMode="decimal" aria-label={label} maxLength={12} value={value} suffix="kg" data-autofocus={autoFocus || undefined} onChange={(event) => onChange(event.target.value)} />
    </span>
  )
}

function Boxes({ facts, draft, set }: { readonly facts: PackFacts; readonly draft: PackDraft; readonly set: (more: Partial<PackDraft>) => void }): ReactElement {
  const t = useT(PACK_NS)
  const contents = contentsOf(facts, draft.boxes)
  const several = draft.boxes.length > 1
  // Packed already: the boxes show what is in them, nothing is moved here.
  const packed = isPacked(facts)
  const setBox = (box: BoxDraft, more: Partial<BoxDraft>) => set({ boxes: draft.boxes.map((entry) => (entry.key === box.key ? { ...entry, ...more } : entry)) })
  return (
    <>
      {draft.boxes.map((box, index) => {
        const last = index === draft.boxes.length - 1
        const inside = Object.values(contents[index]!).reduce((sum, quantity) => sum + quantity, 0)
        return (
          <div key={box.key} className="fw-pww-boxes">
            <div className="fw-pww-box">
              <Box size={18} aria-hidden />
              <span className="fw-pww-boxname">
                <strong>{t('boxes.box', { box: index + 1 })}</strong>
                <small>{several ? (last && !packed ? t('boxes.rest', { count: inside }) : t('pieces', { count: inside })) : t('boxes.all', { count: inside })}</small>
              </span>
              <Weight label={t('boxes.weightOf', { box: index + 1 })} value={box.weight} autoFocus={index === 0} onChange={(weight) => setBox(box, { weight })} />
              {several && !packed ? (
                <Button size="sm" variant="quiet" aria-label={t('boxes.remove', { box: index + 1 })} onClick={() => set({ boxes: withoutBox(draft.boxes, box.key) })}>
                  <X size={14} aria-hidden />
                </Button>
              ) : null}
              {last && !packed && draft.boxes.length < piecesOf(facts) ? (
                <Button size="sm" onClick={() => set({ boxes: anotherBox(facts, draft.boxes) })}>
                  <Plus size={14} aria-hidden /> {t('boxes.another')}
                </Button>
              ) : null}
            </div>
            {several ? (
              <ul className="fw-pww-in">
                {facts.pieces
                  .filter((piece) => (!last && !packed) || (contents[index]![piece.cellId] ?? 0) > 0)
                  .map((piece) => (
                    <li key={piece.cellId}>
                      <span className="fw-pww-pic">{piece.picture ? <StoreImage src={piece.picture.url} alt="" loading="lazy" fallback={<Shirt size={16} aria-hidden />} /> : <Shirt size={16} aria-hidden />}</span>
                      <span className="fw-pww-piece">
                        {[`${piece.name} ${piece.colour}`.trim(), sized(piece.size)].filter(Boolean).join(', ')} <small>{piece.order}</small>
                      </span>
                      {last || packed ? (
                        <b>{contents[index]![piece.cellId]}</b>
                      ) : (
                        <NumberStepper
                          emptied="zero"
                          size="sm"
                          min={0}
                          max={piece.quantity}
                          value={contents[index]![piece.cellId] ?? 0}
                          onChange={(quantity) => set({ boxes: putIn(draft.boxes, box.key, piece.cellId, quantity) })}
                          aria-label={t('boxes.howMany', { piece: `${piece.name} ${piece.colour} ${sized(piece.size)}`, box: index + 1 })}
                          decrementLabel={t('boxes.less')}
                          incrementLabel={t('boxes.more')}
                        />
                      )}
                    </li>
                  ))}
              </ul>
            ) : null}
          </div>
        )
      })}
    </>
  )
}

/** Garments with a number of their own, when more are ready than go: the person says which. */
function Numbers({ facts, draft, set }: { readonly facts: PackFacts; readonly draft: PackDraft; readonly set: (more: Partial<PackDraft>) => void }): ReactElement {
  const t = useT(PACK_NS)
  const toggle = (serial: string) => set({ serials: draft.serials.includes(serial) ? draft.serials.filter((entry) => entry !== serial) : [...draft.serials, serial] })
  return (
    <section className="fw-pww-step">
      <h3>{t('numbers.title')}</h3>
      {facts.numbers.map((need) => (
        <div key={need.cellId} className="fw-pww-numbers" role="group" aria-label={need.label}>
          <span>{need.free.length < need.missing ? t('numbers.short', { count: need.missing, piece: need.label }) : t('numbers.pick', { count: need.missing, piece: need.label })}</span>
          <span className="fw-pww-chips">
            {need.free.map((serial) => (
              <FilterChip key={serial} checked={draft.serials.includes(serial)} onClick={() => toggle(serial)}>
                {serial}
              </FilterChip>
            ))}
          </span>
        </div>
      ))}
    </section>
  )
}

function Courier({ model, actions, facts, draft, set }: { readonly model: PackWindowModel; readonly actions: PackWindowActions; readonly facts: PackFacts; readonly draft: PackDraft; readonly set: (more: Partial<PackDraft>) => void }): ReactElement {
  const t = useT(PACK_NS)
  const locale = useLocale()
  const picker = useRef<HTMLInputElement>(null)
  const known = facts.couriers.some((courier) => courier.name === draft.courier.name)
  return (
    <div className="fw-pww-courier" lang={locale}>
      {facts.may.transport && (facts.couriers.length > 1 || !known) ? (
        <div className="fw-pww-chips" role="group" aria-label={t('courier.which')}>
          {facts.couriers.map((courier) => (
            <FilterChip key={courier.name} pressed={courier.name === draft.courier.name} onClick={() => set({ courier: { code: courier.code, name: courier.name } })}>
              {courier.name}
            </FilterChip>
          ))}
        </div>
      ) : null}
      <div className="fw-pww-two">
        {facts.may.transport ? (
          <Field label={t('courier.name')} className="fw-pww-whole">
            <Input value={draft.courier.name} maxLength={100} onChange={(event) => set({ courier: { code: facts.couriers.find((courier) => courier.name === event.target.value)?.code ?? null, name: event.target.value } })} />
          </Field>
        ) : null}
        <Field label={t('courier.number')} hint={t('courier.later')}>
          {/* A hand scanner types into the field like a keyboard. */}
          <Input value={draft.number} maxLength={100} disabled={!facts.may.transport || draft.way === 'EACH'} trailing={<ScanLine size={16} aria-hidden />} onChange={(event) => set({ number: event.target.value })} />
        </Field>
      </div>
      <div className="fw-pww-file">
        <input ref={picker} type="file" hidden accept="application/pdf,image/png,image/jpeg" onChange={(event) => actions.onFile(event.target.files?.[0] ?? null)} />
        {model.file ? (
          <>
            <span>{t('courier.file', { name: model.file })}</span>
            <Button size="sm" variant="quiet" onClick={() => actions.onFile(null)}>
              <X size={14} aria-hidden /> {t('courier.fileOff')}
            </Button>
          </>
        ) : facts.labelFiles.length > 0 ? (
          <span>{t('courier.fileThere', { name: facts.labelFiles.map((file) => file.name).join(', ') })}</span>
        ) : draft.way === 'EACH' ? null : (
          <Button size="sm" variant="quiet" onClick={() => picker.current?.click()}>
            <FileUp size={14} aria-hidden /> {t('courier.addFile')}
          </Button>
        )}
      </div>
    </div>
  )
}

export { weightText }
