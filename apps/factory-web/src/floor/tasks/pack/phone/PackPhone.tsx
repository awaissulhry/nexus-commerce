'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { z } from 'zod'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useLiveChanges } from '../../../../record-panels/live'
import { zxingCamera } from '../../../camera'
import { useFloor, useFloorRouter } from '../../../FloorApp'
import { basketNameOf } from '../../../basket/model'
import { MediaWindow } from '../../../basket/help/view/MediaWindow'
import { mediaName } from '../../../basket/help/model'
import { floorNumber } from '../../../format'
import { LabelsOwedFloor } from '../../../labels-owed/LabelsOwedFloor'
import { onlineFirst } from '../../../queue/online-first'
import { readScan } from '../../../scan/scan-model'
import { stepKey } from '../../machine/api'
import { floorRead, type TaskProblem } from '../../shared/task-api'
import { marksPdf, type BenchCarton } from '../carton/api'
import { printPdf } from '../../../../lib/print-pdf'
import {
  answered,
  closeBox,
  LABEL_WAIT_MS,
  leaveBox,
  markPacked,
  openBoxAgain,
  openToPack,
  printCourierLabels,
  printLabelAgain,
  printNote,
  proposePiece,
  readBox,
  readBoxes,
  readJob,
  readPackages,
  readPieceInHand,
  scanInto,
  sendBoxPhoto,
  sendCourierNumber,
  swapPiece,
  takeBackPhoto,
  takeOut,
  undoPackageStep,
  type Boxes,
  type BoxPage,
  type CloseBody,
  type JobStatus,
  type Package,
  type PackageLine,
  type PieceInHand,
} from './api'
import { BOXES_PAUSE_MS, boxesReadAgainOn } from './live'
import { boxNow, CARTON_SCAN, closedBoxes, closedBoxOf, HARMLESS, keptScans, labelProblemOf, labelState, lineOfPiece, nextBox, openBoxOf, otherWeight, pressIsOver, pieceRef, pieceRows, refusedScans, stageOf, wrongOf, wrongOfCode, type PieceRow, type WrongCode } from './model'
import type { CameraSaid } from './view/PackCamera'
import { BOX_NS, pieceName } from './view/parts'
import { BoxView, type BoxAction, type BoxViewModel } from './view/BoxView'
import type { OtherPick } from './view/OtherSheet'

/**
 * The live packing page (`/floor/pack`, one box: `?box=<shipment>`). It opens the box to this packer (somebody else's stays theirs until it is
 * taken over), sends each code the camera reads as one scan — kept on the phone with no network, under the same id, and sent when it is back —
 * reads the box again after every answer and on the shipment's live changes, and ends it with one press whose key stays the same until the
 * office answered: sent again over a bad network it closes one box and prints one label. A package's answer from the office comes in by itself.
 */

/** A missed live hint: read again this often while in view. */
const EVERY_MS = 20_000
const SAID_MS = 6_000
const UNDO_MS = 120_000
/** After a press without an answer the office gets this long to end the packing before the page asks to do it by hand. */
const SETTLE_MS = 12_000

type Load = 'loading' | 'offline' | 'unavailable' | 'notFound' | 'ready'

/** The way back of the last act: open the box again, or take the act on the package back. */
type Back = { readonly kind: 'box'; readonly boxId: string; readonly words: string } | { readonly kind: 'package'; readonly packageId: string; readonly stepId: string; readonly words: string }

const cartonOfCode = z.object({ carton: z.object({ shipmentId: z.string() }) })
/** The code of a box label: `<shipment number>-<box>`, or the link its QR code carries. */
const labelCodeOf = (code: string): string | null => {
  const link = /\/box\/([^/?#]+)/.exec(code)
  if (link) return decodeURIComponent(link[1]!)
  return /^(?!B-|BN-)[A-Z0-9][A-Z0-9/._-]*-\d{1,2}$/i.test(code.trim()) ? code.trim() : null
}

export function PackPhone() {
  const store = useFloor()
  const router = useFloorRouter()
  const params = useSearchParams()
  const t = useT(BOX_NS)
  const feedback = useConfirmFeedback()
  const { me, api, online, queue, queueSnapshot, floorLocale, sessionEnded } = store
  const phone = me?.device.mode === 'PHONE'
  const { frame, onFrame } = store.frame('tile.pack', { showHome: !phone })
  const deviceId = store.device?.device.id ?? null
  const can = me?.permissions.includes('shipping.pack') ?? false
  const shipmentId = params.get('box')

  const [load, setLoad] = useState<Load>('loading')
  const [boxes, setBoxes] = useState<Boxes | null>(null)
  const [page, setPage] = useState<BoxPage | null>(null)
  const [pack, setPack] = useState<Package | null>(null)
  const [said, setSaid] = useState<CameraSaid | null>(null)
  const [use, setUse] = useState<PieceInHand | null>(null)
  const [choosing, setChoosing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [weight, setWeight] = useState<{ readonly open: boolean; readonly busy: boolean; readonly problem: string | null }>({ open: false, busy: false, problem: null })
  const [other, setOther] = useState<{ readonly line: PackageLine | null; readonly busy: boolean; readonly problem: string | null }>({ line: null, busy: false, problem: null })
  const [takeOutRow, setTakeOutRow] = useState<PieceRow | null>(null)
  const [courier, setCourier] = useState<{ readonly open: boolean; readonly busy: boolean; readonly problem: string | null }>({ open: false, busy: false, problem: null })
  const [photo, setPhoto] = useState<{ readonly open: boolean; readonly busy: boolean; readonly failed: string | null }>({ open: false, busy: false, failed: null })
  const [fresh, setFresh] = useState(false)
  const [notes, setNotes] = useState<readonly string[]>([])
  const [jobs, setJobs] = useState<Readonly<Record<string, { readonly id: string | null; readonly status: JobStatus | 'PDF' | null; readonly problem: boolean; readonly why?: string | null; /** When it was sent on its way, by this phone's clock. */ readonly at: number }>>>({})
  const [back, setBack] = useState<Back | null>(null)
  const [now, setNow] = useState(() => Date.now())
  /** When the page on the screen was read: the server says how old a print job was then. */
  const [readAt, setReadAt] = useState(() => Date.now())
  /** The open box the packer works on when two are open: the one just opened again, or the one pressed. */
  const [picked, setPicked] = useState<string | null>(null)
  /** A press got no answer and its box is closed: the office may still be ending it, so the page does not ask to do it by hand yet. */
  const [settling, setSettling] = useState(false)
  /** The label of another box, read while this one is being packed: said first, opened with a press. */
  const [elsewhere, setElsewhere] = useState<string | null>(null)

  // What an answer that comes late is checked against: the box on the screen.
  const current = useRef<string | null>(shipmentId)
  current.current = shipmentId
  /** The key of the press "Close and print": the same until the office answered it. */
  const pressKey = useRef<string | null>(null)
  /** The box that press closes. */
  const pressBox = useRef<string | null>(null)
  const [weighBox, setWeighBox] = useState<string | null>(null)
  /** The weight that press was made with. */
  const pressKg = useRef<string | null>(null)
  /** The press is on its way: what the page reads meanwhile is half of it, so it waits for the answer. */
  const pressing = useRef(false)
  /** Says that the box of a press is closed, and with which weight (below: it needs the words). */
  const shutRef = useRef<(box: BenchCarton) => void>(() => undefined)
  /** The packer closed the weight window by hand: it does not open by itself again until something changes in the box. */
  const weightLeft = useRef<string | null>(null)
  const mine = useRef(false)
  const wrongRef = useRef<(code: WrongCode) => void>(() => undefined)

  const kept = useMemo(() => (shipmentId ? keptScans(queueSnapshot.items, shipmentId) : []), [queueSnapshot.items, shipmentId])
  const rows = useMemo(() => (page ? pieceRows(page.box, kept, page.bench.grid) : []), [page, kept])
  const savedCount = rows.reduce((sum, row) => sum + row.saved, 0)
  const stage = page ? stageOf(page, savedCount) : null
  const say = useCallback((tone: CameraSaid['tone'], title: string, body: string | null = null) => setSaid({ tone, title, body, at: Date.now() }), [])

  const failed = useCallback(
    (problem: TaskProblem): boolean => {
      if (problem.kind !== 'signedOut') return false
      void sessionEnded()
      return true
    },
    [sessionEnded],
  )

  const readList = useCallback(async () => {
    const answer = await readBoxes(api, 'page')
    if (answer.ok) {
      setBoxes(answer.value)
      return answer.value
    }
    failed(answer.problem)
    return answer.problem
  }, [api, failed])

  const readPack = useCallback(
    async (packageId: string | null) => {
      if (!packageId) return setPack(null)
      const answer = await readPackages(api)
      if (answer.ok) setPack(answer.value.packages.find((entry) => entry.id === packageId) ?? null)
    },
    [api],
  )

  const show = useCallback((next: BoxPage) => {
    // The answer to "Close and print" was lost, and the box is closed: the press is over. Its window and its key go, so the next box works.
    const press = pressBox.current
    if (press !== null && pressIsOver(press, next.bench)) {
      pressBox.current = null
      pressKey.current = null
      setWeight({ open: false, busy: false, problem: null })
      const shut = closedBoxOf(press, next.bench)
      if (shut) {
        setSettling(true)
        shutRef.current(shut)
      }
    }
    setPage(next)
    setReadAt(Date.now())
    setNow(Date.now())
    setLoad('ready')
  }, [])

  const read = useCallback(async (): Promise<BoxPage | null> => {
    if (!shipmentId) return null
    const asked = Date.now()
    const answer = await readBox(api, shipmentId)
    if (current.current !== shipmentId) return null
    if (answer.ok && pressing.current) return answer.value
    if (answer.ok) {
      // Asked after this visit's own press: the office knows more now (another phone or the office may have printed since). Only why it did
      // not print is this visit's alone, as long as no label is good.
      const { cartons } = answer.value.bench
      setJobs((before) => Object.fromEntries(Object.entries(before).filter(([boxId, job]) => job.at >= asked || (job.problem && !cartons.some((carton) => carton.id === boxId && carton.marksCurrent)))))
      show(answer.value)
      void readPack(answer.value.box.package?.id ?? null)
      return answer.value
    }
    if (!failed(answer.problem)) setLoad((before) => (before === 'ready' ? before : answer.problem.kind === 'offline' ? 'offline' : answer.problem.kind === 'notFound' ? 'notFound' : 'unavailable'))
    return null
  }, [api, shipmentId, show, readPack, failed])

  // ---- a box opened: it is this packer's, unless somebody else has it -----------------------------------------------------------------

  const person = me?.worker.id ?? null
  useEffect(() => {
    if (!person || !can) return
    setSaid(null)
    setUse(null)
    setBack(null)
    setFresh(false)
    setNotes([])
    setJobs({})
    setPack(null)
    setPage(null)
    setLoad('loading')
    setWeight({ open: false, busy: false, problem: null })
    setOther({ line: null, busy: false, problem: null })
    setTakeOutRow(null)
    setPicked(null)
    setElsewhere(null)
    pressKey.current = null
    pressBox.current = null
    setWeighBox(null)
    weightLeft.current = null
    setSettling(false)
    void readList().then((answer) => {
      if (!shipmentId && current.current === null) setLoad('kind' in answer ? (answer.kind === 'offline' ? 'offline' : 'unavailable') : 'ready')
    })
    if (!shipmentId) return
    mine.current = false
    void (async () => {
      const first = await read()
      if (!first || first.box.status !== 'DRAFT' || first.box.packer?.mine === false) return
      const opened = await openToPack(api, shipmentId, false, newIdempotencyKey())
      if (current.current !== shipmentId) return
      mine.current = opened.ok
      if (!opened.ok) void read()
    })()
    return () => {
      // The next person can have it at once; with no network it is given back when its half day is over.
      if (mine.current) void leaveBox(api, shipmentId, newIdempotencyKey())
      mine.current = false
    }
    // `read` and `readList` follow the box and the person.
  }, [person, can, shipmentId, api, read, readList])

  // A code scanned on Home or on Scan anything, handed over: a box label opens its box, a card goes into the box on the screen.
  const handed = useRef(false)
  useEffect(() => {
    if (handed.current || !me || !can || (shipmentId && load !== 'ready')) return
    handed.current = true
    const code = store.takeScan()
    if (code) void onCodeRef.current(code)
  }, [me, can, shipmentId, load, store])

  // ---- live ---------------------------------------------------------------------------------------------------------------------------

  const timer = useRef<number | null>(null)
  const soon = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      void read()
      void readList()
    }, BOXES_PAUSE_MS)
  }, [read, readList])
  useLiveChanges({ onChange: (change) => (boxesReadAgainOn(change.type) ? soon() : undefined), onReconnect: soon }, Boolean(me) && online && can)
  useEffect(() => {
    if (!online || !can) return
    const every = window.setInterval(() => (document.visibilityState === 'visible' ? soon() : undefined), EVERY_MS)
    return () => window.clearInterval(every)
  }, [online, can, soon])
  // A kept scan the office refused when it arrived is said as a scan of now; those refused before the page opened stand in the queue's page.
  const refusedBefore = useRef<{ readonly box: string | null; readonly ids: Set<string> } | null>(null)
  useEffect(() => {
    if (!shipmentId || !queueSnapshot.ready) return
    const refused = refusedScans(queueSnapshot.items, shipmentId)
    if (refusedBefore.current?.box !== shipmentId) {
      refusedBefore.current = { box: shipmentId, ids: new Set(refused.map((item) => item.clientEventId)) }
      return
    }
    const fresh = refused.filter((item) => !refusedBefore.current!.ids.has(item.clientEventId))
    for (const item of fresh) refusedBefore.current.ids.add(item.clientEventId)
    const last = fresh.at(-1)
    if (last?.refusal) wrongRef.current(wrongOfCode(last.refusal.code))
  }, [queueSnapshot, shipmentId])
  // The network is back, or a scan kept here was recorded or refused: what the office holds is read again.
  const keptBefore = useRef(0)
  useEffect(() => {
    if (kept.length < keptBefore.current) soon()
    keptBefore.current = kept.length
  }, [kept.length, soon])
  useEffect(() => {
    if (online) soon()
  }, [online, soon])

  // What was said goes away by itself; a wrong piece stays until the next scan.
  useEffect(() => {
    if (!said || said.tone === 'bad') return
    const gone = window.setTimeout(() => setSaid((now) => (now === said ? null : now)), SAID_MS)
    return () => window.clearTimeout(gone)
  }, [said])
  useEffect(() => {
    if (!back) return
    const gone = window.setTimeout(() => setBack((now) => (now === back ? null : now)), UNDO_MS)
    return () => window.clearTimeout(gone)
  }, [back])

  useEffect(() => {
    if (!settling) return
    const over = window.setTimeout(() => {
      setSettling(false)
      void read()
    }, SETTLE_MS)
    return () => window.clearTimeout(over)
  }, [settling, read])

  // The label on its way: read until it printed or failed.
  // The label of each closed box: this visit's print, else the one the office knows (the box was closed before, or on another phone).
  const labelOf = (carton: BenchCarton): { readonly id: string | null; readonly status: JobStatus | 'PDF' | null; readonly problem: boolean; readonly why?: string | null; readonly at?: number } => {
    const own = jobs[carton.id]
    if (own) return own
    return carton.marksJob ? { id: carton.marksJob.id, status: carton.marksJob.status, problem: false, at: readAt - carton.marksJob.ageMs } : { id: null, status: null, problem: false }
  }
  const waiting = (page?.bench.cartons ?? []).flatMap((carton) => {
    const job = labelOf(carton)
    return carton.closed && job.id && (job.status === 'QUEUED' || job.status === 'SENT') ? [job.id] : []
  })
  const waitingKey = waiting.join('|')
  useEffect(() => {
    if (waitingKey === '' || !online) return
    const every = window.setInterval(() => {
      setNow(Date.now())
      for (const id of waitingKey.split('|')) {
        void readJob(api, id).then((answer) => {
          if (!answer.ok) return
          const { status } = answer.value.job
          setJobs((before) => Object.fromEntries(Object.entries(before).map(([boxId, job]) => [boxId, job.id === id ? { ...job, status } : job])))
          setPage((before) => before && { ...before, bench: { ...before.bench, cartons: before.bench.cartons.map((carton) => (carton.marksJob?.id === id ? { ...carton, marksJob: { ...carton.marksJob, status } } : carton)) } })
        })
      }
    }, 2_000)
    return () => window.clearInterval(every)
  }, [waitingKey, online, api])

  // The last scan opens the weight by itself (a paper of the law that is missing: the packer goes on with the next box first).
  const openBox = page ? openBoxOf(page.bench, picked) : null
  /** The box the weight window is for: the open one, or a closed one that was never weighed (the office does not know it packed before). */
  const weighed = (weighBox ? page?.bench.cartons.find((carton) => carton.id === weighBox) : null) ?? openBox
  const bare = page?.bench.cartons.filter((carton) => carton.closed && carton.grossWeightKg === null).sort((a, b) => a.seq - b.seq)[0] ?? null
  const fullKey = stage === 'full' && openBox && !page?.box.paper ? `${openBox.id}|${openBox.garments}` : null
  useEffect(() => {
    if (fullKey && weightLeft.current !== fullKey) setWeight((before) => (before.open ? before : { open: true, busy: false, problem: null }))
  }, [fullKey])

  // ---- a code --------------------------------------------------------------------------------------------------------------------------

  const wrong = (code: WrongCode, hand: PieceInHand | null = null) => {
    feedback(HARMLESS.includes(code) ? 'warning' : 'error')
    setUse(hand)
    const words = hand?.fits === 'SAME' || hand?.fits === 'OTHER' ? hand.fits : code
    say(HARMLESS.includes(code) ? 'good' : 'bad', t(`wrong.${words}.title`), t(`wrong.${words}.body`))
  }

  wrongRef.current = wrong

  const openByLabel = async (code: string): Promise<boolean> => {
    const answer = await answered(floorRead(api, '/shipping/cartons/scan', { query: { code }, schema: cartonOfCode }), LABEL_WAIT_MS)
    if (!answer.ok) return false
    const target = answer.value.carton.shipmentId
    if (target === shipmentId) return true
    // In the middle of a box the camera may read a label that lies on the table: the page says so and stays.
    if (page && page.box.packed > 0 && (stage === 'pack' || stage === 'full' || stage === 'waiting')) {
      feedback('warning')
      setUse(null)
      setElsewhere(target)
      say('bad', t('wrong.LABEL.title'), t('wrong.LABEL.body'))
      return true
    }
    feedback('success')
    router.replace(`/floor/pack?box=${target}`)
    return true
  }

  const scanIn = async (code: string, cellId?: string) => {
    const id = shipmentId!
    setBusy(true)
    setUse(null)
    setElsewhere(null)
    setChoosing(null)
    const body = { code, ...(cellId ? { cellId } : {}), ...(openBox ? { parcelId: openBox.id } : {}) }
    let result: Awaited<ReturnType<typeof onlineFirst<Awaited<ReturnType<typeof scanInto>>>>>
    try {
      result = await onlineFirst(queue, { online, kind: CARTON_SCAN, payload: { shipmentId: id, ...body }, attempt: (clientId) => scanInto(api, id, body, stepKey(deviceId, clientId)) })
    } catch {
      setBusy(false)
      return wrong('unavailable')
    }
    setBusy(false)
    if (current.current !== id) return
    if (result.kept) {
      feedback('success')
      return say('saved', t('box.saved'), t('box.savedHow'))
    }
    if (result.answer.ok) {
      const { scan } = result.answer.value
      const piece = page?.box.contents.find((entry) => entry.cellId === scan.cellId)
      const name = piece?.name || basketNameOf(code)
      feedback('success')
      say('good', scan.quantity > 1 ? t('box.gotMany', { count: scan.quantity, name }) : piece?.size ? t('box.got', { name, size: piece.size }) : t('box.gotPlain', { name }))
      await read()
      return
    }
    if (failed(result.answer.problem)) return
    const why = wrongOf(result.answer.problem)
    if (why === 'SIZE_NEEDED') setChoosing(code)
    // Not of this box: the customer's package may still take it, in place of a piece that is not there.
    if (pack && page?.box.package && !HARMLESS.includes(why) && why !== 'offline' && why !== 'unavailable') {
      const hand = await readPieceInHand(api, pack.id, code)
      if (current.current === id && hand.ok && hand.value.fits !== 'ASKED' && hand.value.lineId) return wrong(why, hand.value)
    }
    wrong(why)
  }

  const onCode = async (raw: string) => {
    if (!me) return
    const code = readScan(raw, me.scanTag)
    if (code.kind === 'badge') {
      if (await store.switchTo(code.code)) feedback('error')
      return
    }
    const label = labelCodeOf(raw)
    if (label && (await openByLabel(label))) return
    if (!shipmentId || !page) {
      feedback('error')
      return say('bad', t('wrong.UNKNOWN_CODE.title'), t('home.manyMore'))
    }
    if (stage === 'taken' || stage === 'packed' || stage === 'gone') return
    if (stage === 'hold') return wrong('ON_HOLD')
    if (code.kind === 'otherFactory') return wrong('UNKNOWN_CODE')
    await scanIn(code.code)
  }
  const onCodeRef = useRef(onCode)
  onCodeRef.current = onCode

  // ---- the acts --------------------------------------------------------------------------------------------------------------------------

  const wordsOf = (problem: TaskProblem): string => (problem.kind === 'offline' ? `${t('wrong.offline.title')}. ${t('wrong.offline.body')}` : problem.kind === 'refused' || problem.kind === 'conflict' || problem.kind === 'invalid' ? (problem.message ?? t('wrong.unavailable.title')) : `${t('wrong.unavailable.title')}. ${t('wrong.unavailable.body')}`)

  shutRef.current = (shut) => {
    // The way back stands beside the words, as after a press that was answered.
    setBack({ kind: 'box', boxId: shut.id, words: t('done.closedNo', { box: shut.seq }) })
    const kg = floorNumber(Number.parseFloat(shut.grossWeightKg ?? '0'), floorLocale)
    if (!otherWeight(shut, pressKg.current)) return say('good', t('box.shutWith', { box: shut.seq, kg }))
    // An earlier press went through with another weight: never without a word.
    const typed = floorNumber(Number.parseFloat(pressKg.current!), floorLocale)
    feedback('warning')
    say('bad', t('box.shutWith', { box: shut.seq, kg }), t('box.shutOther', { typed }))
    setNotes([`${t('box.shutWith', { box: shut.seq, kg })}. ${t('box.shutOther', { typed })}`])
  }

  const close = async (body: CloseBody) => {
    if (!shipmentId || !weighed || weight.busy) return
    const id = shipmentId
    const boxNo = weighed.seq
    pressKey.current ??= newIdempotencyKey()
    const boxId = weighed.id
    // A box that is closed already says nothing of whether this press arrived.
    const watched = weighed.closed ? null : boxId
    pressBox.current = watched
    pressKg.current = body.grossWeightKg
    pressing.current = true
    setWeight((before) => ({ ...before, busy: true, problem: null }))
    const answer = await closeBox(api, id, boxId, body, stepKey(deviceId, pressKey.current))
    pressing.current = false
    if (current.current !== id) return
    if (!answer.ok) {
      // No answer: the office may have done it. The same press goes again under the same key. A refusal is an answer: the next press is a new one.
      if (answer.problem.kind !== 'offline' && answer.problem.kind !== 'unavailable') pressKey.current = pressBox.current = null
      if (failed(answer.problem)) return
      feedback('error')
      // Somebody took the box over meanwhile: the page says who, with the way to take it back.
      if (answer.problem.kind === 'refused' && answer.problem.code === 'PACKED_BY_OTHER') {
        setWeighBox(null)
        setWeight({ open: false, busy: false, problem: null })
        return void read()
      }
      setWeight({ open: true, busy: false, problem: wordsOf(answer.problem) })
      // Perhaps only the answer was lost: what the office holds says it. A refusal too, when an earlier press had closed the box.
      pressBox.current = watched
      return void read()
    }
    pressKey.current = pressBox.current = null
    setWeighBox(null)
    setPicked(null)
    feedback('success')
    const value = answer.value
    setWeight({ open: false, busy: false, problem: null })
    show({ today: value.today, box: value.box, bench: value.bench })
    setJobs((before) => ({ ...before, [value.closed.boxId]: { id: value.label.jobs[0]?.jobId ?? null, status: value.label.printed ? 'QUEUED' : null, problem: !value.label.printed, at: Date.now(), why: value.label.printed ? null : labelProblemOf(value.label.problem) }, ...Object.fromEntries(value.label.jobs.slice(1).map((job) => [job.boxId, { id: job.jobId, status: 'QUEUED' as const, problem: false, at: Date.now() }])) }))
    setNotes([
      ...value.label.jobs.slice(1).map((job) => t('done.labelAgain', { box: value.bench.cartons.find((carton) => carton.id === job.boxId)?.seq ?? '' })),
      ...(value.problem ? [t('done.notPacked', { words: value.problem })] : []),
      ...value.baskets.open.map((basket) => t('done.basketOpen', { code: basketNameOf(basket.code), words: basket.words })),
    ])
    setBack({ kind: 'box', boxId: value.closed.boxId, words: value.packed ? t('done.packed', { customer: value.box.customer }) : t('done.closedNo', { box: boxNo }) })
    if (value.packed) setFresh(true)
    else say('good', t('box.firstClosed', { box: boxNo, next: boxNo + 1 }))
    void readList()
  }

  const openAgain = async (boxId: string) => {
    if (!shipmentId || busy) return
    setBusy(true)
    // Before the press: the live change may show the open box before its answer is here, and the weight would jump up over it.
    const shut = page?.bench.cartons.find((carton) => carton.id === boxId)
    if (shut) weightLeft.current = `${shut.id}|${shut.garments}`
    const answer = await openBoxAgain(api, shipmentId, boxId, newIdempotencyKey())
    setBusy(false)
    setBack(null)
    if (!answer.ok) {
      if (failed(answer.problem)) return
      feedback('error')
      setNotes([wordsOf(answer.problem)])
      return void read()
    }
    feedback('success')
    setFresh(false)
    setNotes([])
    setJobs({})
    // The packer looks at the box first: the weight opens when they press it.
    setPicked(boxId)
    const opened = openBoxOf(answer.value.bench, boxId)
    if (opened) weightLeft.current = `${opened.id}|${opened.garments}`
    show(answer.value)
    say('good', t('done.openAgain'), t('done.openAgainHint'))
    // Never taken over here: opening it again asked who packs.
    void openToPack(api, shipmentId, false, newIdempotencyKey()).then((opening) => {
      mine.current = opening.ok
      void read()
    })
  }

  const undo = async () => {
    if (!back || busy) return
    if (back.kind === 'box') return openAgain(back.boxId)
    setBusy(true)
    const answer = await undoPackageStep(api, back.packageId, back.stepId, newIdempotencyKey())
    setBusy(false)
    setBack(null)
    if (answer.ok) setPack(answer.value.package)
    else if (!failed(answer.problem)) say('bad', wordsOf(answer.problem))
    void read()
  }

  /** What goes in instead, from the sheet or with the piece in the hand. The same piece at once; anything else is the office's to answer. */
  const instead = async (line: PackageLine, pick: OtherPick, scanAfter: string | null) => {
    if (!pack || pick.how === 'wait') return setOther({ line: null, busy: false, problem: null })
    const quantity = line.other?.quantity ?? 1
    setOther((before) => ({ ...before, busy: true, problem: null }))
    setBusy(true)
    const key = newIdempotencyKey()
    const answer =
      pick.how === 'same'
        ? await swapPiece(api, pack.id, { lineId: line.id, ...pieceRef(pick.piece), quantity }, key)
        : await proposePiece(api, pack.id, { lineId: line.id, answer: pick.how === 'other' ? 'REPLACED' : 'LEFT_OUT', quantity, instead: pick.how === 'other' ? pieceRef(pick.piece) : null, words: null }, key)
    setBusy(false)
    if (!answer.ok) {
      if (failed(answer.problem)) return
      feedback('error')
      return setOther((before) => ({ ...before, busy: false, problem: `${t('other.failed')} ${wordsOf(answer.problem)}` }))
    }
    feedback('success')
    setOther({ line: null, busy: false, problem: null })
    setUse(null)
    setSaid(null)
    const next = answer.value.package
    setPack(next)
    if (next.lastStep) setBack({ kind: 'package', packageId: next.id, stepId: next.lastStep.id, words: pick.how === 'same' ? t('other.swapped', { name: pieceName(t, pick.piece.name) }) : t('other.sent') })
    await read()
    if (pick.how === 'same' && scanAfter) await scanIn(scanAfter)
  }

  const onAction = (action: BoxAction) => {
    switch (action.type) {
      case 'code':
        return void onCode(action.code)
      case 'openBox':
        return router.replace(`/floor/pack?box=${action.row.shipmentId}`)
      case 'list':
        return router.replace('/floor/pack')
      case 'home':
        return router.push('/floor')
      case 'retry':
        setLoad('loading')
        return void (shipmentId ? read() : readList().then((answer) => setLoad('kind' in answer ? (answer.kind === 'offline' ? 'offline' : 'unavailable') : 'ready')))
      case 'takeOver':
        setBusy(true)
        return void openToPack(api, shipmentId!, true, newIdempotencyKey()).then((answer) => {
          mine.current = answer.ok
          setBusy(false)
          void read()
        })
      case 'use': {
        const line = pack?.lines.find((entry) => entry.id === use?.lineId)
        if (!use || !line) return
        return void instead(line, { how: use.fits === 'SAME' ? 'same' : 'other', piece: use.piece }, use.basket)
      }
      case 'openElsewhere':
        return elsewhere ? router.replace(`/floor/pack?box=${elsewhere}`) : undefined
      case 'pickBox':
        return setPicked(action.boxId)
      case 'scanNext':
        setUse(null)
        setElsewhere(null)
        return setSaid(null)
      case 'weigh':
        setWeighBox(null)
        return setWeight({ open: true, busy: false, problem: null })
      case 'weightClose':
        weightLeft.current = fullKey
        setWeighBox(null)
        return setWeight((before) => ({ ...before, open: false }))
      case 'close':
        return void close(action.body)
      case 'row': {
        if (choosing && !action.row.done) return void scanIn(choosing, action.row.cellId)
        if (stage !== 'pack' && stage !== 'full' && stage !== 'waiting') return
        // A piece the customer's package may swap, and nothing of it is here to press in: the way for another piece at once.
        const line = lineOfPiece(pack, action.row)
        if (action.row.packed === 0 && action.row.put.length === 0 && line && !pack?.asked) return setOther({ line, busy: false, problem: null })
        return setTakeOutRow(action.row)
      }
      case 'putIn':
        setTakeOutRow(null)
        return void scanIn(action.code, action.cellId ?? undefined)
      case 'takeOut': {
        const box = openBox
        if (!box) return
        setBusy(true)
        return void takeOut(api, shipmentId!, box.id, action.code, stepKey(deviceId, newIdempotencyKey())).then((answer) => {
          setBusy(false)
          setTakeOutRow(null)
          if (!answer.ok) {
            if (!failed(answer.problem)) say('bad', wordsOf(answer.problem))
          } else {
            feedback('success')
            weightLeft.current = null
            say('good', t('out.done', { code: basketNameOf(action.code) }))
          }
          void read()
        })
      }
      case 'takeOutClose':
        return setTakeOutRow(null)
      case 'other':
        return setOther({ line: action.line, busy: false, problem: null })
      case 'otherPick':
        return other.line ? void instead(other.line, action.pick, null) : undefined
      case 'otherClose':
        return setOther({ line: null, busy: false, problem: null })
      case 'courier':
        return setCourier({ open: true, busy: false, problem: null })
      case 'courierClose':
        return setCourier({ open: false, busy: false, problem: null })
      case 'courierCode': {
        if (courier.busy) return
        setCourier({ open: true, busy: true, problem: null })
        return void sendCourierNumber(api, shipmentId!, action.code, newIdempotencyKey()).then((answer) => {
          if (answer.ok) {
            feedback('success')
            show(answer.value)
            return setCourier({ open: false, busy: false, problem: null })
          }
          if (failed(answer.problem)) return
          feedback('error')
          const code = answer.problem.kind === 'refused' ? answer.problem.code : null
          setCourier({ open: true, busy: false, problem: code === 'OWN_LABEL' || code === 'NOT_A_NUMBER' ? t(`courier.${code}`) : `${t('courier.failed')} ${wordsOf(answer.problem)}` })
        })
      }
      case 'undo':
        return void undo()
      case 'printAgain':
        setBusy(true)
        return void printLabelAgain(api, shipmentId!, action.boxId, stepKey(deviceId, newIdempotencyKey())).then((answer) => {
          setBusy(false)
          if (!answer.ok && failed(answer.problem)) return
          feedback(answer.ok ? 'success' : 'error')
          setJobs((before) => ({ ...before, [action.boxId]: { id: answer.ok ? (answer.value.jobs[0]?.jobId ?? null) : null, status: answer.ok ? 'QUEUED' : null, problem: !answer.ok, at: Date.now() } }))
          if (!answer.ok) setNotes([wordsOf(answer.problem)])
        })
      case 'pdf':
        return void marksPdf(api, shipmentId!, [action.boxId], stepKey(deviceId, newIdempotencyKey())).then((answer) => {
          if (answer.ok) {
            printPdf(answer.value)
            setJobs((before) => ({ ...before, [action.boxId]: { id: null, status: 'PDF', problem: false, at: Date.now() } }))
          } else if (!failed(answer.problem)) setNotes([wordsOf(answer.problem)])
        })
      case 'weighBare':
        if (!bare) return
        setWeighBox(bare.id)
        return setWeight({ open: true, busy: false, problem: null })
      case 'printNote':
      case 'printCourier':
      case 'markPacked': {
        const send = action.type === 'printNote' ? printNote : action.type === 'printCourier' ? printCourierLabels : markPacked
        setBusy(true)
        return void send(api, shipmentId!, stepKey(deviceId, newIdempotencyKey())).then((answer) => {
          setBusy(false)
          if (!answer.ok && failed(answer.problem)) return
          feedback(answer.ok ? 'success' : 'error')
          setNotes(!answer.ok ? [wordsOf(answer.problem)] : action.type === 'markPacked' ? [] : [t('done.sentToPrinter')])
          if (action.type === 'markPacked') void read()
        })
      }
      case 'photoBack': {
        const last = page?.box.lastPhoto
        if (!last || busy) return
        setBusy(true)
        return void takeBackPhoto(api, shipmentId!, last.id, newIdempotencyKey()).then((answer) => {
          setBusy(false)
          if (!answer.ok && !failed(answer.problem)) setNotes([wordsOf(answer.problem)])
          if (answer.ok) feedback('success')
          void read()
        })
      }
      case 'photo':
        return setPhoto({ open: true, busy: false, failed: null })
      case 'openAgain':
        return void openAgain(action.boxId)
    }
  }

  const sendPhoto = async (blob: Blob) => {
    if (!shipmentId || !page) return
    setPhoto({ open: true, busy: true, failed: null })
    const answer = await sendBoxPhoto(api, shipmentId, blob, mediaName(page.box.number, 'photo', new Date(), blob.type))
    if (!answer.ok) {
      if (failed(answer.problem)) return
      feedback('error')
      return setPhoto({ open: true, busy: false, failed: wordsOf(answer.problem) })
    }
    feedback('success')
    setPhoto({ open: false, busy: false, failed: null })
    void read()
  }

  if (!me) return null
  const closed = page ? closedBoxes(page.bench) : []
  const state: BoxViewModel['state'] = !can ? 'noPermission' : shipmentId ? (load === 'ready' && page ? 'ready' : load === 'ready' ? 'loading' : load) : load === 'ready' ? 'list' : load
  return (
    <BoxView
      camera={zxingCamera}
      owed={shipmentId && page && (page.box.status === 'DRAFT' || page.box.status === 'PACKED') ? <LabelsOwedFloor api={api} on={{ shipmentId }} language={floorLocale} version={page.bench.shipment.version} onChanged={() => void read()} /> : null}
      onAction={onAction}
      onFrame={onFrame}
      model={{
        frame,
        state,
        boxes,
        page,
        stage,
        rows,
        kept: kept.length,
        pack,
        said,
        use: use?.fits === 'SAME' || use?.fits === 'OTHER' ? use.fits : null,
        choose: choosing !== null,
        resting: busy || (weight.open && weighed !== null) || other.line !== null || takeOutRow !== null || courier.open || photo.open,
        next: boxes && shipmentId ? nextBox(boxes.toPack, shipmentId) : null,
        weight: { open: weight.open && weighed !== null, ...(page ? boxNow(page, weighed, kept) : { pieces: 0, all: false }), types: page?.bench.packagingTypes ?? [], suggestedId: weighed?.packagingType?.id ?? page?.bench.suggestedPackagingTypeId ?? null, before: page?.box.typedSizes ?? [], points: page?.box.points ?? false, online, busy: weight.busy, kept: kept.length, problem: weight.problem },
        other,
        takeOut: takeOutRow,
        courier,
        done: page
          ? {
              box: page.box,
              boxes: closed.map((carton) => {
                const job = labelOf(carton)
                return { carton, label: labelState({ current: carton.marksCurrent, job: job.status, problem: job.problem, ms: job.at === undefined ? 0 : now - job.at, before: carton.marksPrintedBefore }), why: job.why ?? null }
              }),
              fresh,
              online,
              busy: busy ? t('box.wait') : null,
              settling,
              bare: bare?.seq ?? null,
              rtl: floorLocale === 'ur',
              locale: floorLocale,
              notes,
            }
          : null,
        // Somebody else packs it now: what this packer did before is theirs to change.
        undo: back && stage !== 'taken' ? { words: back.words, busy } : null,
        openBoxId: openBox?.id ?? null,
        elsewhere: elsewhere !== null,
        busy,
        now,
        locale: floorLocale === 'it' ? 'it' : 'en',
        rtl: floorLocale === 'ur',
      }}
    >
      <MediaWindow open={photo.open ? { kind: 'PHOTO', title: t('done.photo') } : null} busy={photo.busy} failed={photo.failed} onPhoto={(blob) => void sendPhoto(blob)} onVoice={() => undefined} onClose={() => setPhoto({ open: false, busy: false, failed: null })} />
    </BoxView>
  )
}
