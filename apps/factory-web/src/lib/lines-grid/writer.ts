import { afterAnswers, typedInto, withRefused, writesSomething, type CellInput, type RowResult, type RowWrite, type Unsaved, type WriteRows } from './model'

/**
 * Session 2 PR 2 — the grid's writes, one after the other: the cells typed in one tick are ONE write (a cell, a range cleared or filled),
 * a paste is ONE write, and each waits for the answer of the one before. It keeps what is typed and not saved yet.
 *
 * `settle()` (the lead's points 1 and 2): Send, Save and close and the office's Confirm wait for it — every cell typed until now has its
 * answer, whatever was still waiting in here — and it gives what is NOT saved, so nobody sends an order without knowing.
 */
export interface GridWriter {
  /** A typed cell: it goes with the other cells of this tick. */
  readonly queue: (key: string, columnId: string, input: CellInput) => void
  /** Many rows at once (a paste, the rows tried again). */
  readonly send: (batch: readonly RowWrite[]) => void
  /** Work in its turn, after the writes before it (a paste that waits for a product's colours). */
  readonly after: (work: () => Promise<void> | void) => void
  /** What is typed goes now (the grid leaves the page). */
  readonly flush: () => void
  /** Ends when every typed cell has its answer; what is not saved then. */
  readonly settle: () => Promise<Unsaved>
  /** What was refused is let go (the host's Discard): its cells read as saved again. */
  readonly forget: () => void
  /** One typed cell is let go: it reads as saved again. What else is typed in its row goes, when this cell was what the row waited for. */
  readonly drop: (key: string, columnId: string) => void
  /** Every row not saved goes again. */
  readonly retry: () => void
  readonly unsaved: () => Unsaved
  /** What is typed in this row is on its way: not answered yet. */
  readonly going: (key: string) => boolean
  /** Something is typed, on its way, or not saved. */
  readonly busy: () => boolean
}

export interface GridWriterDoor {
  /** The host's write seam, its newest (undefined: the grid reads only). */
  readonly write: () => WriteRows | undefined
  /** Whether a row is a line of the host (an empty row with nothing in it is never sent). */
  readonly isLine: (key: string) => boolean
  readonly words: (key: string, params?: Record<string, string | number>) => string
  readonly onUnsaved: (unsaved: Unsaved) => void
  readonly onSaving: () => void
  readonly onAnswers: (results: readonly RowResult[]) => void
  /**
   * A cell that was refused goes again with its row, or with "Try again"; or a value waited behind a running save: what goes in its place. Null: the same. Asked when the row was read anew, so that
   * what somebody else wrote there since is never written over unseen.
   */
  readonly again?: (key: string, columnId: string, input: CellInput) => CellInput | null
  /** It was held back: its person is told what stands there now. */
  readonly onHeld?: (key: string, columnId: string, input: CellInput) => void
}

/** The host reads a refused row again and draws it: asked before that, a cell would still say its old words. */
export const READ_ANEW_MS = 60

export function createGridWriter(door: GridWriterDoor): GridWriter {
  let unsaved: Unsaved = new Map()
  let chain: Promise<void> = Promise.resolve()
  let running = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const pending = new Map<string, RowWrite>()
  const flying = new Map<string, number>()

  const keep = (next: Unsaved) => {
    unsaved = next
    door.onUnsaved(next)
  }
  const after = (work: () => Promise<void> | void) => {
    running += 1
    chain = chain
      .then(work)
      .catch(() => undefined)
      .then(() => {
        running -= 1
      })
  }
  /**
   * Cells refused before go again beside those typed now (`all`: each of them is one, "Try again"), and a value typed while another save was running goes only
   * now (`waited`): the host may hold one back. Gives the batch as it goes.
   */
  const askedAgain = async (batch: readonly RowWrite[], all: boolean, waited: boolean): Promise<readonly RowWrite[]> => {
    const { again } = door
    const olds = () => batch.flatMap(({ key, cells }) => (unsaved.get(key)?.refusal ? Object.entries(unsaved.get(key)!.cells).filter(([id, input]) => input.kind !== 'unclear' && (all || !(id in cells))).map(([id, input]) => ({ key, id, input })) : []))
    if (!again || (!waited && olds().length === 0)) return batch
    await new Promise((resolve) => setTimeout(resolve, READ_ANEW_MS))
    const hold = (key: string, id: string, input: CellInput): CellInput | null => {
      const other = again(key, id, input)
      if (!other) return null
      door.onHeld?.(key, id, input)
      keep(typedInto(unsaved, [{ key, cells: { [id]: other } }]))
      return other
    }
    for (const { key, id, input } of olds()) hold(key, id, input)
    if (!waited || all) return batch
    const asked = batch.map(({ key, cells }) => ({
      key,
      cells: Object.fromEntries(
        Object.entries(cells).flatMap(([id, input]): [string, CellInput][] => {
          if (input.kind === 'unclear') return [[id, input]]
          // Typed anew since: the newer one is asked in its own turn; this one goes only over what its person knew.
          if (unsaved.get(key)?.cells[id] !== input) return again(key, id, input) ? [] : [[id, input]]
          return [[id, hold(key, id, input) ?? input]]
        }),
      ),
    }))
    // Every value of a row was typed anew since: nothing of it goes now.
    return asked.filter(({ cells }, index) => Object.keys(cells).length > 0 || Object.keys(batch[index]!.cells).length === 0)
  }
  const run = async (typedNow: readonly RowWrite[], all: boolean, waited: boolean) => {
    const onWrite = door.write()
    if (!onWrite) return
    const batch = await askedAgain(typedNow, all, waited)
    // "Try again" sends what stands in the cells now: one of them may be held back.
    const writes = withRefused(all ? batch.filter(({ key }) => unsaved.get(key)?.refusal).map(({ key }) => ({ key, cells: {} })) : batch, unsaved)
    const asked = writes.filter((write) => door.isLine(write.key) || writesSomething(write))
    // An empty row with everything cleared again is empty: nothing of it waits, no word of a refusal stays.
    const emptied = writes.filter((write) => !asked.includes(write)).map((write) => write.key)
    if (emptied.length > 0) keep(new Map([...unsaved].filter(([key, row]) => !emptied.includes(key) || writesSomething({ key, cells: row.cells }))))
    if (asked.length === 0) return door.onAnswers([])
    door.onSaving()
    // A cell the grid itself cannot read (a number that is not clear) is refused here, in its cell; its row waits, the others go.
    const unclear = asked.flatMap((write): RowResult[] => {
      const cell = Object.entries(write.cells).find(([, input]) => input.kind === 'unclear')
      return cell?.[1].kind === 'unclear' ? [{ key: write.key, ok: false, cell: cell[0], words: door.words(cell[1].say.key, cell[1].say.params) }] : []
    })
    const sent = asked.filter((write) => !unclear.some((result) => result.key === write.key))
    let results: readonly RowResult[] = []
    if (sent.length > 0)
      try {
        results = await onWrite(sent)
      } catch {
        results = sent.map((write) => ({ key: write.key, ok: false, cell: null, words: door.words('save.failed') }))
      }
    keep(afterAnswers(unsaved, asked, [...unclear, ...results]))
    door.onAnswers([...unclear, ...results])
  }
  const send = (batch: readonly RowWrite[], all = false) => {
    if (batch.length === 0) return
    for (const { key } of batch) flying.set(key, (flying.get(key) ?? 0) + 1)
    const waited = running > 0
    keep(typedInto(unsaved, batch)) // what is typed shows at once, until its write is answered
    after(() =>
      run(batch, all, waited).finally(() => {
        for (const { key } of batch) flying.set(key, (flying.get(key) ?? 1) - 1)
      }),
    )
  }
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const batch = [...pending.values()]
    pending.clear()
    send(batch)
  }
  return {
    queue: (key, columnId, input) => {
      pending.set(key, { key, cells: { ...(pending.get(key)?.cells ?? {}), [columnId]: input } })
      timer ??= setTimeout(flush, 0)
    },
    send: (batch) => send(batch),
    after,
    flush,
    settle: async () => {
      for (;;) {
        flush()
        const tail = chain
        await tail
        if (chain === tail && pending.size === 0) return unsaved
      }
    },
    forget: () => {
      pending.clear()
      if (unsaved.size > 0) keep(new Map())
    },
    drop: (key, columnId) => {
      const row = unsaved.get(key)
      if (!row || !(columnId in row.cells)) return
      const { [columnId]: _gone, ...cells } = row.cells
      void _gone
      const next = new Map(unsaved)
      const waited = row.refusal?.cell === columnId
      if (Object.keys(cells).length === 0) next.delete(key)
      else next.set(key, { cells, refusal: waited ? null : row.refusal })
      keep(next)
      if (waited && Object.keys(cells).length > 0) send([{ key, cells }])
    },
    retry: () => send([...unsaved].map(([key, row]) => ({ key, cells: row.cells })), true),
    unsaved: () => unsaved,
    going: (key) => pending.has(key) || (flying.get(key) ?? 0) > 0,
    busy: () => pending.size > 0 || running > 0 || unsaved.size > 0,
  }
}
