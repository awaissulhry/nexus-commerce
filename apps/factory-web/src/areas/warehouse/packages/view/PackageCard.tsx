import type { ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowLeftRight, Calendar, Check, Clock, Hand, Hourglass, Info, MapPin, MessageSquare, MoreHorizontal, Package, PackageOpen, Pause, Pencil, RotateCcw, Send, Shirt, Truck, X } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, FilterChip, Pill, RadioCard } from '@nexus/ui/primitives'
import { PAYER_CHOICES, type PayerChoice } from '@nexus/factory-domain/shipping-packages/rules'
import type { OfficeLine, OfficePackage, OfficePiece } from '../api'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import { goingOf, kindOf, mainOf, missingLines, packName, packingOf, payerOf, piecesToSend, picturesOf, pieceName, toPackOf, waysOf, type Choices } from '../model'
import { courierWords, placeShort, transportWords, unbilledWords, wayWords, type OfficeWords } from '../words'

/**
 * One package a customer asked for, as the office reads it: who, what, where to, with whom; what is not ready and what the app would send;
 * and the buttons. All is ready: "Yes", one press. Something is missing: the app picked its best answer, the main button says what it does.
 * Who may not answer reads whom to ask.
 */

export interface CardActions {
  readonly onYes: (pack: OfficePackage) => void
  readonly onSend: (pack: OfficePackage) => void
  readonly onChange: (pack: OfficePackage) => void
  readonly onNo: (pack: OfficePackage) => void
  readonly onPayer: (pack: OfficePackage, payer: PayerChoice) => void
  readonly onOther: (pack: OfficePackage, line: OfficeLine) => void
  readonly onFirst: (pack: OfficePackage, lineId: string, index: number) => void
  readonly onOffer: (pack: OfficePackage, lineId: string, index: number, on: boolean) => void
  readonly onDoSo: (pack: OfficePackage) => void
  readonly onKeep: (pack: OfficePackage) => void
  readonly onStop: (pack: OfficePackage, answer: 'STOP' | 'TOO_LATE') => void
  /** A change that waits for them is taken back at once; a yes asks first. */
  readonly onTakeBack: (pack: OfficePackage) => void
  readonly onAgain: (pack: OfficePackage) => void
}

export interface CardProps {
  readonly words: OfficeWords
  readonly prefix: string
  readonly pack: OfficePackage
  readonly choices: Choices
  /** Who pays the transport, as it was picked here. */
  readonly payer?: PayerChoice | undefined
  readonly busy: boolean
  /** This person plans shipments, so it answers. */
  readonly mayAnswer: boolean
  /** This person packs and sends. */
  readonly mayPack: boolean
  readonly late: boolean
  readonly marked?: boolean
  /** A shipment of it is on hold: "Pack…" says why. */
  readonly onHold?: boolean
  readonly actions: CardActions
  /** "Pack…" as a window of the page; without it the button opens the shipment. */
  readonly onPack?: (shipmentId: string, name: string) => void
  /** "Send pieces…": single pieces of a box in our warehouse leave with this package. */
  readonly onPieces?: (shipmentId: string, packageId: string) => void
}

const TONE = { STOP: 'is-stop', BENCH: 'is-bench', ASKED: '', WAITS: 'is-waits', PACK: 'is-pack', OVER: '' } as const

export function PackageCard({ words, prefix, pack, choices, payer, busy, mayAnswer, mayPack, late, marked, onHold = false, actions, onPack, onPieces }: CardProps) {
  const { t, day, at, isToday } = words
  const kind = kindOf(pack)
  const missing = missingLines(pack)
  const allReady = pack.pieces.ready >= pack.pieces.asked
  const going = goingOf(pack)
  const lost = unbilledWords(words, pack)
  const customer = pack.party.name
  const held = busy ? t('held.busy') : null
  const asked = pack.askedBy ? t('card.asked', { name: pack.askedBy.name, at: at(pack.askedAt) }) : t('card.askedNobody', { at: at(pack.askedAt) })
  const leaves = pack.leavesOn ?? pack.wantedOn
  return (
    <article id={`package-${pack.id}`} className={`fw-opk-card ${TONE[kind]}${kind === 'ASKED' ? (allReady ? ' is-ready' : ' is-missing') : ''}${marked ? ' is-marked' : ''}`} aria-label={`${customer} · ${packName(t, pack)}`}>
      <header className="fw-opk-head">
        <Pictures pack={pack} />
        <div className="fw-opk-who">
          <h3>
            {customer} · {packName(t, pack)}
          </h3>
          <p>
            {[`${t('card.pieces', { count: going.count })} ${t('card.orders', { count: going.orders.length })}`, asked].join(' · ')}
          </p>
          <p className="fw-opk-orders">
            {going.orders.map((order) => (
              <Link key={order.id} href={`${prefix}/sales/orders/${encodeURIComponent(order.id)}?tab=shipments`}>
                {order.number}
              </Link>
            ))}
          </p>
        </div>
        <span className="fw-opk-state">
          {late && (kind === 'ASKED' || kind === 'STOP' || kind === 'BENCH') ? (
            <Pill tone="danger" icon={<AlertTriangle size={13} aria-hidden />}>
              {t('card.late')}
            </Pill>
          ) : null}
          <StateChip {...{ words, pack, kind, allReady, onHold }} />
        </span>
      </header>
      <ul className="fw-opk-facts">
        <Fact icon={<MapPin size={15} aria-hidden />}>{pack.courier.kind === 'COLLECTS' ? t('facts.collects') : pack.to ? placeShort(pack.to) : t('facts.noPlace')}</Fact>
        <Fact icon={<Truck size={15} aria-hidden />}>{pack.courier.kind === 'COLLECTS' ? courierWords(t, pack) : `${courierWords(t, pack)}, ${transportWords(words, pack.transport)}`}</Fact>
        <Fact icon={<Calendar size={15} aria-hidden />}>{leaves === null ? t('facts.asSoon') : isToday(leaves) ? t('facts.today') : pack.leavesOn ? t('facts.leaves', { day: day(leaves) }) : day(leaves)}</Fact>
        {pack.word ? <Fact icon={<MessageSquare size={15} aria-hidden />}>“{pack.word}”</Fact> : null}
        {pack.warnings.map((warning, index) => (
          <li key={`${warning.code}-${index}`}>
            <Pill tone="warning" icon={<AlertTriangle size={13} aria-hidden />}>
              {warning.code === 'COURIER_NOT_ON_LIST' && !warning.value ? t('warn.COURIER_NOT_ON_LIST_open') : t(`warn.${warning.code}`, { order: warning.order?.number ?? '', value: warning.value ?? '' })}
            </Pill>
          </li>
        ))}
        {lost ? (
          <li>
            <Pill tone="danger" icon={<AlertTriangle size={13} aria-hidden />}>
              {lost}
            </Pill>
          </li>
        ) : null}
      </ul>
      {pack.news ? <News words={words} news={pack.news} /> : null}
      {kind === 'BENCH' && pack.proposal ? <Bench words={words} pack={pack} /> : null}
      {kind === 'ASKED' ? missing.map((line) => <MissingLine key={line.id} {...{ words, pack, line, choices, mayAnswer, actions }} />) : null}
      {pack.payerAsk && mayAnswer && kind === 'ASKED' ? <Payer {...{ words, pack, actions }} payer={payerOf(pack, payer)} /> : null}
      <footer className="fw-opk-foot">
        <p>
          <Info size={15} aria-hidden />
          <span>{footOf(words, pack, choices, mayAnswer, mayPack)}</span>
        </p>
        <div className="fw-opk-acts">{actsOf({ words, prefix, pack, choices, held, unsaid: pack.payerAsk !== null && payerOf(pack, payer) === null, mayAnswer, mayPack, actions, onPack, onPieces })}</div>
      </footer>
    </article>
  )
}

const Fact = ({ icon, children }: { readonly icon: ReactNode; readonly children: ReactNode }) => (
  <li>
    {icon}
    <span>{children}</span>
  </li>
)

export function PiecePicture({ piece, count, ready }: { readonly piece: Pick<OfficePiece, 'picture'>; readonly count?: number; readonly ready?: boolean }) {
  return (
    <span className="fw-opk-pic">
      {/* The words beside it say what the picture shows. */}
      {piece.picture ? <StoreImage src={piece.picture.url} alt="" loading="lazy" fallback={<Shirt size={20} aria-hidden />} /> : <Shirt size={20} aria-hidden />}
      {ready === undefined ? null : <span className={`fw-opk-pic-mark${ready ? ' is-ready' : ''}`}>{ready ? <Check size={11} aria-hidden /> : <Clock size={11} aria-hidden />}</span>}
      {count !== undefined && count > 1 ? <span className="fw-opk-pic-count">×{count}</span> : null}
    </span>
  )
}

function Pictures({ pack }: { readonly pack: OfficePackage }) {
  const { shown, more } = picturesOf(pack)
  return (
    <span className="fw-opk-pics" aria-hidden="true">
      {shown.map((entry) => (
        <PiecePicture key={entry.key} piece={entry.piece} count={entry.count} {...(pack.state === 'ASKED' ? { ready: entry.ready } : {})} />
      ))}
      {more > 0 ? <span className="fw-opk-more">+{more}</span> : null}
    </span>
  )
}

function StateChip({ words, pack, kind, allReady, onHold }: { readonly words: OfficeWords; readonly pack: OfficePackage; readonly kind: ReturnType<typeof kindOf>; readonly allReady: boolean; readonly onHold: boolean }) {
  const { t } = words
  if (onHold && kind === 'PACK')
    return (
      <Pill tone="danger" icon={<Pause size={13} aria-hidden />}>
        {t('card.onHold')}
      </Pill>
    )
  if (kind === 'WAITS')
    return (
      <Pill tone="warning" icon={<Hourglass size={13} aria-hidden />}>
        {t('card.waits', { customer: pack.party.name })}
      </Pill>
    )
  if (kind === 'PACK' || kind === 'STOP' || kind === 'BENCH') {
    const { by, now } = packingOf(pack)
    return (
      <Pill tone={kind === 'STOP' ? 'danger' : 'success'} icon={kind === 'STOP' ? <Hand size={13} aria-hidden /> : <Package size={13} aria-hidden />}>
        {by ? t('card.packing', { name: by }) : now ? t('card.packingHidden') : t('card.toPack')}
      </Pill>
    )
  }
  if (kind === 'OVER') return null
  return (
    <Pill tone={allReady ? 'success' : 'warning'} icon={allReady ? <Check size={13} aria-hidden /> : <Clock size={13} aria-hidden />}>
      {t('card.ready', { ready: pack.pieces.ready, all: pack.pieces.asked })}
    </Pill>
  )
}

/** Nobody said who pays the transport: one tap, and the next time for this customer it stands there already. */
function Payer({ words, pack, payer, actions }: { readonly words: OfficeWords; readonly pack: OfficePackage; readonly payer: PayerChoice | null; readonly actions: CardActions }) {
  const { t } = words
  return (
    <div className="fw-opk-payer" role="radiogroup" aria-label={t('payer.title')}>
      <Truck size={16} aria-hidden />
      <strong>{t('payer.title')}</strong>
      {PAYER_CHOICES.map((choice) => (
        <RadioCard key={choice} variant="row" name={`payer-${pack.id}`} selected={payer === choice} checked={payer === choice} onChange={() => actions.onPayer(pack, choice)} title={t(`payer.${choice}`, { customer: pack.party.name })} />
      ))}
    </div>
  )
}

/** They changed it after our answer: only what is new. */
function News({ words, news }: { readonly words: OfficeWords; readonly news: NonNullable<OfficePackage['news']> }) {
  const { t } = words
  const gone = news.gone.reduce((sum, share) => sum + share.quantity, 0)
  const parts = [...(news.added.length > 0 ? [t('card.againAdded', { count: news.added.length })] : []), ...(gone > 0 ? [t('card.againGone', { count: gone })] : []), ...news.fields.map((field) => t(`card.${field}`))]
  return parts.length > 0 ? (
    <p className="fw-opk-news">
      <ArrowLeftRight size={15} aria-hidden /> {t('card.again', { what: parts.join(', ') })}
    </p>
  ) : null
}

function Bench({ words, pack }: { readonly words: OfficeWords; readonly pack: OfficePackage }) {
  const { t } = words
  const proposal = pack.proposal!
  return (
    <div className="fw-opk-ask">
      <h4>
        <Hand size={16} aria-hidden /> {t('bench.title')}
      </h4>
      <ul className="fw-opk-bench">
        {proposal.lines.map((line) => {
          const old = pack.lines.find((entry) => entry.id === line.lineId)
          if (!old) return null
          const gone = `${old.quantity - line.keeps} × ${pieceName(old.piece)}`
          return <li key={line.lineId}>{line.instead ? t('bench.instead', { old: gone, new: `${line.instead.quantity} × ${pieceName(line.instead.piece)}` }) : t('bench.without', { old: gone })}</li>
        })}
      </ul>
      {proposal.words ? <p>{t('bench.said', { words: proposal.words })}</p> : null}
    </div>
  )
}

/** A piece that is not ready: the ways, the app's best one picked; and which of the others the customer may pick from. */
function MissingLine({ words, pack, line, choices, mayAnswer, actions }: { readonly words: OfficeWords; readonly pack: OfficePackage; readonly line: OfficeLine; readonly choices: Choices; readonly mayAnswer: boolean; readonly actions: CardActions }) {
  const { t, day, locale } = words
  const ways = waysOf(line, choices[line.id])
  const lacking = line.quantity - line.ready
  const goes = pack.pieces.asked - lacking
  const others = ways.filter((entry) => !entry.first && ways.some((first) => first.first && first.way.needsCustomer) && entry.way.answer !== 'SAME_PIECE')
  const piece = pieceName(line.piece)
  return (
    <div className="fw-opk-ask">
      <h4>
        <Clock size={16} aria-hidden />
        <span>
          <strong>{t('missing.title', { count: lacking, piece })}</strong> {[line.where ? t('missing.where', { place: line.where[locale] }) : null, line.readyOn ? t('missing.promised', { day: day(line.readyOn) }) : null, ways.length > 0 ? t('missing.ask') : t('missing.none')].filter(Boolean).join(' ')}
        </span>
      </h4>
      {ways.length > 0 ? (
        <div className="fw-opk-ways" role="radiogroup" aria-label={t('missing.ways', { piece })}>
          {ways.map(({ index, way, first }) => {
            const say = wayWords(words, way, goes)
            return (
              <RadioCard
                key={index}
                name={`way-${line.id}`}
                selected={first}
                checked={first}
                disabled={!mayAnswer}
                onChange={() => actions.onFirst(pack, line.id, index)}
                title={say.title}
                description={say.under}
                {...(way.instead ? { aside: <PiecePicture piece={way.instead.piece} /> } : {})}
              />
            )
          })}
        </div>
      ) : null}
      {mayAnswer ? (
        <div className="fw-opk-also">
          {others.length > 0 ? <span>{t('missing.also')}</span> : null}
          {others.map(({ index, way, offered }) => (
            <FilterChip key={index} checked={offered} onClick={() => actions.onOffer(pack, line.id, index, !offered)}>
              {wayWords(words, way, goes).title}
            </FilterChip>
          ))}
          {line.piece.madeToMeasure || line.place !== 'FACTORY' ? null : (
            <Button size="sm" variant="quiet" onClick={() => actions.onOther(pack, line)}>
              {t('missing.other')}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}

function footOf({ t, at }: OfficeWords, pack: OfficePackage, choices: Choices, mayAnswer: boolean, mayPack: boolean): string {
  const customer = pack.party.name
  switch (kindOf(pack)) {
    case 'STOP':
      return mayAnswer ? t('foot.STOP') : t('foot.noRight')
    case 'BENCH':
      return !mayAnswer ? t('foot.noRight') : pack.proposal?.by ? t('foot.BENCH', { name: pack.proposal.by }) : t('foot.BENCH_hidden')
    case 'WAITS':
      return !pack.answer ? t('foot.WAITS') : pack.answer.by ? t('card.sentBy', { name: pack.answer.by.name, at: at(pack.answer.at) }) : t('card.sentAt', { at: at(pack.answer.at) })
    case 'PACK': {
      const { by, now, packed, all } = packingOf(pack)
      const single = piecesToSend(pack)
      if (single && toPackOf(pack) === null) return mayPack ? t('foot.PIECES', { count: single.pieces, number: single.number }) : t('foot.packRight')
      return !mayPack ? t('foot.packRight') : by ? t('card.packing', { name: by }) : now ? t('card.packingHidden') : packed > 0 ? t('foot.PART', { count: packed, all }) : t('foot.PACK')
    }
    case 'OVER':
      return pack.answer?.words ? t('card.yours', { words: pack.answer.words }) : ''
    default: {
      if (!mayAnswer) return t('foot.noRight')
      const main = mainOf(pack, choices)
      return main === 'YES' ? t('foot.YES', { count: pack.pieces.asked }) : t(`foot.${main ?? 'WAITS'}`, { customer })
    }
  }
}

function actsOf({ words, prefix, pack, choices, held, unsaid, mayAnswer, mayPack, actions, onPack, onPieces }: Pick<CardProps, 'words' | 'prefix' | 'pack' | 'choices' | 'mayAnswer' | 'mayPack' | 'actions'> & { readonly held: string | null; /** Nobody said yet who pays the transport: the answer waits for that one tap. */ readonly unsaid: boolean; readonly onPack: CardProps['onPack']; readonly onPieces: CardProps['onPieces'] }): ReactNode {
  const { t } = words
  const kind = kindOf(pack)
  const here = toPackOf(pack)
  const shipment = here ?? pack.shipments[0] ?? null
  const shipmentHref = shipment ? `${prefix}/warehouse/shipments/${encodeURIComponent(shipment.shipmentId)}` : null
  const change = (
    <Button heldReason={held} onClick={() => actions.onChange(pack)}>
      <Pencil size={14} aria-hidden /> {t('act.change')}
    </Button>
  )
  const more = (items: (MenuItemDef | null)[]) => {
    const shown = items.filter((item): item is MenuItemDef => item !== null)
    return shown.length > 0 ? <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" items={shown} triggerProps={{ 'aria-label': `${t('card.more')}: ${packName(t, pack)}` }} /> : null
  }
  const open: MenuItemDef | null = shipmentHref ? { id: 'open', label: t('act.open'), icon: <Package size={14} aria-hidden />, href: shipmentHref } : null
  const waiting = piecesToSend(pack)
  const pieces =
    onPieces && mayPack && waiting ? (
      <Button {...(here ? {} : { variant: 'primary' as const })} onClick={() => onPieces(waiting.shipmentId, pack.id)}>
        <PackageOpen size={14} aria-hidden /> {t('act.pieces')}
      </Button>
    ) : null
  if (kind === 'PACK')
    return (
      <>
        {pieces}
        {pieces && !here ? null : onPack && mayPack && here ? (
          <Button variant="primary" onClick={() => onPack(here.shipmentId, `${pack.party.name} · ${packName(t, pack)}`)}>
            <Package size={14} aria-hidden /> {t('act.pack')}
          </Button>
        ) : shipmentHref ? (
          <Button asChild {...(mayPack ? { variant: 'primary' as const } : {})}>
            <Link href={shipmentHref}>
              <Package size={14} aria-hidden /> {t(mayPack ? 'act.pack' : 'act.open')}
            </Link>
          </Button>
        ) : null}
        {mayAnswer
          ? more([
              pack.may.change ? { id: 'change', label: t('act.change'), icon: <Pencil size={14} aria-hidden />, onSelect: () => actions.onChange(pack) } : null,
              pack.may.takeBack ? { id: 'back', label: t('act.takeBackYes'), icon: <RotateCcw size={14} aria-hidden />, onSelect: () => actions.onTakeBack(pack) } : null,
              onPack ? open : null,
            ])
          : null}
      </>
    )
  if (kind === 'OVER')
    return (
      <>
        {pack.may.openAgain ? (
          <Button heldReason={held} onClick={() => actions.onAgain(pack)}>
            <RotateCcw size={14} aria-hidden /> {t('act.again')}
          </Button>
        ) : null}
        {more([open])}
      </>
    )
  if (!mayAnswer) return more([open])
  if (kind === 'STOP')
    return (
      <>
        <Button heldReason={held} onClick={() => actions.onStop(pack, 'TOO_LATE')}>
          {t('act.tooLate')}
        </Button>
        <Button variant="primary" heldReason={held} onClick={() => actions.onStop(pack, 'STOP')}>
          <Hand size={14} aria-hidden /> {t('act.stop')}
        </Button>
        {more([open])}
      </>
    )
  if (kind === 'BENCH')
    return (
      <>
        <Button heldReason={held} onClick={() => actions.onKeep(pack)}>
          {t('act.keep')}
        </Button>
        {pack.may.change ? change : null}
        <Button variant="primary" heldReason={held} onClick={() => actions.onDoSo(pack)}>
          <Check size={14} aria-hidden /> {t('act.doSo')}
        </Button>
        {more([open])}
      </>
    )
  if (kind === 'WAITS')
    return (
      <>
        {pack.may.takeBack ? (
          <Button heldReason={held} onClick={() => actions.onTakeBack(pack)}>
            <RotateCcw size={14} aria-hidden /> {t('act.takeBack')}
          </Button>
        ) : null}
        {more([pack.may.change ? { id: 'change', label: t('act.change'), icon: <Pencil size={14} aria-hidden />, onSelect: () => actions.onChange(pack) } : null, pack.may.no ? { id: 'no', label: t('act.no'), icon: <X size={14} aria-hidden />, onSelect: () => actions.onNo(pack) } : null, open])}
      </>
    )
  const main = mainOf(pack, choices)
  return (
    <>
      {pack.may.no ? (
        <Button heldReason={held} onClick={() => actions.onNo(pack)}>
          {t('act.no')}
        </Button>
      ) : null}
      {pack.may.change ? change : null}
      {main === 'SEND_CHANGE' ? (
        <Button variant="primary" heldReason={held ?? (unsaid ? t('held.payer') : null)} onClick={() => actions.onSend(pack)}>
          <Send size={14} aria-hidden /> {t('act.send')}
        </Button>
      ) : (
        <Button variant="primary" heldReason={held ?? (main === 'PICK' ? t('held.pick') : unsaid ? t('held.payer') : null)} onClick={() => actions.onYes(pack)}>
          <Check size={14} aria-hidden /> {t(main === 'YES_WITH' ? 'act.yesWith' : 'act.yes')}
        </Button>
      )}
    </>
  )
}
