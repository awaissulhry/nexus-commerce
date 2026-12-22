'use client'

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { applyMoves } from '../_shared/api'
import { readEverybody } from '../everybody/api'
import { bringPeople, makeTeam, putAway, readTeam, setLead, type Brought } from './api'
import { choicesOf, heldOf, NS, picksOf, problemOf, type Choice, type TeamPeopleChange, type TeamPeopleModel } from './model'
import { TeamPeopleView } from './TeamPeopleView'

/**
 * The window "New team" (Teams board) and "Who comes into this team?" (Factory structure): one press makes the team, puts the people who
 * exist into it and says who leads it. Its Undo puts everybody back where they were, gives the old leaders back, and a new team goes away.
 */

export interface TeamPeopleOptions {
  readonly sites: readonly { readonly id: string; readonly name: string }[]
  /** The site the page looks at; null: chosen in the window when there are several. */
  readonly siteId: string | null
  readonly onDone: (made: Brought) => void
  /** "Somebody new…": where a person who does not exist yet is added; null: not the reader's to do. */
  readonly onNew: ((teamId: string | null) => void) | null
}

export function useTeamPeople(options: TeamPeopleOptions): { readonly openNew: () => void; readonly openTeam: (team: { readonly id: string; readonly name: string; readonly siteId: string; readonly leader: string | null }) => void; readonly window: ReactNode } {
  const [model, setModel] = useState<TeamPeopleModel | null>(null)
  const api = useOfficeApi()
  const session = useOfficeSession()
  const keepsRecords = session.permissions.includes('people.employees.manage')
  const read = useRef(0)
  /** One press, one key: a second press after a lost answer finds the first one's team. */
  const key = useRef<string | null>(null)

  const readPeople = useCallback(
    (siteId: string, teamId: string | null) => {
      const id = ++read.current
      setModel((current) => current && { ...current, choices: null })
      if (siteId === '') return
      readEverybody(api, siteId).then(
        (all) => id === read.current && setModel((current) => current && { ...current, choices: choicesOf(all.people, { teamId, keepsRecords }) }),
        (error: unknown) => id === read.current && setModel((current) => current && { ...current, choices: [], problem: problemOf(error) }),
      )
    },
    [api, keepsRecords],
  )
  const open = useCallback(
    (team: TeamPeopleModel['team'], siteId: string) => {
      key.current = null
      setModel({ team, sites: options.sites, siteId, name: '', query: '', choices: null, chosen: [], leader: null, busy: false, problem: null })
      readPeople(siteId, team?.id ?? null)
    },
    [options.sites, readPeople],
  )
  const openNew = useCallback(() => open(null, options.siteId ?? (options.sites.length === 1 ? options.sites[0]!.id : '')), [open, options.siteId, options.sites])
  const openTeam = useCallback((team: { readonly id: string; readonly name: string; readonly siteId: string; readonly leader: string | null }) => open({ id: team.id, name: team.name, leader: team.leader }, team.siteId), [open])

  const onChange = (change: TeamPeopleChange) => {
    key.current = null
    setModel((current) => current && { ...current, ...change, problem: null })
    if (change.siteId !== undefined) readPeople(change.siteId, null)
  }
  const close = useCallback(() => {
    read.current += 1
    setModel(null)
  }, [])

  const window = useMemo(
    () =>
      model ? (
        <WithMessages namespaces={[NS, 'ds-words']}>
          <Window
            model={model}
            api={api}
            keyOf={() => (key.current ??= newIdempotencyKey())}
            onChange={onChange}
            onClose={close}
            onBusy={(busy, problem) => setModel((current) => current && { ...current, busy, problem })}
            onDone={options.onDone}
            onNew={options.onNew ? () => (close(), options.onNew!(model.team?.id ?? null)) : null}
          />
        </WithMessages>
      ) : null,
    // The window is drawn again with its own state only.
    [model, api, close, options.onDone, options.onNew],
  )
  return { openNew, openTeam, window }
}

function Window({ model, api, keyOf, onChange, onClose, onBusy, onDone, onNew }: { readonly model: TeamPeopleModel; readonly api: ApiClient; readonly keyOf: () => string; readonly onChange: (change: TeamPeopleChange) => void; readonly onClose: () => void; readonly onBusy: (busy: boolean, problem: TeamPeopleModel['problem']) => void; readonly onDone: (made: Brought) => void; readonly onNew: (() => void) | null }) {
  const t = useT(NS)
  const { doneWithUndo } = useUndo()
  const send = async () => {
    if (heldOf(model) || !model.choices) return
    const { choices, chosen, leader, team } = model
    const picks = picksOf(choices, chosen, leader)
    onBusy(true, null)
    try {
      const made = team ? await bringPeople(api, team.id, picks, keyOf()) : await makeTeam(api, { siteId: model.siteId, name: model.name.trim(), people: picks }, keyOf())
      const came = choices.filter((choice) => chosen.includes(choice.key))
      onClose()
      onDone(made)
      doneWithUndo({
        message: t(team ? 'said.came' : 'said.made', { count: made.came.length, team: made.team.name }),
        undo: () => putBack(api, made, came, team),
        refusal: (error) => t(problemOf(error).key),
        onAnswer: () => onDone(made),
      })
    } catch (error) {
      onBusy(false, problemOf(error))
    }
  }
  return <TeamPeopleView model={model} onChange={onChange} onSend={() => void send()} onClose={onClose} onNew={onNew} />
}

/** Everybody back where they were: the moves, the leaders the other teams lost and the one this team had, and a new team put away. */
export async function putBack(api: ApiClient, made: Brought, came: readonly Choice[], team: TeamPeopleModel['team']): Promise<void> {
  const byName = new Map(made.team.members.map((member) => [member.name, member.employeeId]))
  // A worker whose record was made by the press is known by the answer only.
  const idOf = (choice: Choice): string | null => choice.person.employeeId ?? byName.get(choice.name) ?? null
  const moves = came.flatMap((choice) => {
    const employeeId = idOf(choice)
    return employeeId ? [{ employeeId, teamId: choice.now?.id ?? null }] : []
  })
  if (moves.length > 0) await applyMoves(api, moves, newIdempotencyKey())
  for (const choice of came) {
    const employeeId = idOf(choice)
    if (choice.now?.leads && employeeId) await setLead(api, await readTeam(api, choice.now.id), employeeId, newIdempotencyKey())
  }
  const now = await readTeam(api, made.team.id)
  if (team === null) await putAway(api, now, newIdempotencyKey())
  else if (team.leader !== null && now.lead?.employeeId !== team.leader) await setLead(api, now, team.leader, newIdempotencyKey())
}
