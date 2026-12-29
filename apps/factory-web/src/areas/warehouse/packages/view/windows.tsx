'use client'

import { useState, type ReactNode } from 'react'
import { Check, Info, Pencil, RotateCcw, Search, Send, X } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, FilterChip, Input, Pill, RadioCard, Select, Skeleton } from '@nexus/ui/primitives'
import { REFUSAL_CODES, type RefusalCode } from '@nexus/factory-domain/shipping-packages/rules'
import { DateField, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { minorOf, minorText } from '../../../sales/returns/model'
import type { ChangeInput, LineInput, OfficeAddress, OfficeFull, OfficeLine, OfficePackage } from '../api'
import { goingOf, linesOf, mainOf, missingLines, NO_PLACE, packName, pieceName, placeReady, waysOf, type Choices } from '../model'
import { placeWords, wayWords, type OfficeWords } from '../words'
import { PiecePicture } from './PackageCard'
import { pageDayOf } from '../../../../lib/i18n/clock'

/** The windows of the card: "Change…", "Another piece…", "No…" and "Take back the yes…". Each names the package, does one thing and closes. */

interface WindowProps {
  readonly words: OfficeWords
  readonly pack: OfficePackage
  readonly busy: boolean
  /** What the server said no to, in words. */
  readonly problem: string | null
  readonly onClose: () => void
}

const subOf = ({ t }: OfficeWords, pack: OfficePackage, key: 'change.sub' | 'no.sub'): string => t(key, { customer: pack.party.name, pieces: t('card.pieces', { count: goingOf(pack).count }) })
const Problem = ({ words }: { readonly words: string | null }) => (words ? <Banner tone="danger" title={words} /> : null)

export function AddressFields({ words, to, onChange }: { readonly words: OfficeWords; readonly to: OfficeAddress; readonly onChange: (to: OfficeAddress) => void }) {
  const { t } = words
  const set = (field: 'name' | 'lines' | 'postcode' | 'city' | 'country' | 'phone') => (event: { target: { value: string } }) => {
    const value = field === 'country' ? event.target.value.toUpperCase().slice(0, 2) : event.target.value
    onChange({ ...to, from: 'TYPED', [field]: value === '' && (field === 'postcode' || field === 'country' || field === 'phone') ? null : value })
  }
  return (
    <div className="fw-opk-address">
      <Field label={t('place.name')} required>
        <Input value={to.name} maxLength={160} onChange={set('name')} />
      </Field>
      <Field label={t('place.lines')} required>
        <Input value={to.lines} maxLength={300} onChange={set('lines')} />
      </Field>
      <Field label={t('place.postcode')}>
        <Input value={to.postcode ?? ''} maxLength={20} onChange={set('postcode')} />
      </Field>
      <Field label={t('place.city')} required>
        <Input value={to.city} maxLength={120} onChange={set('city')} />
      </Field>
      <Field label={t('place.country')}>
        <Input value={to.country ?? ''} maxLength={2} autoCapitalize="characters" onChange={set('country')} />
      </Field>
      <Field label={t('place.phone')}>
        <Input value={to.phone ?? ''} maxLength={40} inputMode="tel" onChange={set('phone')} />
      </Field>
    </div>
  )
}

export function CourierPick({ words, courier, couriers, onPick }: { readonly words: OfficeWords; readonly courier: OfficePackage['courier']; readonly couriers: readonly string[]; readonly onPick: (courier: OfficePackage['courier']) => void }) {
  const { t } = words
  const names = [...new Set([...couriers, ...(courier.kind === 'COURIER' && courier.name ? [courier.name] : [])])]
  const other = courier.kind === 'COURIER' && !couriers.includes(courier.name ?? '')
  return (
    <div className="fw-opk-couriers">
      <div className="fw-opk-chips">
        <FilterChip pressed={courier.kind === 'FACTORY_PICKS'} onClick={() => onPick({ kind: 'FACTORY_PICKS', name: null })}>
          {t('facts.FACTORY_PICKS')}
        </FilterChip>
        {names.map((name) => (
          <FilterChip key={name} pressed={courier.kind === 'COURIER' && courier.name === name} onClick={() => onPick({ kind: 'COURIER', name })}>
            {name}
          </FilterChip>
        ))}
        <FilterChip pressed={courier.kind === 'OWN_LABEL'} onClick={() => onPick({ kind: 'OWN_LABEL', name: null })}>
          {t('facts.OWN_LABEL')}
        </FilterChip>
        <FilterChip pressed={courier.kind === 'COLLECTS'} onClick={() => onPick({ kind: 'COLLECTS', name: null })}>
          {t('facts.COLLECTS')}
        </FilterChip>
      </div>
      <Input aria-label={t('change.courierName')} placeholder={t('change.courierName')} maxLength={60} value={other ? (courier.name ?? '') : ''} onChange={(event) => onPick(event.target.value === '' ? { kind: 'FACTORY_PICKS', name: null } : { kind: 'COURIER', name: event.target.value })} />
    </div>
  )
}

/** The pieces, the courier, the day, the price, the address and a word: old on the left, what we send on the right. */
export function ChangeWindow({
  words,
  pack,
  choices,
  couriers,
  busy,
  problem,
  priced,
  onFirst,
  onOther,
  onSend,
  onClose,
}: WindowProps & { /** The words held because they look like a price: sent again they go. */ readonly priced: string | null; readonly choices: Choices; readonly couriers: readonly string[]; readonly onFirst: (lineId: string, index: number) => void; readonly onOther: (line: OfficeLine) => void; readonly onSend: (change: ChangeInput) => void }) {
  const { t } = words
  const missing = new Set(missingLines(pack).map((line) => line.id))
  // A first box is on its way with its address, its courier and its price: only the pieces of the rest can change.
  const left = pack.shipments.some((shipment) => shipment.stage === 'ON_THE_WAY' || shipment.stage === 'ARRIVED' || shipment.stage === 'CAME_BACK')
  const seesPrice = pack.transport.price !== undefined && !left
  const [counts, setCounts] = useState<Readonly<Record<string, number>>>({})
  const [courier, setCourier] = useState(pack.courier)
  const [day, setDay] = useState<string | null>(pack.leavesOn ?? pack.wantedOn)
  const [price, setPrice] = useState(minorText(pack.transport.price ?? null))
  const [to, setTo] = useState<OfficeAddress | null>(null)
  const [word, setWord] = useState('')

  const fewer: LineInput[] = pack.lines.flatMap((line) => {
    const count = counts[line.id]
    return missing.has(line.id) || count === undefined || count >= line.quantity ? [] : [{ lineId: line.id, answer: 'LEFT_OUT' as const, keeps: count, instead: null, waitUntil: null }]
  })
  const lines = [...linesOf(pack, choices), ...fewer]
  const typed = price.trim() === '' ? null : minorOf(price)
  const priceWrong = price.trim() !== '' && typed === null
  const anyway = priced !== null && word.trim() === priced
  const change: ChangeInput = {
    ...(lines.length > 0 ? { lines } : {}),
    ...(courier.kind !== pack.courier.kind || courier.name !== pack.courier.name ? { courier } : {}),
    ...(day !== (pack.leavesOn ?? pack.wantedOn) ? { leavesOn: day } : {}),
    ...(seesPrice && pack.transport.payer === 'CUSTOMER' && typed !== (pack.transport.price ?? null) ? { transportPrice: typed } : {}),
    ...(to ? { to } : {}),
    ...(word.trim() ? { words: word.trim(), ...(anyway ? { pricesInWordsOk: true as const } : {}) } : {}),
  }
  const asks = mainOf(pack, choices) === 'SEND_CHANGE' || fewer.length > 0 || change.courier !== undefined || to !== null || (typed !== null && typed > (pack.transport.price ?? 0))
  const untouched = Object.keys(change).length === 0 && (pack.state !== 'ASKED' || missing.size === 0)
  const held = busy ? t('held.busy') : mainOf(pack, choices) === 'PICK' ? t('held.pick') : (to && !placeReady(to)) || priceWrong ? t('held.place') : untouched ? t('held.nothing') : null
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={Pencil}
      title={t('change.title', { name: packName(t, pack) })}
      subtitle={subOf(words, pack, 'change.sub')}
      footer={
        <>
          <span className="fw-opk-only">{t('change.only', { customer: pack.party.name })}</span>
          <Button onClick={onClose}>{t('act.cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={() => onSend(change)}>
            <Send size={14} aria-hidden /> {t(anyway ? 'act.sendAnyway' : asks ? 'change.send1' : 'change.save')}
          </Button>
        </>
      }
    >
      <div className="fw-opk-form">
        <Problem words={problem} />
        <div className="fw-opk-table">
          <div className="fw-opk-tr is-head" aria-hidden="true">
            <span>{t('change.asked')}</span>
            <span>{t('change.send')}</span>
          </div>
          {pack.lines.map((line) => {
            const isMissing = missing.has(line.id)
            const ways = isMissing ? waysOf(line, choices[line.id]) : []
            const first = ways.find((entry) => entry.first)
            return (
              <div key={line.id} className={`fw-opk-tr${isMissing ? ' is-missing' : ''}`}>
                <span className="fw-opk-piece">
                  <PiecePicture piece={line.piece} />
                  <span>
                    <strong className={first?.way.instead ? 'is-struck' : undefined}>
                      {line.quantity > 1 ? `${line.quantity} × ` : ''}
                      {pieceName(line.piece)}
                    </strong>
                    <span>{[line.piece.order.number, isMissing && line.readyOn ? t('missing.promised', { day: words.day(line.readyOn) }) : null].filter(Boolean).join(' · ')}</span>
                  </span>
                </span>
                <span className="fw-opk-sends">
                  {isMissing ? (
                    <>
                      <Select aria-label={t('missing.ways', { piece: pieceName(line.piece) })} value={first ? String(first.index) : ''} onChange={(event) => onFirst(line.id, Number(event.target.value))}>
                        {first ? null : <option value="">{t('held.pick')}</option>}
                        {ways.map(({ index, way }) => {
                          const say = wayWords(words, way, pack.pieces.asked - (line.quantity - line.ready))
                          return (
                            <option key={index} value={index}>
                              {say.title}
                            </option>
                          )
                        })}
                      </Select>
                      {line.piece.madeToMeasure || line.place !== 'FACTORY' ? null : (
                        <Button size="sm" onClick={() => onOther(line)}>
                          {t('missing.other')}
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      {line.place === 'FACTORY' && line.quantity > 1 ? (
                        <Input type="number" min={0} max={line.quantity} inputMode="numeric" aria-label={t('change.many', { piece: pieceName(line.piece) })} value={counts[line.id] ?? line.quantity} onChange={(event) => setCounts({ ...counts, [line.id]: Math.max(0, Math.min(line.quantity, Math.trunc(Number(event.target.value) || 0))) })} />
                      ) : (
                        <span>{t('change.same')}</span>
                      )}
                      {pack.state === 'ASKED' ? (
                        <Pill tone="success" icon={<Check size={12} aria-hidden />}>
                          {t('change.readyChip')}
                        </Pill>
                      ) : null}
                    </>
                  )}
                </span>
              </div>
            )
          })}
        </div>
        {left ? null : (
          <WindowPart title={t('change.courier')}>
            <CourierPick words={words} courier={courier} couriers={couriers} onPick={setCourier} />
          </WindowPart>
        )}
        <div className="fw-opk-two">
          <Field label={t('change.leaves')}>
            <DateField value={day ?? ''} min={pageDayOf(new Date())} placeholder={t('change.leavesAny')} ariaLabel={t('change.leaves')} clearable onChange={(value) => setDay(value === '' ? null : value)} />
          </Field>
          {seesPrice && pack.transport.payer === 'CUSTOMER' ? (
            <Field label={`${t('change.transport')} (${pack.transport.currency})`} hint={t('change.transportHint')}>
              <Input value={price} inputMode="decimal" aria-invalid={priceWrong || undefined} onChange={(event) => setPrice(event.target.value)} />
            </Field>
          ) : null}
        </div>
        {courier.kind === 'COLLECTS' || left ? null : to ? (
          <AddressFields words={words} to={to} onChange={setTo} />
        ) : (
          <div className="fw-opk-to">
            <span>
              <strong>{t('change.to')}</strong>
              <span>{pack.to ? placeWords(pack.to) : t('facts.noPlace')}</span>
            </span>
            <Button size="sm" onClick={() => setTo(pack.to ?? NO_PLACE)}>
              <Pencil size={13} aria-hidden /> {t('change.edit')}
            </Button>
          </div>
        )}
        <Field label={t('change.word')}>
          <Textarea value={word} rows={2} maxLength={500} onChange={(event) => setWord(event.target.value)} />
        </Field>
        {asks ? (
          <Banner tone="warning" title={t('change.mustYes', { customer: pack.party.name })}>
            {t('change.mustYesText')}
          </Banner>
        ) : null}
      </div>
    </Modal>
  )
}

/** This customer's other free pieces of the same kind; one press takes one. */
export function OtherPieceWindow({ words, pack, line, full, failed, onTake, onClose }: { readonly words: OfficeWords; readonly pack: OfficePackage; readonly line: OfficeLine; readonly full: OfficeFull | null; readonly failed: boolean; readonly onTake: (piece: OfficeFull['others'][number]['pieces'][number]) => void; readonly onClose: () => void }) {
  const { t, day } = words
  const pieces = full?.others.find((entry) => entry.lineId === line.id)?.pieces ?? []
  return (
    <Modal open onClose={onClose} size="md" icon={Search} title={t('other.title', { piece: pieceName(line.piece) })} subtitle={pack.party.name} footer={<Button onClick={onClose}>{t('act.cancel')}</Button>}>
      <div className="fw-opk-form">
        {failed ? <Banner tone="danger" title={t('error.any')} /> : null}
        {!full && !failed ? <Skeleton height={120} /> : null}
        {full && pieces.length === 0 ? <EmptyState title={t('other.empty', { customer: pack.party.name })} /> : null}
        <ul className="fw-opk-list">
          {pieces.map((other) => (
            <li key={`${other.piece.salesOrderLineId}|${other.piece.sizeKey}`}>
              <PiecePicture piece={other.piece} />
              <span>
                <strong>{pieceName(other.piece)}</strong>
                <span>{[t('way.REPLACE_text', { order: other.piece.order.number }), t('other.ready', { count: other.ready }), other.same ? t('other.same') : null, other.after?.promised ? t('way.afterPromised', { order: other.piece.order.number, ready: other.after.ready, open: other.after.open, day: day(other.after.promised) }) : null].filter(Boolean).join(' · ')}</span>
              </span>
              <Button size="sm" onClick={() => onTake(other)}>
                {t('other.take')}
              </Button>
            </li>
          ))}
        </ul>
        <p className="fw-opk-hint">
          <Info size={14} aria-hidden /> {t('other.kind')}
        </p>
      </div>
    </Modal>
  )
}

export function NoWindow({ words, pack, busy, problem, priced, onSay, onClose }: WindowProps & { readonly priced: string | null; readonly onSay: (code: RefusalCode, words: string | null) => void }) {
  const { t } = words
  const [code, setCode] = useState<RefusalCode | null>(null)
  const [own, setOwn] = useState('')
  const held = busy ? t('held.busy') : code === null ? t('held.reason') : code === 'OTHER' && own.trim() === '' ? t('held.words') : null
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      icon={X}
      tone="red"
      title={t('no.title', { name: packName(t, pack) })}
      subtitle={subOf(words, pack, 'no.sub')}
      footer={
        <>
          <Button onClick={onClose}>{t('act.cancel')}</Button>
          <Button variant="danger" heldReason={held} onClick={() => (code ? onSay(code, own.trim() || null) : undefined)}>
            <X size={14} aria-hidden /> {t(priced !== null && own.trim() === priced ? 'act.sendAnyway' : 'no.say')}
          </Button>
        </>
      }
    >
      <div className="fw-opk-form">
        <Problem words={problem} />
        <div className="fw-opk-reasons" role="radiogroup" aria-label={t('no.reasons')}>
          {REFUSAL_CODES.map((reason) => (
            <RadioCard key={reason} name="no-reason" selected={code === reason} checked={code === reason} onChange={() => setCode(reason)} title={t(`no.${reason}`)} description={t(`no.${reason}_text`)} />
          ))}
        </div>
        <Field label={t('no.words')} required={code === 'OTHER'}>
          <Textarea value={own} rows={2} maxLength={500} onChange={(event) => setOwn(event.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

export function TakeBackWindow({ words, pack, busy, problem, onTakeBack, onClose }: WindowProps & { readonly onTakeBack: () => void }) {
  const { t, at } = words
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      icon={RotateCcw}
      title={t('back.title', { name: packName(t, pack) })}
      {...(pack.answer ? { subtitle: t('back.yes', { at: at(pack.answer.at) }) } : {})}
      footer={
        <>
          <Button onClick={onClose}>{t('act.cancel')}</Button>
          <Button variant="primary" heldReason={busy ? t('held.busy') : null} onClick={onTakeBack}>
            <RotateCcw size={14} aria-hidden /> {t('back.do')}
          </Button>
        </>
      }
    >
      <div className="fw-opk-form">
        <Problem words={problem} />
        <p>{t('back.text', { customer: pack.party.name })}</p>
      </div>
    </Modal>
  )
}

export const WindowPart = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <section className="fw-opk-part">
    <h3>{title}</h3>
    {children}
  </section>
)
