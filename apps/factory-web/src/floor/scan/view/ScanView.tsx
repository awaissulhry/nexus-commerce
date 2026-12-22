'use client'

import type { ReactNode } from 'react'
import { Boxes, CircleAlert, CircleSlash, House, Layers, Lock, MapPin, OctagonX, Package, ScanLine, ScanSearch, Scissors, Tag, Truck, WifiOff, Wrench } from 'lucide-react'
import { FloorActionBar, FloorList, FloorListRow, ScanInput, type CameraScanner, type FloorActions, type FloorTone } from '@nexus/ui/floor'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { Translate } from '../../../lib/i18n/messages'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorFacts, type FloorFact } from '../../frame/view/FloorFacts'
import { FloorState } from '../../frame/view/FloorState'
import type { CardType, HideCard, LabelType, LocationCard, MachineCard, ScanResult, WorkOrderCard } from '../scan-model'
import { opensAtBench } from '../../tasks/scan/result/carton/model'
import { CartonResult } from '../../tasks/scan/result/carton/view/CartonResult'
import { floorDate, floorDateTime, floorNumber, floorTime } from '../../format'
import { useFloorFormatLocale } from '../../use-floor-locale'
import { dataWords, useDataLanguage } from '../../../lib/floor-words/data-words'
import { rowLookOf } from '../../leader/model'
import { BasketCardRow } from '../../leader/view/parts'

/**
 * SCR-024 — scan anything (design floor.scan; PLT-126, PLT-155, PLT-243, SCM-273, MES-016, MES-074): one big field for
 * every label of the factory (scanner first, the camera as the fallback, typing as the last way), then the card of
 * what was scanned — the facts a floor person needs, big, never money — and the person's own scans of this session.
 * Every fact is text, not a link (a kiosk). A hide's or a work order's card opens Cut a hide with its code (SCR-094); a
 * card whose job screen is not built yet holds its action with the reason ("Coming soon"): nothing dead, nothing
 * pretending.
 */

export interface RecentScan {
  code: string
  type: CardType | null
  /** When it was scanned (ISO). */
  at: string
}

export interface ScanViewModel {
  frame: FrameModel
  result: ScanResult | null
  /** The code being looked up. */
  loading?: string | null
  recent: readonly RecentScan[]
  /** The site's time zone. */
  timeZone?: string
  /** The worker notice holds scans. */
  held?: boolean
  /** The person may open Cut a hide (SCR-094): a hide's card and a work order's card open it with the code. */
  canCut?: boolean
  /** The person may report a machine problem (SCR-179, plant.report): a machine's card opens it with the tag. */
  canReport?: boolean
  /** B-W2b-387: the person packs (shipping.pack): a carton's card opens its shipment at the packing bench (SCR-098). */
  canPack?: boolean
}

export type ScanAction = { type: 'scan'; code: string } | { type: 'clear' } | { type: 'home' } | { type: 'cut'; code: string } | { type: 'report'; code: string } | { type: 'pack'; code: string } | { type: 'basket'; code: string }

export interface ScanViewProps {
  model: ScanViewModel
  onAction?: (action: ScanAction) => void
  onFrame?: (action: FrameAction) => void
  camera?: CameraScanner
}

export const LABEL_ICON: Readonly<Record<LabelType, ReactNode>> = {
  hide: <Scissors />,
  bundle: <Layers />,
  lot: <Boxes />,
  batch: <Boxes />,
  serial: <Tag />,
  carton: <Package />,
  location: <MapPin />,
  workOrder: <ScanSearch />,
  roll: <Boxes />,
  remnant: <Scissors />,
}

/** A card's icon: its label type's, or a machine's (B-W2a-73: a machine tag is a free code, no label type). */
const CARD_ICON: Readonly<Record<CardType, ReactNode>> = { ...LABEL_ICON, machine: <Wrench />, cutTicket: <Scissors />, trolley: <Truck /> }

/** A status word from the API's value (`status.<group>.<VALUE>`), else the value as sent. */
export function statusWord(t: Translate, group: string, value: string): string {
  const key = `status.${group}.${value}`
  const word = t(key)
  return word === key ? value : word
}

export function ScanView({ model, onAction, onFrame, camera }: ScanViewProps) {
  const t = useT('floor')
  const d = useT('floor-pack-depth')
  const locale = useLocale()
  // owr-s5-4 step 1: times, days and numbers in the floor's language (Urdu: ur-PK, Latin digits); `locale` still picks a label's words.
  const formatLocale = useFloorFormatLocale()
  const send = (action: ScanAction) => onAction?.(action)
  const { result } = model

  const scanAnother = { label: t('scan.another'), icon: <ScanLine />, onPress: () => send({ type: 'clear' }) }
  const coming = (label: string, icon: ReactNode) => ({ label, icon, onPress: () => undefined, heldReason: t('tile.held.coming') })
  let actions: FloorActions | null = null
  if (result && !model.loading) {
    // Cut a hide is built (SCR-094): the card opens it with its code; without the cutting permission, Scan another only.
    const cut = (label: string, icon: ReactNode, code: string) => ({ label, icon, onPress: () => send({ type: 'cut', code }) })
    if (result.kind === 'hide') actions = model.canCut ? [scanAnother, cut(t('scan.action.cut'), <Scissors />, result.code)] : [scanAnother]
    else if (result.kind === 'workOrder') actions = model.canCut ? [scanAnother, cut(t('scan.action.workOrder'), <ScanSearch />, result.number)] : [scanAnother]
    else if (result.kind === 'location') actions = [scanAnother, coming(t('scan.action.move'), <MapPin />)]
    // B-W2a-73: a machine's card opens the machine problem with its tag (SCR-179); a retired one reports nothing.
    else if (result.kind === 'machine')
      actions = model.canReport ? [scanAnother, { label: t('scan.action.report'), icon: <Wrench />, onPress: () => send({ type: 'report', code: result.code }), heldReason: result.status === 'RETIRED' ? t('scan.machine.retired') : null }] : [scanAnother]
    // B-W2b-387: a carton's card opens its shipment at the packing bench while it is still there.
    else if (result.kind === 'carton') actions = model.canPack ? [scanAnother, { label: d('scanCard.openInPack'), icon: <Package />, onPress: () => send({ type: 'pack', code: result.code }), heldReason: opensAtBench(result) ? null : d('scanCard.shipped') }] : [scanAnother]
    else actions = [{ label: t('frame.home'), icon: <House />, onPress: () => send({ type: 'home' }) }, scanAnother]
  }

  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} actions={actions ? <FloorActionBar label={t('scan.title')} actions={actions} /> : undefined}>
      <div className="fw-floor-stack">
        <ScanInput
          label={t('scan.label')}
          hint={model.held ? t('tile.held.notice') : t('scan.hint')}
          scannedLabel={(code) => t('scan.read', { code })}
          keyboardLabel={t('scan.type')}
          disabled={Boolean(model.held)}
          camera={camera ? { scanner: camera, startLabel: t('scan.camera.start'), stopLabel: t('scan.camera.stop'), errorLabel: t('scan.camera.error') } : undefined}
          onScan={(code) => send({ type: 'scan', code })}
        />
        {model.loading ? (
          <div className="fw-floor-card" aria-busy="true">
            <p className="fw-floor-card-code">{model.loading}</p>
            <p className="fw-floor-muted">{t('scan.loading')}</p>
          </div>
        ) : result ? (
          <ResultCard result={result} t={t} locale={locale} timeZone={model.timeZone} onBasket={(code) => send({ type: 'basket', code })} />
        ) : (
          <p className="fw-floor-lead">{t('scan.empty')}</p>
        )}
        {model.recent.length > 0 ? (
          <section aria-labelledby="fw-floor-recent" className="fw-floor-stack">
            <h2 id="fw-floor-recent" className="fw-floor-subtitle">
              {t('scan.recent')}
            </h2>
            <FloorList label={t('scan.recent')}>
              {model.recent.map((scan, index) => (
                <FloorListRow
                  key={`${scan.code}-${index}`}
                  icon={scan.type ? CARD_ICON[scan.type] : <CircleSlash />}
                  tone={scan.type ? 'neutral' : 'warning'}
                  title={<span className="fw-floor-code">{scan.code}</span>}
                  meta={scan.type ? t(`label.${scan.type}`) : t('scan.recentNothing')}
                  status={floorTime(scan.at, { locale: formatLocale, timeZone: model.timeZone })}
                />
              ))}
            </FloorList>
          </section>
        ) : null}
      </div>
    </FloorFrameView>
  )
}

function ResultCard({ result, t, locale, timeZone, onBasket }: { result: ScanResult; t: Translate; locale: 'it' | 'en'; timeZone?: string; onBasket: (code: string) => void }) {
  switch (result.kind) {
    case 'page':
      return <PageBasketsCard page={result} t={t} onBasket={onBasket} />
    case 'hide':
      return <HideFacts card={result} t={t} locale={locale} />
    case 'workOrder':
      return <WorkOrderFacts card={result} t={t} locale={locale} timeZone={timeZone} />
    case 'location':
      return <LocationFacts card={result} t={t} />
    case 'machine':
      return <MachineFacts card={result} t={t} timeZone={timeZone} />
    case 'carton':
      return <CartonResult card={result} locale={locale} />
    case 'notOnFloor':
      return (
        <FloorState tone="info" icon={LABEL_ICON[result.type]} title={t('scan.notOnFloor.title', { type: t(`label.${result.type}`) })} text={t('scan.notOnFloor.body')}>
          <p className="fw-floor-card-code">{result.code}</p>
        </FloorState>
      )
    case 'cutTicket':
      // B-W2b-F16: a cut ticket's number scanned away from Fabric cutting (Home at another station, or here).
      return (
        <FloorState tone="info" icon={<Scissors />} title={t('scan.cutTicket.title')} text={t('scan.cutTicket.body')}>
          <p className="fw-floor-card-code">{result.code}</p>
        </FloorState>
      )
    case 'trolley':
      // B-W2b-F17: a trolley's label scanned away from the sewing line (Home at another station, or here).
      return (
        <FloorState tone="info" icon={<Truck />} title={t('scan.trolley.title')} text={t('scan.trolley.body')}>
          <p className="fw-floor-card-code">{result.code}</p>
        </FloorState>
      )
    case 'noPermission':
      return <FloorState tone="warning" icon={<CircleSlash />} title={t('scan.noPermission', { type: t(`labelPlural.${result.type}`) })} text={t('scan.noPermissionBody')} alert />
    case 'unknown':
      return (
        <FloorState tone="danger" icon={<CircleAlert />} title={t(`scan.unknown.${result.reason}.title`)} text={t(`scan.unknown.${result.reason}.body`)} alert>
          {result.code ? <p className="fw-floor-card-code">{result.code}</p> : null}
        </FloorState>
      )
    case 'unavailable':
      return <FloorState tone="warning" icon={<WifiOff />} title={t('scan.unavailable.title')} text={t('scan.unavailable.body')} alert />
  }
}

/** A printed design page's baskets, the reader's own first: one tap opens the one in their hands. */
function PageBasketsCard({ page, t, onBasket }: { page: Extract<ScanResult, { kind: 'page' }>; t: Translate; onBasket: (code: string) => void }) {
  const locale = useFloorFormatLocale()
  return (
    <section className="fw-floor-stack" aria-labelledby="fw-floor-page">
      <h2 id="fw-floor-page" className="fw-floor-subtitle">
        {t('scan.page.title')}
      </h2>
      <p className="fw-floor-lead">{t('scan.page.body', { count: page.baskets.length })}</p>
      {page.baskets.map((row) => (
        <BasketCardRow key={row.bundleId} look={rowLookOf(row, locale)} now={0} onOpen={() => onBasket(row.code)} />
      ))}
    </section>
  )
}

function Card({ type, code, status, statusTone, facts, flags, t }: { type: CardType; code: string; status?: string; statusTone?: FloorTone; facts: FloorFact[]; flags?: ReactNode; t: Translate }) {
  return (
    <section className="fw-floor-card" aria-labelledby="fw-floor-card-code">
      <header className="fw-floor-card-head">
        <span className="fw-floor-card-icon" aria-hidden="true">
          {CARD_ICON[type]}
        </span>
        <span className="fw-floor-card-title">
          <span className="fw-floor-card-type">{t(`label.${type}`)}</span>
          <span id="fw-floor-card-code" className="fw-floor-card-code">
            {code}
          </span>
        </span>
        {status ? (
          <span className="fw-floor-pill" data-tone={statusTone ?? 'neutral'}>
            {status}
          </span>
        ) : null}
      </header>
      {flags}
      <FloorFacts facts={facts} />
    </section>
  )
}

const decimalText = (value: string, locale: string) => {
  const number = Number(value)
  return Number.isFinite(number) ? floorNumber(number, locale, { maximumFractionDigits: 2 }) : value
}

function HideFacts({ card, t }: { card: HideCard; t: Translate; locale: 'it' | 'en' }) {
  const locale = useFloorFormatLocale()
  const lotTone: FloorTone = card.lot.qualityStatus === 'RELEASED' ? 'success' : card.lot.qualityStatus === 'QUARANTINE' ? 'warning' : 'danger'
  return (
    <Card
      type="hide"
      code={card.code}
      status={statusWord(t, 'hide', card.state)}
      statusTone={card.state === 'FULL' || card.state === 'PARTLY_CUT' ? 'success' : 'neutral'}
      t={t}
      flags={
        !card.lot.usable ? (
          <p className="fw-floor-notice" data-tone="danger" role="note">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CircleAlert />
            </span>
            {t('scan.hide.notUsable')}
          </p>
        ) : null
      }
      facts={[
        { label: t('scan.fact.item'), value: card.colour ? `${card.item} · ${card.colour}` : card.item },
        { label: t('scan.fact.area'), value: `${decimalText(card.area, locale)} ${card.areaUom}` },
        { label: t('scan.fact.grade'), value: card.grade ?? '—' },
        { label: t('scan.fact.thickness'), value: card.thicknessMm ? `${decimalText(card.thicknessMm, locale)} mm` : '—' },
        { label: t('scan.fact.shade'), value: card.shade ?? '—' },
        {
          label: t('scan.fact.lot'),
          value: (
            <>
              {card.lot.code}{' '}
              <span className="fw-floor-pill" data-tone={lotTone}>
                {statusWord(t, 'lot', card.lot.qualityStatus)}
              </span>
            </>
          ),
        },
        { label: t('scan.fact.crVi'), value: statusWord(t, 'crVi', card.lot.crViStatus) },
        { label: t('scan.fact.where'), value: card.onHand.length > 0 ? card.onHand.map((row) => row.location).join(', ') : t('scan.fact.nowhere') },
        { label: t('scan.fact.forWorkOrders'), value: card.workOrders.length > 0 ? card.workOrders.join(', ') : t('scan.fact.none') },
      ]}
    />
  )
}

function WorkOrderFacts({ card, t, timeZone }: { card: WorkOrderCard; t: Translate; locale: 'it' | 'en'; timeZone?: string }) {
  const locale = useFloorFormatLocale()
  return (
    <Card
      type="workOrder"
      code={card.number}
      status={statusWord(t, 'workOrder', card.status)}
      statusTone={card.status === 'IN_PROGRESS' ? 'info' : card.status === 'RELEASED' ? 'success' : 'neutral'}
      t={t}
      facts={[
        { label: t('scan.fact.style'), value: card.style },
        { label: t('scan.fact.batch'), value: card.batchNumber ?? '—' },
        { label: t('scan.fact.due'), value: card.dueDate ? floorDate(`${card.dueDate}T12:00:00Z`, { locale, timeZone }) : '—' },
        { label: t('scan.fact.colourways'), value: card.colourways.join(', ') || '—' },
        { label: t('scan.fact.pieces'), value: floorNumber(card.pieces, locale) },
        { label: t('scan.fact.toCut'), value: floorNumber(card.toCut, locale) },
        { label: t('scan.fact.sizesLeft'), value: card.sizesLeft.join(', ') || t('scan.fact.none') },
      ]}
    />
  )
}

function LocationFacts({ card, t }: { card: LocationCard; t: Translate }) {
  return (
    <Card
      type="location"
      code={card.code}
      status={statusWord(t, 'location', card.locationKind)}
      t={t}
      facts={[
        { label: t('scan.fact.name'), value: card.name },
        { label: t('scan.fact.path'), value: card.path.join(' › ') },
      ]}
    />
  )
}

/** A machine (B-W2a-73; design floor.scan "Machine (W2a): status and open job"): its state, where it is, its open job. */
function MachineFacts({ card, t, timeZone }: { card: MachineCard; t: Translate; timeZone?: string }) {
  const formatLocale = useFloorFormatLocale()
  // owr-a-gh-floor-data-4: the machine's class in the floor's language (before: the page's, English on an Urdu floor).
  const lang = useDataLanguage()
  const tone: FloorTone = card.status === 'RUNNING' ? 'success' : card.status === 'DOWN' ? 'warning' : card.status === 'DO_NOT_USE' ? 'danger' : card.status === 'UNDER_MAINTENANCE' ? 'info' : 'neutral'
  const flag = card.status === 'DO_NOT_USE' ? (card.locked ? 'locked' : 'doNotUse') : card.status === 'RETIRED' ? 'retired' : null
  return (
    <Card
      type="machine"
      code={card.code}
      status={statusWord(t, 'machine', card.locked && card.status === 'DO_NOT_USE' ? 'LOCKED' : card.status)}
      statusTone={tone}
      t={t}
      flags={
        flag ? (
          <p className="fw-floor-notice" data-tone={flag === 'retired' ? 'warning' : 'danger'} role="note">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              {flag === 'locked' ? <Lock /> : <OctagonX />}
            </span>
            {t(`scan.machine.${flag}`)}
          </p>
        ) : null
      }
      facts={[
        { label: t('scan.fact.machineType'), value: dataWords(card.type, 'CLASS', lang) },
        { label: t('scan.fact.makeModel'), value: card.makeModel ?? '—' },
        { label: t('scan.fact.station'), value: card.station ?? '—' },
        { label: t('scan.fact.line'), value: card.line ?? '—' },
        { label: t('scan.fact.since'), value: floorDateTime(card.statusSince, { locale: formatLocale, timeZone }) },
        { label: t('scan.fact.openJob'), value: card.openJob ? `${card.openJob.number} · ${statusWord(t, 'job', card.openJob.status)}` : t('scan.fact.noJob') },
        { label: t('scan.fact.openRequests'), value: floorNumber(card.openRequests, formatLocale) },
      ]}
    />
  )
}
