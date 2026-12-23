'use client'

import { useState, type ReactNode } from 'react'
import { SendDesignDoor } from './overview/FlowParts'
import { sectionMarkOf } from '../marks' // owb-of-lm2: the design's section marks (owr-s2-27: the answer line's tone is the design's own, files-answer.ts)
import { AnswerLine } from '../../../../../lib/record-sections/Kit' // owb-of-lm8
import { Download, FileArchive, FileText, Image as ImageIcon, ShieldAlert } from 'lucide-react'
import type { MenuItemDef } from '@nexus/ui/components'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { dayWords } from '../../../../../lib/record-thread/files-view/day' // fx5w (W-11): the app's day words
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { AddFilesButton, FILES_VIEW_NS, OrderFilesBody, ORDER_FILES_NS, type FilesViewActions } from '../../../../../lib/record-thread/files-view/view/FilesView'
import { OrderAfterPrintNotice } from './AfterPrintNotice' // s3-files (N31): the customer changed a file after the print
import type { OrderFilesModel } from '../../../../../lib/record-thread/files-view/model'
// F-OF-101 (order FILES tab, 10-design §1–§5): the tab's one answer, the Files section's answer and its counted line, from the same read.
import { filesAnswerOf, orderChoosableOf, orderCountedOf, orderSectionsOf, tabAnswerOf, type OrderFilesRead } from '../../../../../lib/record-thread/files-view/model'
import { useRecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import type { Order } from '../../api'
import type { SectionId } from '../production/layout'
import type { OrderRecordModel } from '../record-model'
import { copyLinkTo } from '../shipments/view/hrefs'
import { LineMenuButton } from './LineMenu'
import { Section } from '../../../../../lib/record-sections/Kit' // F-OF-101: the Production kit, in place (Kit.tsx untouched; its Section draws the ONE ⓘ)
// F-OF-201 (order FILES tab W2): "Waiting for files" (#asks) — owr-s2-11 (M-59): above the files at every size, as the design.
import { useSearchParams } from 'next/navigation'
import { ASKS_NS, AskButton, AsksBody, useAsksAnswer } from '../../../../../lib/record-thread/files-view/asks/view/AsksBody'
import type { AsksState } from '../../../../../lib/record-thread/files-view/asks/asks'
import type { OrderFlowActions, OrderFlowModel } from '../band/model' // owb-of6 step 4: Download all (of1's zip)
import { useFlowWords } from '../flow-words'
import { pictureChangeOf } from '../../../../../lib/order-message/model' // N9 (Session 3)
import { OrderPictureWindow } from '../../../../../lib/record-picture/OrderPictureWindow' // owr-s2-13 (M-59): the head's picture door
import { filesAnswerOfDesign } from '../files-answer' // owr-s2-27 (look round 3 M-59): the design's answer line
import { customerNameOf } from '../../../../../lib/order-cells/customer-name' // owr-s2-37a: the ONE rule
import { useLineLabels } from '../../../../../lib/order-lines/line-label' // owr-s2-waits2 (L-8)
import { askWaitLinesOf } from '../overview/waits' // owr-s2-f3 (row 34): the lines that still wait for a file — the waiting list's own rule
import type { AskWaitLine } from '../../../../../lib/record-thread/files-view/asks/asks'

/**
 * F-SA-237 (sales page plan N9, picks P14, R7; 10-order-page §2.7) — Files: every file of the order by where it comes from, the SAME
 * body as the thread's Files window on this order, from the SAME walled read (`GET /sales/orders/:orderId/files`): who can see each
 * file, where it sits, "also on …" as the read names it, Open through the order's own route, Open in the conversation (the dock shows
 * and scrolls to the message), Download N · Share N own; "N files you cannot open", counted, never named. F-OP-125–127: the files are
 * cards with lazy previews, and Open shows them in the ONE viewer the body draws from the page's container (← / → every file in display
 * order; body data only when asked, its opening recorded; Esc gives the focus back to the card; "Go to message" shows it in the dock).
 *
 * F-OF-101 (order FILES tab, 10-design §1–§5; plan D1): the tab's LAYOUT — its root is the Production kit's size container (`fw-pt`, the
 * sections choose by the room the tab has, never the screen: the thread dock opening or closing re-lays it at once). Under the tab's one
 * answer (a DS Banner, no card), the Files section (#files): h2 · its answer ("23 files · 13 shared with <customer> · newest 21 Nov") ·
 * [Add files…] (F-OF-103; hidden without the right) · ⋯ (Choose all · Download all · Copy link to Files) · ONE ⓘ (what it means and its
 * keys, nowhere else); the counted line, the groups and the upload window are the body's (the same in the order's thread window).
 * Draws its model; reads nothing.
 */
export function FilesTab({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: { readonly files?: FilesViewActions; /* owb-of6 */ readonly flow?: OrderFlowActions; /* s3-files: after "Seen" */ readonly onReload?: () => void } }) {
  const frame = useRecordFrame()
  const files: OrderFilesModel = model.files ?? { read: null, problem: null, selected: [], canShare: false }
  const showMessage = (messageId: string) => {
    frame?.showThread?.()
    // The docked thread draws the message; scroll to it once it is there.
    window.setTimeout(() => {
      const target = document.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`)
      target?.scrollIntoView({ block: 'center' })
      target?.focus()
    }, 120)
  }
  const party = order.party ? { name: customerNameOf(order.party) } : null // owr-s2-37a step 1 (M-59 chip): the short name
  // F-OF-201: the band only once the read sends `asks` (S2); `?tab=files&ask=<id>` marks its row.
  const askParam = useSearchParams()?.get('ask') ?? null
  const asks = files.read && !files.problem && files.read.asks !== undefined && files.asks ? { read: files.read, state: { ...files.asks, focus: askParam } } : null
  // owr-s2-13 (M-59; prototype files.js `filesTab` head "The picture of the order…"): the band's ONE window, here too — for who may change the
  // picture (the flow's save: orders.manage), with its upload port (step 3).
  const [pictureOpen, setPictureOpen] = useState(false)
  const picture = model.flow?.picture.save ? model.flow.picture : null
  // The designs are here: they go to the customer from here too, all in one question; an approved one, or one of an order that ended, is not asked again.
  const design = model.flow?.design
  const send = design && design.may && !design.held && design.state !== 'APPROVED' && order.status !== 'CANCELLED' && order.status !== 'CLOSED' ? <SendDesignDoor key="send-design" design={design} onSend={actions?.flow?.onSendDesign} bare /> : null
  // owr-s2-f3 (row 34; P files.js:25-31): the lines that still wait for a file — rows of Waiting for files, counted in the answer line.
  const lineLabels = useLineLabels(order.lines) // owr-s2-waits2 (look L-8; P files.js:30): each waiting line named "Race suit 3"
  const waits = askWaitLinesOf(order, model.flow?.legs, lineLabels)
  return (
    <WithMessages namespaces={ORDER_FILES_NS}>
      <div className="fw-pt fw-of fw-ft-heads">
        {files.read && !files.problem && <FilesHead read={files.read} marked={model.flow} waits={waits.length} />}
        {/* s3-files (N31; picture 14): the customer changed a file after the print — above "Waiting for files", until Seen. */}
        <OrderAfterPrintNotice order={order} model={model} actions={actions} />
        <div className={`fw-of-z${asks ? ' has-asks' : ''}`}>
          {asks && <AsksSection read={asks.read} state={asks.state} actions={actions?.files} customer={party?.name ?? null} marked={model.flow} waits={waits} />}
          <FilesSection files={files} party={party} actions={actions?.files} zip={model.flow?.zip ?? null} onZip={actions?.flow?.onZip} onPicture={picture ? () => setPictureOpen(true) : undefined} send={send} flow={!!model.flow}>
            {/* owr-s2-13 (M-59): the windows' second line is "<number> · <subject>" (the subject the customer gave). */}
            {/* s3-files: the tile the notice names says "Changed after the print"; the viewer's Download all is the head's ONE zip. */}
            <OrderFilesBody model={{ ...files, subject: model.flow?.subject ?? null, changedAfterPrint: order.customerFileChangedAfterPrint?.fileId ?? null }} party={party} actions={{ ...actions?.files, onOrderMessage: showMessage, ...(actions?.flow?.onZip ? { onDownloadAll: actions.flow.onZip } : {}) }} />
          </FilesSection>
        </div>
      </div>
      {picture && picture.save ? (
        <OrderPictureWindow
          open={pictureOpen}
          onClose={() => setPictureOpen(false)}
          number={order.number}
          subject={model.flow?.subject ?? null}
          record={{ source: 'order', recordId: order.id, read: picture.read }}
          now={{ fileId: picture.fileId, version: order.version }}
          choices={picture.choices}
          save={picture.save}
          upload={picture.upload ?? null}
          onSaved={() => actions?.flow?.onPictureSaved?.()}
          changed={pictureChangeOf(order) /* N9 (owner round 2026-12-17, Session 3) */}
        />
      ) : null}
    </WithMessages>
  )
}

/** F-OF-201: the kit's Section for "Waiting for files" (#asks) — its answer, [Ask for a file…], ⋯ and ONE ⓘ; the rows are the band's. */
const asksKitId = (id: 'asks'): SectionId => id as string as SectionId

function AsksSection({ read, state, actions, customer, marked, waits }: { read: OrderFilesRead; state: AsksState; actions?: FilesViewActions | undefined; customer: string | null; /** owb-of-lm2: the real page (the flow's reads) draws the design's mark. */ marked?: unknown; /** owr-s2-f3 (row 34) */ waits: readonly AskWaitLine[] }) {
  const t = useT(ASKS_NS)
  const answer = useAsksAnswer(read, state, waits.length) // fx5w (W-03): the one line; owr-s2-f3: none while a line waits (P)
  // owr-s2-f3 (row 34; P files.js:33 `n: asks.length + waits.length`): on the real page the section counts its rows, the waiting lines too.
  const count = (read.asks ?? []).filter((ask) => ask.words !== null).length + (read.customerAsks ?? []).length + waits.length
  const items: MenuItemDef[] = [{ id: 'copy-link', label: t('band.menu.copyLink'), onSelect: () => copyLinkTo('asks') }]
  const info = (
    <>
      <p>{t('band.info.what')}</p>
      <p>{t('band.info.who')}</p>
    </>
  )
  return (
    <Section id={asksKitId('asks')} {...sectionMarkOf(marked, 'asks', count || null)} title={t('band.title')} answer={answer} buttons={[<AskButton key="ask" state={state} onAsk={actions?.onAskNew} />]} more={marked ? undefined /* owr-s2-27 (M-59): the design's head is the button and the ⓘ */ : <LineMenuButton label={t('band.menu.label')} items={items} />} info={info}>
      <AsksBody read={read} state={state} actions={actions} customer={customer} waits={waits} />
    </Section>
  )
}

/** F-OF-101: the kit's Section names the addresses of the tabs it was made for in its type; this tab's pass through it as they are. */
const filesKitId = (id: 'files'): SectionId => id as string as SectionId

/**
 * F-OF-101 (10-design §3): the tab's one answer above its sections — "3 files are asked for · 1 arrived — check it · 23 files on this
 * order." — in the case's tone, ONE full stop (fx5w W-01). fx5w (W-06): Read-only is said once, by the page's own banner (as the
 * Shipments tab), not again here.
 */
function FilesHead({ read, marked, waits }: { read: OrderFilesRead; /** owb-of-lm8: the real page (the flow's reads) draws the design's answer line. */ marked?: unknown; /** owr-s2-f3 (row 34): the lines that still wait */ waits: number }) {
  const t = useT(FILES_VIEW_NS)
  const f = useFlowWords() // owr-s2-27: the design's answer words
  const locale = useLocale()
  const answer = tabAnswerOf(read, orderCountedOf(read, orderSectionsOf(read)))
  const icon = answer.tone === 'warning' ? <ShieldAlert size={18} aria-hidden /> : <FileText size={18} aria-hidden />
  const words = answer.parts.map((part) => t(part.key, part.params?.date ? { ...part.params, date: dayWords(String(part.params.date), locale) } : part.params)).join(' · ')
  // owb-of-lm8 (LOOK MATCH; prototype files.js answerLine): on the real page ONE tinted answer line in the case's tone.
  // owr-s2-27 (look round 3 M-59): in the design's words and tone — "<b>1 file.</b> No file is missing." (filesAnswerOfDesign).
  if (marked) {
    const design = filesAnswerOfDesign(read, waits)
    return (
      <AnswerLine icon={design.tone === 'red' ? <ShieldAlert aria-hidden /> : <FileText aria-hidden />} tone={design.tone}>
        <b>{`${design.bold.map((part) => f(part.key, part.params)).join(' · ')}.`}</b>
        {design.tail ? <> {f(design.tail.key, design.tail.params)}</> : null}
      </AnswerLine>
    )
  }
  return <Banner className="fw-of-head" tone={answer.tone} icon={icon} title={`${words}.`} />
}

/**
 * F-OF-101 (10-design §5): the Files section (#files) — its answer in the reader's own numbers, its ⋯ and its ⓘ; the body below. The
 * menu's acts are the body's own (choose, download): one path per job.
 */
function FilesSection({ files, party, actions, zip = null, onZip, onPicture, send = null, flow = false, children }: { files: OrderFilesModel; party: { readonly name: string } | null; actions?: FilesViewActions | undefined; /* owb-of6 step 4 */ zip?: OrderFlowModel['zip'] | null; onZip?: (() => void) | undefined; /* owr-s2-13 (M-59) */ /** "Send the design…", for who may send one that is there. */ send?: ReactNode; onPicture?: (() => void) | undefined; /** owr-s2-27: the real page (the flow's reads) draws the design's head */ flow?: boolean; children: ReactNode }) {
  const t = useT(FILES_VIEW_NS)
  const f = useFlowWords() // owb-of6
  const o = useT('orders')
  const locale = useLocale()
  const read = files.problem ? null : files.read
  const sections = read ? orderSectionsOf(read) : []
  const counted = read ? orderCountedOf(read, sections) : null
  const choosable = orderChoosableOf(sections).map((file) => file.id)
  const answer = read ? filesAnswerOf(sections) : null
  const words: string[] = []
  if (answer && answer.count > 0) {
    words.push(t('answer.count', { count: answer.count }))
    if (party) words.push(answer.shared > 0 ? t('answer.shared', { count: answer.shared, party: party.name }) : t('answer.noneShared', { party: party.name }))
    if (answer.newest) words.push(t('answer.newest', { date: dayWords(answer.newest, locale) /* fx5w (W-11) */ }))
  } else if (answer) words.push(counted && counted.locked > 0 ? t('answer.noneOpen') : files.may?.upload ? t('answer.emptyAdd') : t('order.empty.title'))
  const items: MenuItemDef[] = []
  if (choosable.length > 0) items.push({ id: 'choose-all', label: t('select.all', { count: choosable.length }), onSelect: () => actions?.onOrderSelect?.(choosable) })
  // owb-of6 step 4 (design § 5p point 1; L5): Download all is ONE zip of what this reader may open (of1) — the head's button; the ⋯ keeps
  // today's file-by-file download only where the page has no zip door (a design case).
  const zipping = !!onZip && choosable.length > 0
  if (choosable.length > 1 && !zipping) items.push({ id: 'download-all', label: t('menu.downloadAll', { count: choosable.length }), onSelect: () => actions?.onOrderBulk?.('download', choosable) })
  items.push({ id: 'copy-link', label: t('menu.copyLink'), onSelect: () => copyLinkTo('files') })
  // owr-s2-13 (M-59; prototype files.js `filesTab` head: "The picture of the order…" · "Download all" · "+ Add a file…"): the design's order —
  // the ONE zip, then "+ Add a file…" (hidden without the right: the read's `may`, else the session's; allowed on a closed order, L2).
  // owr-s2-27 (look round 3 M-59; prototype files.js:37 `sbtn`): on the real page the head's three are the design's plain buttons (the picture,
  // Download with its download icon, + Add a file…), no ⋯ and no answer line while the section has files (the tab's answer line says it).
  const plain = flow ? 'secondary' : 'quiet'
  const buttons = [
    ...(onPicture
      ? [
          <Button key="picture" size="sm" variant={plain} className="fw-ft-wide" onClick={() => onPicture()}>
            <ImageIcon size={14} aria-hidden /> {t('files.picture')}
          </Button>,
        ]
      : []),
    // The designs are here: they go to the customer from here too.
    ...(send ? [send] : []),
    ...(zipping
      ? [
          <Button key="zip" size="sm" variant={plain} heldReason={zip?.busy ? f('zip.busy') : null} onClick={() => onZip?.()}>
            {flow ? <Download size={14} aria-hidden /> : <FileArchive size={14} aria-hidden />} {f('zip.all')}
          </Button>,
        ]
      : []),
    // s3-files (N31; picture 14): "Add files" opens the device's chooser — the files go at once on the order, nothing to fill in.
    ...(files.may?.upload && actions?.onOrderAdd && !files.problem ? [<AddFilesButton key="add" label={t('tiles.add')} held={files.busy ? t('upload.busy') : null} onFiles={(picked) => actions?.onOrderAdd?.(picked)} />] : []),
  ]
  const info = (
    <>
      <p>{t('info.files')}</p>
      <p>{t('info.doors')}</p>
      <p>{t('info.keys')}</p>
    </>
  )
  return (
    <Section id={filesKitId('files')} {...sectionMarkOf(zip, 'files', read?.total || null /* s3-files (picture 14): "Files 7", the answer line's number */)} title={o('files.title')} answer={words.length > 0 && !(flow && answer && answer.count > 0) ? words.join(' · ') : null} buttons={buttons} more={flow ? undefined : <LineMenuButton label={t('menu.label')} items={items} />} info={info}>
      {/* owb-of6 step 4: the zip's own line — the files it left out (x-left-out: priced without the grain, locked body data), a refusal. */}
      {zip?.problem ? <Banner tone="danger" title={f(zip.problem) /* gh-s1-money-tab (C6): always a key of ours */} /> : null}
      {zip && zip.leftOut !== null && zip.leftOut > 0 ? <p className="fw-pt-quiet">{f('zip.leftOut', { count: zip.leftOut })}</p> : null}
      {zip?.missing ? <p className="fw-pt-quiet">{f('zip.missing', { count: zip.missing })}</p> : null /* gh-s1-money-tab (C7) */}
      {children}
    </Section>
  )
}
