'use client'

import { useCallback, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { lookAtFiles, takeBackFiles, takeFiles, type FileRow, type FileSent, type Given } from './api'
import { answered, cameNow, comesIn, countOf, inBooks, joined, LARGEST, newOnes, oursSaid, oursWaits, partsOfFiles, TAKES, wentBack } from './model'
import { FilesWindow, type FilesState } from './view/FilesWindow'

const base64Of = (file: File): Promise<string> =>
  new Promise((done, failed) => {
    const reader = new FileReader()
    reader.onload = () => done(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => failed(reader.error)
    reader.readAsDataURL(file)
  })
const problemOf = (error: unknown): FilesState['problem'] => (isApiError(error) && error.kind === 'forbidden' ? 'forbidden' : !isApiError(error) || error.kind === 'unavailable' ? 'lost' : 'other')
const tooLarge = (file: File): FileRow => ({ key: `${file.name}/${file.size}`, name: file.name, zip: null, state: 'NO', why: 'TOO_LARGE', who: null, sender: null, known: null, invoices: [] })

/**
 * "From a file…": the files are chosen (or dropped anywhere on the page), each one is said for what it is, and one press brings in those that can
 * come. `pick` opens the computer's own window for files at once; `open` this one, to drop them there.
 */
export function useFromFile({ api, companyId, today, may, onTaken }: { readonly api: ApiClient; readonly companyId: string | null; readonly today: string; readonly may: boolean; /** Invoices are in: the files that lie in the books now, by name; `out`: the Undo of these was answered. */ readonly onTaken: (files: readonly string[], out?: boolean) => void }) {
  const t = useT('finance-money')
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [state, setState] = useState<FilesState | null>(null)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const sent = useRef<FileSent[][]>([])
  /** A window that was closed while it read answers to nobody. */
  const turn = useRef(0)
  /** Files that come while others are read wait their turn. */
  const line = useRef<Promise<void>>(Promise.resolve())
  const waits = useRef(0)

  const fresh = (noLink: boolean): FilesState => ({ phase: 'pick', noLink, rows: [], removed: [], ours: {}, reading: null, day: today, lock: null, who: [], problem: null })
  const open = (noLink = false) => {
    turn.current += 1
    sent.current = []
    setState(fresh(noLink))
  }
  const close = useCallback(() => {
    turn.current += 1
    setState((current) => (current?.phase === 'taking' ? current : null))
  }, [])

  const readPart = async (files: readonly File[], mine: number) => {
    if (!companyId || mine !== turn.current) return
    try {
      for (const part of partsOfFiles(files)) {
        // An empty file has nothing to send.
        const full = (await Promise.all(part.map(async (file) => ({ name: file.name, content: await base64Of(file) })))).filter((file) => file.content !== '')
        const answer = full.length > 0 ? await lookAtFiles(api, companyId, full) : null
        if (mine !== turn.current) return
        if (answer) sent.current.push(full)
        const said = answer?.rows ?? []
        setState((current) =>
          current
            ? {
                ...current,
                rows: joined(current.rows, said),
                // Taken out before and brought again: it is wanted after all.
                removed: current.removed.filter((key) => !said.some((row) => row.key === key)),
                who: answer && answer.who.length > 0 ? answer.who : current.who,
                reading: { done: (current.reading?.done ?? 0) + part.length, of: current.reading?.of ?? part.length },
              }
            : current,
        )
      }
    } catch (error) {
      if (mine === turn.current) setState((current) => (current ? { ...current, problem: problemOf(error) } : current))
    }
  }

  const read = (files: readonly File[]) => {
    if (!companyId || files.length === 0 || state?.phase === 'taking') return
    if (!state) {
      turn.current += 1
      sent.current = []
    }
    const mine = turn.current
    const fits = files.filter((file) => file.size <= LARGEST)
    waits.current += 1
    setState((current) => {
      const now = current ?? fresh(false)
      return { ...now, phase: 'reading', rows: joined(now.rows, files.filter((file) => file.size > LARGEST).map(tooLarge)), reading: { done: now.reading?.done ?? 0, of: (now.reading?.of ?? 0) + fits.length }, problem: null }
    })
    line.current = line.current
      .then(() => readPart(fits, mine))
      .then(() => {
        waits.current -= 1
        if (mine === turn.current && waits.current === 0) setState((current) => (current ? { ...current, phase: current.rows.length > 0 ? 'seen' : 'pick', reading: null } : current))
      })
  }

  const take = async () => {
    if (!state || !companyId || state.phase !== 'seen' || countOf(state.rows, state.ours) === 0 || oursWaits(state.rows, state.ours)) return
    const asked = state
    setState({ ...asked, phase: 'taking', problem: null })
    let rows: readonly FileRow[] = asked.rows
    let failed: FilesState['problem'] = null
    const ours = oursSaid(asked.rows, asked.ours)
    const given: Given[] = []
    try {
      for (const files of sent.current) {
        const said = (await takeFiles(api, companyId, files, { receivedOn: asked.day, without: asked.removed, lockReason: asked.lock?.reason.trim() ?? '', ours }, newIdempotencyKey())).rows
        given.push(...said.flatMap((row) => (row.given ? [row.given] : [])))
        rows = answered(rows, said)
      }
    } catch (error) {
      failed = problemOf(error)
    }
    const came = cameNow(asked.rows, rows)
    if (came.length === 0 && given.length > 0) {
      // The number was written, and then the bill was refused: that alone goes back too.
      const names = [...new Set(asked.rows.flatMap((row) => (row.maybe && given.some((one) => one.partyId === row.maybe!.id) ? [row.maybe.name] : [])))].join(', ')
      onTaken(inBooks(rows))
      doneWithUndo({
        message: t('file.onlyNumbers', { names }),
        undo: async (undoKey) => {
          if ((await takeBackFiles(api, companyId, [], given, t('back.undone'), undoKey)).numbersStay.length > 0) throw new Error('refused')
        },
        undone: t('file.undoneOnlyNumbers', { names }),
        refusal: () => t('file.numbersStay', { names }),
        onAnswer: () => onTaken(inBooks(rows)),
      })
    }
    if (came.length > 0) {
      const inNow = asked.rows.filter((row) => rows.some((now) => now.key === row.key && now.state === 'IN'))
      const suppliers = newOnes(inNow, asked.ours).length
      const wasIn = new Set(inBooks(asked.rows))
      const nowIn = inBooks(rows)
      onTaken(nowIn)
      let gone: string[] = []
      doneWithUndo({
        message: [t('file.done', { count: came.length }), ...(suppliers > 0 ? [t('file.doneNew', { count: suppliers })] : [])].join(' '),
        undo: async (undoKey) => {
          const { back, stay, numbersStay } = await takeBackFiles(api, companyId, came, given, t('back.undone'), undoKey)
          if (back === 0) throw new Error('refused')
          gone = wentBack(rows, wasIn, stay)
          if (stay.length > 0 || numbersStay.length > 0) {
            toast([...(stay.length > 0 ? [t('file.partBack', { numbers: stay.join(', ') })] : [t('file.undone')]), ...(numbersStay.length > 0 ? [t('file.numbersStay', { names: numbersStay.join(', ') })] : [])].join(' '), 'danger')
            return 'said'
          }
        },
        undone: [t(suppliers > 0 ? 'file.undoneNew' : 'file.undone'), ...(given.length > 0 ? [t('file.undoneOurs', { count: given.length })] : [])].join(' '),
        refusal: () => t('file.noBack'),
        // A refused Undo, or an invoice that stays: its file lies in the books as before.
        onAnswer: () => (gone.length > 0 ? onTaken(gone, true) : onTaken(nowIn)),
      })
    }
    // All that was to come in is in: the list behind the window says the rest. What stays out was read before the press.
    if (!failed && comesIn(asked.rows).every((row) => rows.some((now) => now.key === row.key && (now.state === 'IN' || now.state === 'HERE')))) return setState(null)
    // A month that is closed softly: the same files once more, with the reason.
    const asksWhy = asked.lock === null && rows.some((row) => row.why === 'SOFT_LOCKED')
    setState({ ...asked, rows: asksWhy ? rows.map((row) => (row.why === 'SOFT_LOCKED' ? { ...row, state: 'READY', why: null } : row)) : rows, phase: 'seen', lock: asksWhy ? { reason: '' } : asked.lock, problem: failed })
  }

  const drop = {
    onDragOver: (event: DragEvent) => {
      if (!may || !event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setOver(true)
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (event: DragEvent) => {
      if (!may || !event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setOver(false)
      read([...event.dataTransfer.files])
    },
  }

  const element: ReactNode = may ? (
    <>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={TAKES}
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          read([...(event.target.files ?? [])])
          event.target.value = ''
        }}
      />
      {state ? (
        <FilesWindow
          model={state}
          today={today}
          onFiles={read}
          onMore={() => input.current?.click()}
          onOut={(key) => setState((current) => (current ? { ...current, rows: current.rows.filter((row) => row.key !== key), removed: [...current.removed, key] } : current))}
          onOurs={(sender, answer) => setState((current) => (current ? { ...current, ours: { ...current.ours, [sender]: answer } } : current))}
          onDay={(day) => setState((current) => (current ? { ...current, day, lock: null } : current))}
          onReason={(reason) => setState((current) => (current ? { ...current, lock: { reason } } : current))}
          onTake={() => void take()}
          onClose={close}
        />
      ) : null}
    </>
  ) : null
  return { element, pick: () => input.current?.click(), open, /** Files that were chosen somewhere else (the e-invoice of a mail). */ read, drop, over }
}
