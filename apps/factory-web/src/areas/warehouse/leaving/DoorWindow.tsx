'use client'

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, DoorOpen, Printer } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, Spinner } from '@nexus/ui/primitives'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { COLLECTION_LIMITS } from '@nexus/factory-domain/shipping/collection/rules'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { tickKeyOf, warningWordsIn } from '../../../lib/window-shell/override'
import { StopAnswer } from '../../../lib/window-shell/view/StopAnswer'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { useWindowWords } from '../../../lib/window-shell/words'
import { WithMessages } from '../../../record-panels/i18n'
import { readLabelsOwed } from '../../../record-panels/labels-owed/api'
import { LabelsOwed } from '../../../record-panels/labels-owed/LabelsOwed'
import { useStepUp } from '../../quality/_shared/hooks'
import { QualityMessages, StepUpDialog } from '../../quality/_shared/parts'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { BorderPapers } from '../papers-needed/BorderPapers'
import { labelsPdf, printLabels, readBoxLabel } from '../shipments/box-label/api'
import { readCollection } from '../shipments/collection/api'
import { allCameOut, asksLaw, asksPack, asksWhy, BOX_LABEL_AGAIN, BOX_LABEL_BY_HAND, BOX_LABEL_NEW_ON, BOX_LABEL_NOT_OUT, BOX_LABEL_OLD_ON, COURIER_LABEL_MISSING, BOX_LINES, boxesToPrint, doorHeld, doorLines, EMPTY_DRAFT, GARMENT_LABELS_OWED, LAW_MAX, mayBeOnBox, mayGo, nameOf, NOTE_NOT_OUT, NOTE_WITH_GOODS, PACK_MAX, PACK_POINTS_NOT_TICKED, PAPERS_NOT_ON_FILE, solvedKey, whyMax, type DoorDraft, type DoorItem, type DoorLine, takerGroups, takerOf, type Taker } from './door'
import { labelsSay } from './labels-came'
import { byCustomer, LEAVING_NS, numbers } from './model'
import { NoteLine } from './NoteLine'
import { OpenPoints } from './view/OpenPoints'
import '../pack-window/pack-window.css'

/**
 * The ONE window of every door the goods leave by: all that is still open about them, the most important first, each line with its way to put
 * it right (the paper, the labels, the price), one reason for those that need one, and one press. A line that was put right turns green and
 * needs no answer. Of several, those that wait for a paper of the law stay, and the button says how many go.
 *
 *   {asked ? <DoorWindow items={[{ id, number, stops: asked }]} act={t('sendOn')} busy={busy} onClose={…} onGo={(draft) => send(passedOf(item, draft))} /> : null}
 */
export interface DoorWindowProps {
  readonly items: readonly DoorItem[]
  readonly busy: boolean
  /** The door's own words for its button; left out: "It left". */
  readonly act?: string | undefined
  /** What stands in it when it opens; left out: nothing. */
  readonly start?: DoorDraft | undefined
  readonly onClose: () => void
  /** `going`: those that leave with this press. */
  readonly onGo: (draft: DoorDraft, going: readonly DoorItem[]) => void
}

/** Where the labels of these goods are read and printed: their shipment, or each order it will be made of. */
const labelledBy = (item: DoorItem): { readonly shipmentId?: string; readonly orderId?: string }[] => (item.id ? [{ shipmentId: item.id }] : (item.orderIds ?? []).map((orderId) => ({ orderId })))

export const DoorWindow = (props: DoorWindowProps): ReactElement => (
  <WithMessages namespaces={[LEAVING_NS]}>
    <Door {...props} />
  </WithMessages>
)

const TITLES: Readonly<Record<string, string>> = { [PAPERS_NOT_ON_FILE]: 'door.title.papers', [GARMENT_LABELS_OWED]: 'door.title.labels', [BOX_LABEL_AGAIN]: 'door.title.box', [BOX_LABEL_OLD_ON]: 'door.title.box', [BOX_LABEL_NOT_OUT]: 'door.title.box', [NOTE_NOT_OUT]: 'door.title.note', [COURIER_LABEL_MISSING]: 'door.title.courier', [PACK_POINTS_NOT_TICKED]: 'door.title.pack', COLLECTION_INCOMPLETE: 'took.title', PAYMENT_DUE_AT_SHIP: 'unpaid.title' }

function Door({ items, busy, act, start = EMPTY_DRAFT, onClose, onGo }: DoorWindowProps): ReactElement {
  const t = useT(LEAVING_NS)
  const w = useWindowWords()
  const locale = useLocale()
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { toast } = useToast()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const [draft, setDraft] = useState<DoorDraft>(start)
  const [printing, setPrinting] = useState(false)
  /** The labels of the boxes at the printer: on their way there, not out in time, or at a printer that never says anything. */
  const [atPrinter, setAtPrinter] = useState<'no' | 'waits' | 'late' | 'silent'>('no')
  // Each wait has a number: another way out (the PDF, another print, the window closed) ends the one before.
  const turns = useRef(0)
  /** The goods whose labels opened as a PDF: they are to be printed yet. */
  const [opened, setOpened] = useState<readonly string[]>([])
  /** The goods whose labels went to a printer that never says "printed". */
  const [silent, setSilent] = useState<readonly string[]>([])
  /** The goods of which nothing was left to print here, and no printer said why: the next press asks the app anew. */
  const [nothing, setNothing] = useState<readonly string[]>([])
  /** The boxes this window sent already, by their goods: both buttons mean them again until their label came out. */
  const kept = useRef<Readonly<Record<string, readonly string[]>>>({})
  useEffect(() => () => void (turns.current = -1), [])
  // Who fetches them may be kept already (they waited for a label, or the note they signed is still to come): then nobody types it twice. Each name stays
  // with its own goods.
  const [theirs, setTheirs] = useState<Readonly<Record<string, Taker>>>({})
  const groups = takerGroups(items, theirs)
  const fetched = groups.flat().flatMap((item) => (item.id === '' ? [] : [item.id])).join()
  useEffect(() => {
    if (fetched === '') return
    void Promise.all(
      fetched.split(',').map((id) =>
        readCollection(api, id).then(
          ({ collectedByName, vehiclePlate }): readonly [string, Taker][] => (collectedByName ? [[id, { name: collectedByName, plate: vehiclePlate ?? '' }]] : []),
          () => [],
        ),
      ),
    ).then((read) => {
      const kept = Object.fromEntries(read.flat())
      setTheirs(kept)
      const own = takerGroups(items, kept)
      setDraft((now) => {
        if (own.length > 1) return { ...now, takers: { ...kept, ...now.takers } }
        const [name] = Object.values(kept)
        return name && now.who.name === '' && now.who.plate === '' ? { ...now, who: name } : now
      })
    })
    // The goods of a window never change: each question is a new window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, fetched])
  const lines = doorLines(items, draft)
  const going = mayGo(items, draft)
  const held = doorHeld(items, draft)
  const law = asksLaw(items, draft)
  const open = lines.filter((line) => !line.done)
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  const solve = (item: DoorItem, code: string, solved: boolean) =>
    setDraft((now) => ({ ...now, solved: solved ? [...new Set([...now.solved, solvedKey(item, code)])] : now.solved.filter((key) => key !== solvedKey(item, code)) }))

  /**
   * The boxes' labels that are due: on the site's label printer; without one, as a PDF in a tab that opens on the press. The line is green when the
   * printer says they are printed, never because they were sent there.
   */
  const labelsDone = (item: DoorItem, codes: readonly string[] = BOX_LINES) => item.stops.filter((stop) => codes.includes(stop.code)).forEach((stop) => solve(item, stop.code, true))
  const print = async (line: DoorLine, asPdf: boolean) => {
    if (printing) return
    const turn = ++turns.current
    setPrinting(true)
    setAtPrinter('no')
    const sent: { readonly item: DoorItem; readonly boxes: readonly string[] }[] = []
    try {
      for (const { item, solved } of line.of) {
        if (solved) continue
        const chosen = async () => {
          const read = await readBoxLabel(api, item.id)
          const boxes = boxesToPrint(read, kept.current[item.id] ?? [])
          if (boxes.length === 0 && !allCameOut(read)) setNothing((now) => [...now, item.id])
          kept.current = { ...kept.current, [item.id]: boxes }
          return boxes
        }
        if (asPdf) {
          // The tab opens on the press; with nothing left to print it closes again, and the line is answered.
          let none = false
          await openPdfWhenMade(async () => {
            const boxes = await chosen()
            none = boxes.length === 0
            if (none) throw new Error('Every label came out meanwhile.')
            return labelsPdf(api, item.id, boxes)
          }, `${item.number}-box-labels.pdf`).catch((error: unknown) => {
            if (!none) throw error
          })
          if (!none) setOpened((now) => [...now, item.id])
          labelsDone(item)
          continue
        }
        const boxes = await chosen()
        if (boxes.length === 0) {
          labelsDone(item)
          continue
        }
        await printLabels(api, item.id, boxes)
        sent.push({ item, boxes })
        setDraft((now) => ({ ...now, printed: [...new Set([...now.printed, item.id])] }))
      }
    } catch {
      toast(t(asPdf ? 'door.box.notOpened' : 'door.box.notPrinted'), 'danger')
    } finally {
      setPrinting(false)
    }
    if (sent.length === 0) return
    setAtPrinter('waits')
    const said = await Promise.all(
      sent.map(async ({ item, boxes }) => {
        const answer = await labelsSay(api, item.id, boxes, () => turns.current !== turn)
        if (answer === 'SILENT') setSilent((now) => [...now, item.id])
        if (answer === 'CAME') labelsDone(item)
        // Nobody knows if it came out: where an old label is on the box, a person must say that the new one is on it.
        if (answer === 'SILENT') labelsDone(item, [BOX_LABEL_NOT_OUT])
        return answer
      }),
    )
    if (turns.current === turn) setAtPrinter(said.includes('LATE') || said.includes('UNREAD') ? 'late' : said.includes('SILENT') ? 'silent' : 'no')
  }
  // Goods that are still to be made one shipment of several orders: every order is read, one printed order alone makes no green line.
  const labelsRead = (item: DoorItem) => void Promise.all(labelledBy(item).map((on) => readLabelsOwed(api, on))).then((reads) => solve(item, GARMENT_LABELS_OWED, reads.every((read) => read.total === 0 && read.toLook === 0)), () => undefined)

  const wordsOf = (line: DoorLine): ReactNode => {
    const said = line.of.filter(({ solved }) => !solved || line.done).map(({ item, stop }) => (items.length > 1 ? `${item.number}: ${warningWordsIn(stop, locale)}` : warningWordsIn(stop, locale)))
    return said.length === 1 ? said[0] : <ul>{said.map((words) => <li key={words}>{words}</li>)}</ul>
  }
  /** One line is answered in ready words: that line and no other. */
  const say = (line: DoorLine, key: string, answer: string) => {
    turns.current++
    setAtPrinter('no')
    setDraft((now) => ({ ...now, said: { ...now.said, ...Object.fromEntries(line.of.filter(({ solved }) => !solved).map(({ item }) => [solvedKey(item, line.code), { words: t(key), code: answer }])) } }))
  }
  /** The ready words of a line, one button each. */
  const readyFor = (line: DoorLine, keys: readonly string[]): ReactElement | null =>
    line.done ? null : (
      <span className="fw-leaving-chips">
        {keys.map((key) => (
          <Button key={key} size="sm" onClick={() => say(line, key, line.code)}>
            {t(key)}
          </Button>
        ))}
      </span>
    )
  const saidOf = (line: DoorLine): string | null => (line.done ? (line.of.map(({ item }) => draft.said[solvedKey(item, line.code)]?.words).find((words) => words !== undefined) ?? null) : null)
  const draw = (line: DoorLine): ReactElement => {
    const { code } = line
    const waiting = line.of.filter(({ solved }) => !solved).map(({ item }) => item)
    if (code === PAPERS_NOT_ON_FILE)
      return (
        <section key={code} className="fw-door-line">
          <strong>{t('door.title.papers')}</strong>
          {line.of.map(({ item }) => (
            <div key={nameOf(item)}>
              {items.length > 1 ? <span>{item.number}</span> : null}
              {item.id ? <BorderPapers shipmentId={item.id} prefix={prefix} law styleIds={item.styleIds} onRead={(missing) => (draft.stuck.includes(solvedKey(item, code)) ? undefined : solve(item, code, missing === 0))} /> : <p>{t('door.papersBehind')}</p>}
            </div>
          ))}
          {law ? (
            <>
              <label className="fw-pww-tick is-warning">
                <Checkbox checked={draft.law.yes} onChange={(event) => setDraft({ ...draft, law: { ...draft.law, yes: event.target.checked } })} />
                <span>
                  <strong>{t('door.law.yes')}</strong>
                </span>
              </label>
              {draft.law.yes ? (
                <Field label={t('door.law.why')} hint={t('door.whyHint')}>
                  <Textarea rows={2} maxLength={LAW_MAX} value={draft.law.reason} onChange={(event) => setDraft({ ...draft, law: { ...draft.law, reason: event.target.value } })} />
                </Field>
              ) : null}
            </>
          ) : null}
        </section>
      )
    if (code === GARMENT_LABELS_OWED)
      return (
        <section key={code} className="fw-door-line">
          <StopAnswer done={line.done} words={saidOf(line) !== null ? t('door.said', { words: saidOf(line)! }) : line.done ? t('door.labels.done') : wordsOf(line)} />
          {waiting.map((item) =>
            item.gone ? (
              // They left the factory: a label printed there is on none of them.
              <p key={nameOf(item)}>{t('door.labels.gone')}</p>
            ) : (
              labelledBy(item).map((on) => <LabelsOwed key={on.shipmentId ?? on.orderId} on={on} guard={guard} onChanged={() => labelsRead(item)} />)
            ),
          )}
          {readyFor(line, [...(waiting.some((item) => item.gone) ? ['door.labels.onNow'] : []), 'door.labels.byCustomer'])}
        </section>
      )
    if (BOX_LINES.includes(code)) {
      const isNew = code !== BOX_LABEL_NOT_OUT
      // What the printer says, only of goods of this line whose labels this window sent.
      const here = line.of.some(({ item, solved }) => !solved && draft.printed.includes(item.id)) ? atPrinter : 'no'
      const word = line.done ? line.of.map(({ item }) => draft.said[solvedKey(item, code)]?.code).find((said) => said !== undefined) : undefined
      const doneWords = word === BOX_LABEL_BY_HAND ? 'door.box.saidHand' : word === BOX_LABEL_NEW_ON ? 'door.box.saidNew' : word !== undefined ? 'door.box.said' : line.of.some(({ item }) => opened.includes(item.id)) ? 'door.box.opened' : line.of.some(({ item }) => silent.includes(item.id)) ? 'door.box.sent' : line.of.some(({ item }) => nothing.includes(item.id)) ? 'door.box.nothing' : 'door.box.done'
      const pdf = (
        <Button key="pdf" size="sm" variant={here === 'late' ? 'primary' : 'secondary'} disabled={printing} onClick={() => void print(line, true)}>
          {t('door.box.pdf')}
        </Button>
      )
      const printer = (
        <Button key="print" size="sm" variant={here === 'late' ? 'secondary' : 'primary'} disabled={printing || atPrinter === 'waits'} onClick={() => void print(line, false)}>
          <Printer size={14} aria-hidden /> {t(here === 'late' ? 'door.box.again' : 'door.box.print')}
        </Button>
      )
      return (
        <StopAnswer key={code} done={line.done} words={line.done ? t(doneWords) : wordsOf(line)}>
          {line.done ? null : (
            <>
              {here === 'no' ? null : (
                <p role="status">
                  {here === 'waits' ? <Spinner size={14} /> : null} {t(here === 'waits' ? 'door.box.waits' : here === 'silent' ? 'door.box.sent' : 'door.box.late')}
                </p>
              )}
              {here === 'late' ? [pdf, printer] : [printer, pdf]}
              {/* It answers this line alone: the garments' labels stay their own question. Of an old label only a new one may be on the box. */}
              {mayBeOnBox(line, draft.printed) ? (
                <Button size="sm" onClick={() => (isNew ? say(line, 'door.box.newOnIt', BOX_LABEL_NEW_ON) : say(line, 'door.box.onIt', BOX_LABEL_NOT_OUT))}>
                  {t(isNew ? 'door.box.newOnIt' : 'door.box.onIt')}
                </Button>
              ) : null}
              {isNew ? (
                <Button size="sm" onClick={() => say(line, 'door.box.byHand', BOX_LABEL_BY_HAND)}>
                  {t('door.box.byHand')}
                </Button>
              ) : null}
            </>
          )}
        </StopAnswer>
      )
    }
    if (code === NOTE_NOT_OUT) return <NoteLine key={code} words={wordsOf(line)} done={line.done} said={saidOf(line)} items={waiting} onSolved={(item) => solve(item, code, true)} onSay={(key) => say(line, key, NOTE_WITH_GOODS)} />
    if (code === COURIER_LABEL_MISSING)
      return (
        <section key={code} className="fw-door-line">
          <StopAnswer done={line.done} words={saidOf(line) !== null ? t('door.said', { words: saidOf(line)! }) : wordsOf(line)}>
            {/* A label is bought on the packed shipment, beside its service and its weight; goods that this press did not pack are packed first. */}
            {waiting.some((item) => !item.id || item.unpacked) ? <span>{t('door.courier.packFirst')}</span> : null}
            {waiting.map((item) =>
              item.id && !item.unpacked ? (
                <Link key={item.id} className="nds-btn primary sm" href={`${prefix}/warehouse/shipments/${encodeURIComponent(item.id)}?tab=carrier`} onClick={onClose}>
                  {t('door.courier.buy', { number: items.length > 1 ? item.number : '' })}
                </Link>
              ) : null,
            )}
          </StopAnswer>
          {readyFor(line, ['door.courier.own'])}
        </section>
      )
    // The reason for the labels says nothing of the tag, the paper and the bag: two answers of one press, or words of their own.
    if (line.way === 'OWN')
      return (
        <StopAnswer key={code} done={draft.pack.reason.trim().length >= OVERRIDE_REASON.min} words={wordsOf(line)}>
          <span className="fw-leaving-chips">
            {(['there', 'customer'] as const).map((key) => (
              <FilterChip key={key} pressed={draft.pack.reason === t(`door.pack.${key}`)} onClick={() => setDraft({ ...draft, pack: { ...draft.pack, reason: t(`door.pack.${key}`) } })}>
                {t(`door.pack.${key}`)}
              </FilterChip>
            ))}
          </span>
          <Input aria-label={t('door.pack.why')} placeholder={t('door.pack.why')} maxLength={PACK_MAX} value={draft.pack.reason} onChange={(event) => setDraft({ ...draft, pack: { ...draft.pack, reason: event.target.value } })} />
        </StopAnswer>
      )
    if (line.way === 'WHO')
      return (
        <section key={code} className="fw-door-line">
          {lines.length > 1 ? <strong>{t('took.title')}</strong> : null}
          {groups.map((group) => {
            const several = groups.length > 1
            const whose = [group[0]!.customer, numbers(group)].filter(Boolean).join(' · ')
            const taker = takerOf(draft, group[0]!)
            const type = (next: Taker) => setDraft(several ? { ...draft, takers: { ...draft.takers, ...Object.fromEntries(group.map((item) => [nameOf(item), next])) } } : { ...draft, who: next })
            return (
              <div key={nameOf(group[0]!)} className="fw-door-line" {...(several ? { role: 'group', 'aria-label': whose } : {})}>
                {several ? <span aria-hidden>{whose}</span> : null}
                <Field label={t('took.name')}>
                  <Input value={taker.name} maxLength={COLLECTION_LIMITS.name} autoComplete="off" onChange={(event) => type({ ...taker, name: event.target.value })} />
                </Field>
                <Field label={t('took.plate')} hint={t('took.plateHint')}>
                  <Input value={taker.plate} maxLength={COLLECTION_LIMITS.plate} autoComplete="off" onChange={(event) => type({ ...taker, plate: event.target.value })} />
                </Field>
              </div>
            )
          })}
          <p>{t('took.later')}</p>
        </section>
      )
    if (code === 'PAYMENT_DUE_AT_SHIP')
      return (
        <section key={code} className="fw-door-line">
          {lines.length > 1 ? <strong>{t('unpaid.title')}</strong> : null}
          <ul className="fw-leaving-notes">
            {byCustomer(line.of.map(({ item }) => item)).map(({ customer, rows }) => (
              <li key={customer}>{customer ? t('unpaid.of', { customer, numbers: numbers(rows) }) : numbers(rows)}</li>
            ))}
          </ul>
        </section>
      )
    if (line.way === 'PASS') return <OpenPoints key={code} kinds={[code as Parameters<typeof OpenPoints>[0]['kinds'][number]]} shipmentIds={line.of.map(({ item }) => item.id).filter((id) => id !== '')} />
    const ticked = draft.ticks[code] === true
    return <StopAnswer key={code} done={line.way === 'TICK' ? ticked : line.done || draft.reason.trim().length >= OVERRIDE_REASON.min} words={saidOf(line) !== null ? t('door.said', { words: saidOf(line)! }) : wordsOf(line)} {...(line.way === 'TICK' ? { tick: { words: w(tickKeyOf(code)), checked: ticked, onTick: (yes: boolean) => setDraft((now) => ({ ...now, ticks: { ...now.ticks, [code]: yes } })) } } : {})} />
  }

  const why = asksWhy(items, draft)
  const count = going.length
  const onlyWho = open.length > 0 && open.every((line) => line.way === 'WHO')
  const words = act ?? (open.length === 0 ? t('act.left') : onlyWho ? t('took.go', { count }) : count > 0 && count < items.length ? t('door.some', { count }) : t('unpaid.go', { count: Math.max(count, 1) }))
  return (
    <>
      <WindowShell
        open
        onClose={onClose}
        icon={DoorOpen}
        tone={lines.some((line) => line.way === 'STOP' && !line.done) ? 'red' : 'orange'}
        title={t(lines.length === 1 ? (TITLES[lines[0]!.code] ?? 'open.title') : 'open.title')}
        subtitle={[...new Set(items.map((item) => item.customer).filter((name): name is string => Boolean(name)))].length === 1 ? `${items[0]!.customer} · ${numbers(items)}` : numbers(items)}
        act={{ words, onAct: () => (held === null && !printing ? onGo({ ...draft, law: { ...draft.law, name: t('door.law.name') }, pack: { ...draft.pack, name: t('door.pack.name') } }, going) : undefined), held: held === null ? null : t(held), busy, icon: <Check size={14} aria-hidden /> }}
      >
        <div className="fw-leaving">
          {lines.map(draw)}
          {why ? (
              <Field label={t('door.why')} hint={t('door.whyHint')}>
                <Textarea rows={2} maxLength={whyMax({ law, pack: asksPack(items, draft) })} value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} />
              </Field>
          ) : null}
          {count > 0 && count < items.length ? <Banner tone="info" title={t('door.stay', { count: items.length - count, numbers: numbers(items.filter((item) => !going.includes(item))) })} /> : null}
          {open.some((line) => line.way === 'PASS') ? <p>{t('unpaid.what')}</p> : null}
        </div>
      </WindowShell>
      <QualityMessages>
        <StepUpDialog state={stepUp} onSubmit={(code) => void submitStepUp(code)} onCancel={cancelStepUp} />
      </QualityMessages>
    </>
  )
}
