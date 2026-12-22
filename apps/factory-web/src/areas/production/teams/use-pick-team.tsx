'use client'

import { useCallback, useState, type ReactNode } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useUndo } from '../../../lib/undo/use-undo'
import { handRefusalWords, HAND_NS } from '../hand/model'
import { getOrderTeams, putOrderTeams, type TeamFace, type TeamsBoard } from './api'
import { BOARD_NS, loadOf, type CardModel } from './model'
import { TEAMS_NOW_NS } from './now-model'
import { PickTeamWindow } from './view/NowWindows'

/**
 * One order to one team in ONE press (or by a card dropped on the team), with its Undo: the same command with the teams the order had. An order
 * that was printed and split between teams keeps what the cards say: it opens the whole window ("Give to a team…"), as two teams on one order do.
 */
export function usePickTeam(api: ApiClient, options: { readonly board: TeamsBoard | null; readonly onWhole: (card: CardModel) => void; readonly onChanged: () => void }): { readonly open: (card: CardModel) => void; readonly give: (card: CardModel, team: TeamFace) => void; readonly window: ReactNode } {
  const t = useT(TEAMS_NOW_NS)
  const tb = useT(BOARD_NS)
  const th = useT(HAND_NS)
  const { doneWithUndo } = useUndo()
  const [card, setCard] = useState<CardModel | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { board, onWhole, onChanged } = options

  const give = useCallback(
    async (order: CardModel, team: TeamFace) => {
      setBusy(true)
      setProblem(null)
      try {
        const before = await getOrderTeams(api, order.orderId)
        if (before.printed && before.mode === 'SPLIT') {
          setCard(null)
          return onWhole(order)
        }
        const answer = await putOrderTeams(api, order.orderId, { version: before.version, rows: [{ teamId: team.id, inCharge: true, basketShare: null }] })
        setCard(null)
        doneWithUndo({
          message: t('team.done', { order: order.number, team: team.name }),
          undo: async (key) => void (await putOrderTeams(api, order.orderId, { version: answer.version, rows: before.rows.map((row) => ({ teamId: row.team.id, inCharge: row.inCharge, basketShare: row.basketShare })) }, key)),
          refusal: (error) => handRefusalWords(error, th),
          onAnswer: onChanged,
        })
        onChanged()
      } catch (error) {
        // A drop has no window of its own: its refusal opens the list, with the words on top.
        setCard(order)
        setProblem(handRefusalWords(error, th))
        onChanged()
      } finally {
        setBusy(false)
      }
    },
    [api, doneWithUndo, onChanged, onWhole, t, th],
  )

  const has = (teamId: string): boolean => card !== null && (board?.columns.some((column) => column.team?.id === teamId && column.orders.some((order) => order.orderId === card.orderId)) ?? false)
  const window = card ? (
    <PickTeamWindow
      title={card.number}
      busy={busy}
      problem={problem}
      teams={(board?.teams ?? [])
        .map((team) => {
          const load = loadOf(board!.columns.find((column) => column.team?.id === team.id)?.load ?? { inWork: null, maxBaskets: null })
          return { team, takesNewOrders: team.takesNewOrders, has: has(team.id), load: load.kind === 'small' ? null : load.kind === 'of' ? tb('load.of', { count: load.inWork, max: load.max }) : tb('load.count', { count: load.inWork }) }
        })
        .sort((a, b) => Number(b.takesNewOrders) - Number(a.takesNewOrders))}
      onPick={(team) => void give(card, team)}
      onShare={() => {
        setCard(null)
        onWhole(card)
      }}
      onClose={() => {
        setCard(null)
        setProblem(null)
      }}
    />
  ) : null
  return {
    open: (next) => {
      setProblem(null)
      setCard(next)
    },
    give: (order, team) => void give(order, team),
    window,
  }
}
