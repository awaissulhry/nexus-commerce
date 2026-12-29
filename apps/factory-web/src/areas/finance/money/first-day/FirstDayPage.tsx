'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { useCoalesced, useLive } from '../../_shared/hooks'
import { companyToday, readProblem } from '../../_shared/model'
import { getOldOnes, takeOut, writeOldOnes, type OldList, type OldRow, type Side } from './api'
import { backAgain, emptyRow, FIRST_DAY_NAMESPACE, FIRST_DAY_PATH, isEmpty, pasted, readRow, withRoom, type Typed } from './model'
import { FirstDayView } from './view/FirstDayView'

/**
 * Finance › What was open on the first day (one address for each side): the invoices of the old program that customers still pay, and those we still pay. Typed,
 * or copied from a sheet and pasted into any line. One press writes them all; a line that is not right stays, with its reason. Undo takes them out.
 */
export function FirstDayPage(props: { readonly side: Side }) {
  return (
    <WithMessages namespaces={[FIRST_DAY_NAMESPACE, 'finance']}>
      <Container {...props} />
    </WithMessages>
  )
}

const refused = (error: unknown): string => (isApiError(error) && error.kind === 'forbidden' ? 'forbidden' : !isApiError(error) || error.kind === 'unavailable' ? 'lost' : 'other')

function Container({ side }: { readonly side: Side }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const prefix = usePathname().replace(/\/finance\/.*$/, '')
  const t = useT(FIRST_DAY_NAMESPACE)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const companyId = session.company?.id ?? null
  const today = companyToday()
  const sides = useMemo<Side[]>(() => [...(session.permissions.includes('payments.view') ? (['CUSTOMER'] as const) : []), ...(session.permissions.includes('payables.view') ? (['SUPPLIER'] as const) : [])], [session.permissions])

  const [lists, setLists] = useState<Partial<Record<Side, { value: OldList | null; problem: string | null }>>>({})
  const [typed, setTyped] = useState<Record<Side, readonly Typed[]>>(() => ({ CUSTOMER: withRoom([]), SUPPLIER: withRoom([]) }))
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** The same lines pressed again after a lost answer are the same press. */
  const press = useRef<{ key: string; of: string } | null>(null)

  const read = useCallback(async () => {
    if (!companyId || !sides.includes(side)) return
    try {
      const value = await getOldOnes(api, side, companyId)
      setLists((current) => ({ ...current, [side]: { value, problem: null } }))
    } catch (error) {
      setLists((current) => ({ ...current, [side]: { value: current[side]?.value ?? null, problem: readProblem(error) } }))
    }
  }, [api, companyId, side, sides])
  useEffect(() => {
    void read()
  }, [read])
  const again = useCoalesced(() => void read(), 1200)
  useLive((change) => {
    if (/^(old_invoice|payment|supplier_invoice)\./.test(change.type)) again()
  }, () => void read())

  const list = lists[side] ?? { value: null, problem: null }
  const rows = typed[side]
  const change = (next: (rows: readonly Typed[]) => readonly Typed[]) => setTyped((current) => ({ ...current, [side]: withRoom(next(current[side])) }))

  const write = async () => {
    if (!companyId || !list.value || busy) return
    setAsked(true)
    setProblem(null)
    const lines = rows.filter((row) => !isEmpty(row)).map((row) => ({ row, ...readRow(row, list.value!, today) }))
    const ready = lines.filter((one) => one.ask !== null)
    if (ready.length === 0) return
    const of = JSON.stringify(ready.map((one) => one.ask))
    if (press.current?.of !== of) press.current = { key: newIdempotencyKey(), of }
    setBusy(true)
    try {
      const answers = await writeOldOnes(api, side, companyId, ready.map((one) => one.ask!), press.current.key)
      press.current = null
      const said = new Map(ready.map((one, at) => [one.row.key, answers[at]!]))
      change((current) => current.flatMap((row) => (said.has(row.key) ? (said.get(row.key)!.state === 'NO' ? [{ ...row, said: said.get(row.key)!.why }] : []) : [row])))
      const came = answers.flatMap((answer) => (answer.state === 'IN' && answer.id ? [answer.id] : []))
      const here = answers.filter((answer) => answer.state === 'HERE').length
      const wrote = ready.filter((_, at) => answers[at]!.state === 'IN')
      if (lines.length === ready.length && answers.every((answer) => answer.state !== 'NO')) setAsked(false)
      if (came.length > 0) {
        doneWithUndo({
          message: [t('said.in', { count: came.length }), ...(here > 0 ? [t('said.here', { count: here })] : [])].join(' '),
          undo: async (key) => {
            const { out, stay } = await takeOut(api, side, came, t('undoReason'), key)
            if (out === 0) throw new Error('refused')
            // Undone to correct something: nobody types or pastes them a second time.
            change((current) => backAgain(current, wrote.map((one) => one.row).filter((row) => !stay.includes(row.number.trim()))))
            if (stay.length > 0) {
              toast(t('said.partBack', { numbers: stay.join(', ') }), 'danger')
              return 'said'
            }
          },
          undone: [t('said.undone', { count: came.length }), ...(wrote.some((one) => one.isNew) ? [t(`said.newStay.${side}`)] : [])].join(' '),
          refusal: () => t('said.noBack'),
          onAnswer: () => void read(),
        })
      } else if (here > 0) toast(t('said.here', { count: here }), 'success')
      await read()
    } catch (error) {
      setProblem(`problem.${refused(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const out = async (row: OldRow) => {
    if (!companyId || busy) return
    setBusy(true)
    try {
      const { out } = await takeOut(api, side, [row.id], t('outReason'), newIdempotencyKey())
      if (out === 0) toast(t('said.noOut', { number: row.number }), 'danger')
      else
        doneWithUndo({
          message: t('said.out', { number: row.number }),
          undo: async (key) => {
            const [answer] = await writeOldOnes(api, side, companyId, [{ partyId: row.party.id, number: row.number, day: row.day, ...(row.due ? { due: row.due } : {}), currency: row.currency, amount: row.amount ?? 0 }], key)
            if (answer?.state === 'NO') throw new Error('refused')
          },
          undone: t('said.outUndone', { number: row.number }),
          refusal: () => t('said.noOutBack'),
          onAnswer: () => void read(),
        })
      await read()
    } catch (error) {
      toast(t(`problem.${refused(error)}`), 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <FirstDayView
      model={{ side, sides, list, rows, asked, today, busy, problem, prefix }}
      actions={{
        onSide: (next) => {
          setAsked(false)
          setProblem(null)
          router.push(`${prefix}${FIRST_DAY_PATH[next]}`)
        },
        onCell: (key, cell, text) => change((current) => current.map((row) => (row.key === key ? { ...row, [cell]: text, said: null } : row))),
        onPick: (key, name) => change((current) => current.map((row) => (row.key === key ? { ...row, who: name, said: null } : row))),
        onPaste: (key, text) => {
          const next = pasted(rows, key, text)
          if (next === null) return false
          setTyped((current) => ({ ...current, [side]: next }))
          return true
        },
        onClear: (key) => change((current) => current.map((row) => (row.key === key ? emptyRow() : row)).filter((row, at, all) => !isEmpty(row) || at === all.length - 1)),
        onWrite: () => void write(),
        onOut: (row) => void out(row),
        onRetry: () => void read(),
      }}
    />
  )
}
