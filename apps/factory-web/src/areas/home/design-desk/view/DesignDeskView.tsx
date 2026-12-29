'use client'

import { Factory, Hourglass, Image as ImageIcon, Layers, Mic, MessageCircleQuestion, Play, Send, Check, Eye, type LucideIcon } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { dayOf, dayWord, shortDateOf, timeOf } from '../../../../lib/record-thread/parts/time'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { PictureViewer } from '../../../../lib/record-picture/view/PictureViewer'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { Note } from '../../../../lib/note/Note' // owr-s2-18 (M-19): the design's note, ONE paragraph
import { OfficeCard, OfficeEmpty, OfficeFlag, OfficeTiles, RowCard, RowCards, type OfficeTone } from '../../../../lib/orders-sheet/view/OfficeCards'
import { DrawingPagesWindow } from '../../../sales/orders/record/print/DrawingPagesWindow'
import { PlaceScanCodeWindow } from '../../../sales/orders/record/print/PlaceScanCodeWindow'
import { PrintStartWindow } from '../../../sales/orders/record/print/PrintStartWindow'
import type { DeskRead } from '../api'
import { cardPictureOf } from '../../../production/baskets/model'
import { basketMockupOf, departmentWordsOf, deskAnchorOf, deskAskOf, deskChatOf, deskHrefOf, deskMockupOf, deskTilesOf, floorAskOfDeskRow, floorListsOf, floorSubOf, type DeskAskCode, type DeskMockup, type DeskSection, type DeskTileKey } from '../model'
import type { CardDraft, FloorAnswer } from '../use-desk-send'
import { deskWayOf, deskWorkOf, deskYesOf, type DeskWork } from '../work'
import type { CellFile } from '../../../../lib/files-cell/model'
import { FilesWindow, type FilesDoor } from '../../../../lib/files-cell/view/FilesWindow'
// owr-s5-f1 (FLOOR finish audit row 1; P fplus.js:176-180): the order page's own doors and window for a floor ask passed to the customer.
import { floorAskDoorOf, type FloorAnswering } from '../../../sales/orders/record/production/floor-asks'
import { FloorAnswerWindow } from '../../../sales/orders/record/view/production/FloorAsks'
import { useFlowWords } from '../../../sales/orders/record/flow-words'
import type { FloorStart } from '../../../../lib/record-frame/chat-start'
import { DeskChat } from './DeskChat'
import { WayCard, YesCard } from './SideCards'
import { DropPlace, WorkCard } from './WorkCard'
import { LinkOnce } from '../../../../lib/link-once/LinkOnce' // gh-s1-ask-links
import './design-desk.css'
import { scrollWay } from '../../../../lib/less-motion/scroll-way'

const NO_DRAFT: CardDraft = { file: null, words: '', busy: false, problem: null }

/** The page's own words (messages/<locale>/design-desk.json). */
export const DESK_NS = 'design-desk'

export interface DesignDeskModel {
  readonly prefix: string
  readonly companyId: string | null
  /** The read: loading, failed (its words) or ready. */
  readonly read: { readonly status: 'loading' } | { readonly status: 'failed'; readonly problem: string } | { readonly status: 'ready'; readonly value: DeskRead }
  readonly pictures: ReadPictures | null
  /** Place the scan code… (production.print.start, or the designer on his orders). */
  readonly mayPlace: boolean
  /** I take it / Done — tell the worker (production.calls.answer). */
  readonly mayAnswer: boolean
  /** owb-of-lm1: Print and start the work… (production.print.start; the owner's yes for a designer): the tile, the button, the words. */
  readonly mayPrint?: boolean
  /** gh-b-45 (V02-P06#2): the reader holds the price grain (model seesPrices): no note, as it says "You see no price." */
  readonly seesPrices?: boolean
  /** The floor's ask being answered: its words, a file with them, a write running, a refusal. */
  readonly answer: FloorAnswer | null
  /** What stands on each card: the design dropped on it, the word to the office, how its send goes. */
  readonly drafts?: Readonly<Record<string, CardDraft>>
  /** The files window of a card (its files, the one to show first); null: closed. */
  readonly files?: { readonly work: DeskWork; readonly start: string | null } | null
  /** Look and download of a file, each through its own wall. */
  readonly fileDoor?: FilesDoor
  /** An ask being taken (its id), a refusal of the last take. */
  readonly taking: string | null
  readonly problem: string | null
  /** gh-s1-ask-links (glitch hunt E1): the design ask's link, once, when no e-mail carried it (the portal task only). */
  readonly linkOnce?: string | null
  /** Place the scan code… open on this order. */
  /** The order whose approved drawing gets its pages said; null or absent: that window is shut. */
  readonly pages?: string | null
  readonly place: string | null
  /** owb-of-lm1: Print and start the work… open on this order. */
  readonly print?: string | null
  /** owr-s2-5 (O6): the Mockup window open on this order (its picture big); null: closed. */
  readonly mockup?: DeskMockup | null
  /** owr-s2-5 (O4): a "Design not clear" ask being cleared ("It is clear now"), its id. */
  readonly clearing?: string | null
  /** owr-s5-f1: an ask whose "Ask the customer" is on its way (its id). */
  readonly relaying?: string | null
  /** owr-s5-f1: "The customer's answer" window (the order page's FloorAnswerWindow) open on an ask; null: closed. */
  readonly relayAnswer?: FloorAnswering | null
  /** This reader may send a design (band/model maySendDesign); a design being taken back (its id). */
  readonly maySend?: boolean
  readonly takingBack?: string | null
}

export interface DesignDeskActions {
  onRetry?: () => void
  onTake?: (callId: string) => void
  onAnswerOpen?: (callId: string) => void
  onAnswerWords?: (words: string) => void
  onAnswerFile?: (file: File | null) => void
  onAnswerSend?: () => void
  onAnswerClose?: () => void
  onPlace?: (orderId: string | null) => void
  /** `saved`: a page was said, so the desk reads again. */
  onPages?: (orderId: string | null, saved?: boolean) => void
  /** owb-of-lm1: Print and start the work… open on this order (S3's window). */
  onPrint?: (orderId: string | null) => void
  /** owr-s2-5 (O6): Mockup — the order's picture big; null closes it. */
  onMockup?: (mockup: DeskMockup | null) => void
  /** owr-s2-5 (O4): "It is clear now" on a "Design not clear" ask. */
  onClear?: (callId: string) => void
  /** owr-s5-f1 (P fplus.js:180): "Ask the customer" — the order page's act (its order's chat gets the factory's question). */
  onAskCustomer?: (row: DeskRead['floor'][number]) => void
  /** owr-s5-f1: "Give the answer to the floor…" opens the window; then its words, Give, Cancel. */
  onGiveOpen?: (row: DeskRead['floor'][number]) => void
  onGiveText?: (text: string) => void
  onGiveSend?: () => void
  onGiveClose?: () => void
  /** A design dropped on a card (null: taken out), the word to the office, Send. */
  onFile?: (work: DeskWork, file: File | null) => void
  onWords?: (work: DeskWork, words: string) => void
  onSend?: (work: DeskWork) => void
  /** The card's files: the window, at one of them; null: closed. All of them saved. */
  onFiles?: (open: { readonly work: DeskWork; readonly start: string | null } | null) => void
  onDownloadAll?: (work: DeskWork) => void
  /** The reader's own design that waits for the office: taken back. */
  onTakeBack?: (waits: { readonly passId: string; readonly version: number }) => void
}

/** owr-s5-f1 (P core.js ASK_STATE + fplus.js:50): the chip of each state — asked yellow, works on it blue, with the customer violet. */
const FLOOR_STATE_LOOK: Readonly<Record<DeskRead['floor'][number]['state'], { readonly tone: 'yellow' | 'blue' | 'violet'; readonly icon: LucideIcon }>> = {
  ASKED: { tone: 'yellow', icon: Hourglass },
  TAKEN: { tone: 'blue', icon: Play },
  WITH_CUSTOMER: { tone: 'violet', icon: Send },
}

const TILE_ICON: Readonly<Record<DeskTileKey, LucideIcon>> = { draw: ImageIcon, office: Eye, customer: Hourglass, floor: Factory }
const TILE_TONE: Readonly<Record<DeskTileKey, OfficeTone>> = { draw: 'violet', office: 'blue', customer: 'slate', floor: 'red' }
/** owr-s2-5: each floor ask's icon (prototype core.js ASKS_F: logo image · patch layers · to the patch team send · not clear eye · voice mic). */
const ASK_ICON: Readonly<Record<DeskAskCode, LucideIcon>> = { ASK_LOGO: ImageIcon, ASK_PATCH: Layers, ASK_TO_PATCH: Send, ASK_UNCLEAR: Eye, ASK_OTHER: Mic }

/**
 * The Design desk, the designer's day on one page: how much there is (To draw · The office looks · The customer looks · The floor asks, each a button to its
 * part), then the work itself on the left — a card per order, done on the card (WorkCard) — and on the right what the floor asks, what is on its way to a
 * yes, and what the customers said yes to, with its scan code. Nothing of a customer but its words the office passed on; no price. Draws its model;
 * fetches nothing.
 */
export function DesignDeskView({ model, actions }: { model: DesignDeskModel; actions?: DesignDeskActions }) {
  const t = useT(DESK_NS)
  const f = useFlowWords() // owr-s5-f1: the order page's words of its two doors
  const locale = useLocale()
  const today = dayOf(new Date())
  /** "today 09:05", "yesterday 16:20", "20 Dec". */
  const when = (at: string) => {
    const day = dayWord(dayOf(at), today, locale)
    return day.kind === 'date' ? shortDateOf(at, locale, today) : t(`when.${day.kind}`, { time: timeOf(at, locale) })
  }
  /** The same without the time of day. */
  const onDay = (at: string) => {
    const day = dayWord(dayOf(at), today, locale)
    return day.kind === 'date' ? shortDateOf(at, locale, today) : t(`day.${day.kind}`)
  }
  if (model.read.status === 'loading') return <Skeleton height={120} />
  if (model.read.status === 'failed')
    return (
      <Banner
        tone="danger"
        title={model.read.problem}
        action={
          <Button size="sm" onClick={() => actions?.onRetry?.()}>
            {t('retry')}
          </Button>
        }
      />
    )
  const read = model.read.value
  const prints = model.mayPrint === true
  const go = (section: DeskSection) => document.getElementById(deskAnchorOf(section))?.scrollIntoView({ block: 'start', behavior: scrollWay() })
  const picture = (id: string, number: string, source: 'order' | 'portalOrder' = 'order', size: 'board' | 'line' = 'board') => <RecordPicture source={source} recordId={id} number={number} size={size} read={model.pictures} />
  /** The basket a worker asks about: the design of its OWN line (an order's one picture can be another suit); a press opens it big. */
  const basketPicture = (row: DeskRead['floor'][number]) => {
    if (!row.basketCode) return undefined
    const drawn = row.picture ? cardPictureOf(row.basketCode, row.callId, row.picture) : null
    const small = <RecordPicture source="basket" recordId={row.callId} number={row.basketCode} size="board" picture={drawn?.picture ?? null} held={drawn?.held ?? null} />
    const big = basketMockupOf(model.prefix, row)
    return big ? (
      <button type="button" className="fw-desk-big" aria-label={t('work.big', { order: big.number })} title={t('mockup')} onClick={() => actions?.onMockup?.(big)}>
        {small}
      </button>
    ) : (
      small
    )
  }
  const talk = (row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }, number: string, floor?: FloorStart) => <DeskChat record={deskChatOf(row, number)} words={t('work.chat')} floor={floor} />
  /** The picture opens big. */
  const bigPicture = (row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }, number: string) => (
    <button type="button" className="fw-desk-big" aria-label={t('work.big', { order: number || t('asked.newOrder') })} title={t('mockup')} onClick={() => actions?.onMockup?.(deskMockupOf(model.prefix, row, number))}>
      {picture(row.id, number, row.kind === 'ORDER' ? 'order' : 'portalOrder')}
    </button>
  )
  const floor = floorListsOf(read)
  // The line under a floor card's title: the basket's number in mono (the prototype's), then the order's number and the time.
  const floorSub = (row: DeskRead['floor'][number], at: string | null) => {
    const rest = floorSubOf({ basketCode: null, label: row.label ?? null, orderNumber: row.orderNumber, department: departmentWordsOf(row.department, locale) }, at)
    return (
      <span className="fw-desk-sub">
        {row.basketCode ? <span className="fw-desk-code">{row.basketCode}</span> : null}
        {row.basketCode && rest ? ' · ' : ''}
        {rest}
      </span>
    )
  }
  const askText = (what: string): string => {
    const code = deskAskOf(what)
    return t(code ? `floor.what.${code}` : 'floor.what.other')
  }
  const askWords = (what: string) => {
    const code = deskAskOf(what)
    const Icon = code ? ASK_ICON[code] : MessageCircleQuestion
    return (
      <span className="fw-desk-what">
        <Icon size={14} aria-hidden /> {askText(what)}
      </span>
    )
  }
  // Chat beside a question answers it, for one who may (else it is a plain note for the floor).
  const floorStart = (row: DeskRead['floor'][number]): FloorStart => ({ ask: model.mayAnswer ? { callId: row.callId, basket: row.basketCode, what: askText(row.what) } : null })
  // owr-s5-f1: a floor ask's door, as the order page's FloorAskRows draws it (the same words, icons and rule).
  const floorDoor = (row: DeskRead['floor'][number]) => {
    const ask = floorAskOfDeskRow(row)
    const door = ask ? floorAskDoorOf(ask) : null
    if (door === 'ask')
      return (
        <Button size="sm" variant="secondary" heldReason={model.relaying ? f('owr.floorAsk.busy') : null} onClick={() => actions?.onAskCustomer?.(row)}>
          <Send size={14} aria-hidden /> {f('owr.floorAsk.askCustomer')}
        </Button>
      )
    if (door === 'answer')
      return (
        <Button size="sm" variant="primary" onClick={() => actions?.onGiveOpen?.(row)}>
          <Check size={14} aria-hidden /> {f('owr.floorAsk.giveAnswer')}
        </Button>
      )
    return null
  }
  const work = deskWorkOf(read)
  const way = deskWayOf(read)
  const yes = deskYesOf(read)
  const side = { when, onDay, hrefOf: (row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }) => deskHrefOf(model.prefix, row), picture: (id: string, number: string, source: 'order' | 'portalOrder') => picture(id, number, source, 'line') }
  const filesOf = (row: DeskWork): CellFile[] => row.files.map((file) => ({ ...file, status: 'AVAILABLE' }))
  const answering = model.answer ? (read.floor.find((row) => row.callId === model.answer!.callId) ?? null) : null
  // What the floor asks comes first; with nothing asked its card goes last, and the work leads.
  const floorCard = (
    <OfficeCard id={deskAnchorOf('floor')} icon={Factory} tone="red" quiet={read.floor.length === 0} title={t('floor.title')} count={read.floor.length}>
      {read.floor.length === 0 ? (
        <OfficeEmpty>{t('floor.none')}</OfficeEmpty>
      ) : (
        <RowCards>
          {floor.asks.map((row) => (
            <RowCard
              key={row.callId}
              tone={row.state === 'ASKED' ? 'red' : 'blue'}
              picture={basketPicture(row)}
              title={askWords(row.what)}
              sub={floorSub(row, when(row.since))}
              chip={
                <OfficeFlag tone={FLOOR_STATE_LOOK[row.state].tone} icon={FLOOR_STATE_LOOK[row.state].icon}>
                  {t(`floor.state.${row.state}`)}
                </OfficeFlag>
              }
            >
              {row.orderId ? talk({ kind: 'ORDER', id: row.orderId }, row.orderNumber ?? '', floorStart(row)) : null}
              {model.mayAnswer ? (
                <>
                  {row.state === 'ASKED' ? (
                    <Button size="sm" variant="secondary" heldReason={model.taking ? t('busy') : null} onClick={() => actions?.onTake?.(row.callId)}>
                      <Play size={14} aria-hidden /> {t('floor.take')}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="primary" onClick={() => actions?.onAnswerOpen?.(row.callId)}>
                    <Send size={14} aria-hidden /> {t('floor.answer')}
                  </Button>
                </>
              ) : null}
              {/* owr-s5-f1 (FLOOR finish audit row 1; P fplus.js:180 askCustBtns): the order page's ONE door — Ask the customer, then
                  Give the answer to the floor… (the server's `may`: sales, or the designer on the order). */}
              {floorDoor(row)}
            </RowCard>
          ))}
          {/* owr-s2-5 (O4; prototype office.js:79): the floor's "Design not clear" — a red card, Chat · Mockup · It is clear now. */}
          {floor.unclear.map((row) => (
            <RowCard
              key={row.callId}
              tone="red"
              problem
              picture={basketPicture(row)}
              title={askWords(row.what)}
              sub={floorSub(row, null)}
            >
              {row.orderId ? talk({ kind: 'ORDER', id: row.orderId }, row.orderNumber ?? '', floorStart(row)) : null}
              {model.mayAnswer ? (
                <Button size="sm" variant="secondary" heldReason={model.clearing ? t('busy') : null} onClick={() => actions?.onClear?.(row.callId)}>
                  <Check size={14} aria-hidden /> {t('floor.clear')}
                </Button>
              ) : null}
            </RowCard>
          ))}
        </RowCards>
      )}
    </OfficeCard>
  )
  return (
    <div className="fw-desk">
      <OfficeTiles
        label={t('tileTip')}
        tiles={deskTilesOf(read).map((tile) => ({ key: tile.key, count: tile.count, label: t(`tile.${tile.key}`), icon: TILE_ICON[tile.key], tone: TILE_TONE[tile.key], title: t('tileTip'), onClick: () => go(tile.to) }))}
      />
      {/* owr-s2-18 (look round 2, M-19; prototype office.js:89 `.note.info`): ONE paragraph — the bold lead, then the rest on its line.
          gh-b-45 (V02-P06#2): only for a reader who sees no price (it says so); one who holds the price grain reads no note. */}
      {model.seesPrices ? null : (
        <Note tone="info" icon={<ImageIcon aria-hidden />} lead={t('intro.lead')}>
          {`${t('intro.body')} ${prints ? t('intro.production') : t('intro.noProduction')}`}
        </Note>
      )}
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      {model.linkOnce ? (
        <Banner tone="warning" title={t('design.linkOnce')}>
          <LinkOnce url={model.linkOnce} />
        </Banner>
      ) : null}

      <div className="fw-desk-cols">
        <section id={deskAnchorOf('asked')} className="fw-desk-jobs" aria-label={t('work.title')}>
          {work.length === 0 ? (
            <div className="fw-desk-none">
              <OfficeEmpty>{t('work.none')}</OfficeEmpty>
            </div>
          ) : (
            work.map((row) => (
              <WorkCard
                key={row.key}
                work={row}
                draft={model.drafts?.[row.key] ?? NO_DRAFT}
                href={deskHrefOf(model.prefix, row)}
                picture={bigPicture(row, row.number ?? '')}
                talk={talk(row, row.number ?? row.subject ?? t('asked.newOrder'))}
                when={when}
                maySend={model.maySend === true}
                actions={{
                  onFile: (file) => actions?.onFile?.(row, file),
                  onWords: (words) => actions?.onWords?.(row, words),
                  onSend: () => actions?.onSend?.(row),
                  onLook: (fileId) => actions?.onFiles?.({ work: row, start: fileId }),
                  onDownloadAll: () => actions?.onDownloadAll?.(row),
                }}
              />
            ))
          )}
        </section>
        <div className="fw-desk-side">
          {read.floor.length > 0 ? floorCard : null}
          <WayCard rows={way} words={side} busy={model.takingBack ?? null} onTakeBack={(waits) => actions?.onTakeBack?.(waits)} />
          <YesCard done={yes.done} codes={yes.codes} words={side} mayPlace={model.mayPlace} prints={prints} onPlace={(id) => actions?.onPlace?.(id)} onPages={(id) => actions?.onPages?.(id)} onPrint={(id) => actions?.onPrint?.(id)} />
          {read.floor.length === 0 ? floorCard : null}
        </div>
      </div>

      {/* Done — tell the worker: one line the worker reads ("An answer for you"), if you want. */}
      <WindowShell
        open={model.answer !== null}
        onClose={() => actions?.onAnswerClose?.()}
        title={t('floor.window')}
        act={model.answer ? { words: t('floor.send'), onAct: () => actions?.onAnswerSend?.(), busy: model.answer.busy } : null}
        closeHeld={model.answer?.busy ? t('busy') : null}
      >
        {model.answer?.failed ? <Banner tone="danger" title={model.answer.failed} /> : null}
        {answering?.orderId && answering.workOrderId ? <DropPlace file={model.answer?.file ?? null} busy={model.answer?.busy === true} words={{ title: t('floor.drop'), hint: t('floor.dropHint'), out: t('work.takeOut') }} onFile={(file) => actions?.onAnswerFile?.(file)} /> : null}
        <Field label={t('floor.words')} hint={t('floor.wordsHint')}>
          <Textarea value={model.answer?.words ?? ''} rows={3} maxLength={500} onChange={(event) => actions?.onAnswerWords?.(event.target.value)} />
        </Field>
      </WindowShell>
      {/* A card's files: look, save one or all. */}
      {model.files ? <FilesWindow title={model.files.work.subject ?? model.files.work.number ?? t('asked.newOrder')} files={filesOf(model.files.work)} uploads={[]} door={model.fileDoor ?? {}} addHeld={null} filesInOrder={model.files.work.fileCount} start={model.files.start} onClose={() => actions?.onFiles?.(null)} /> : null}
      {/* S3's windows (the base's stubs, L10): where the scan code sits on each design page · Print and start the work. */}
      <DrawingPagesWindow open={typeof model.pages === 'string'} orderId={model.pages ?? ''} onClose={(saved) => actions?.onPages?.(null, saved)} />
      {model.companyId ? <PlaceScanCodeWindow open={model.place !== null} onClose={() => actions?.onPlace?.(null)} companyId={model.companyId} orderId={model.place ?? ''} /> : null}
      {model.companyId && prints ? <PrintStartWindow open={(model.print ?? null) !== null} onClose={() => actions?.onPrint?.(null)} companyId={model.companyId} orderId={model.print ?? ''} /> : null}
      {/* owr-s2-5 (O6): Mockup — the order's picture big (lib/record-picture's ONE viewer), the order's page beside it. */}
      {model.mockup ? <PictureViewer source={model.mockup.source} recordId={model.mockup.id} number={model.mockup.number} {...(model.mockup.held ? { picture: null, held: model.mockup.held } : { read: model.pictures })} prefix={model.prefix} recordHref={model.mockup.href} onClose={() => actions?.onMockup?.(null)} /> : null}
      {/* owr-s5-f1 (P fplus.js:177-179 fansModal): "The customer's answer" — the order page's own window, on the desk's ask. */}
      <FloorAnswerWindow
        model={{ asks: { value: [], problem: null }, busy: null, answering: model.relayAnswer ?? null }}
        actions={{ onAskCustomer: () => {}, onAnswerOpen: () => {}, onAnswerText: (text) => actions?.onGiveText?.(text), onAnswerSend: () => actions?.onGiveSend?.(), onAnswerClose: () => actions?.onGiveClose?.(), onRetry: () => {} }}
      />
    </div>
  )
}
