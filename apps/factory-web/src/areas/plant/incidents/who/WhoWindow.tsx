'use client'

import { useEffect, useRef, useState } from 'react'
import { UNNAMED_COLLEAGUE } from '@nexus/factory-domain/safety/incidents/rules'
import { WithMessages } from '../../../../record-panels/i18n'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { editPerson, readPeople, type IncidentPerson } from '../api'
import { personName, problemOf, saidWho, whoBody, type WhoSaid } from '../model'
import { INCIDENT_NAMESPACES, useWords } from '../view/parts'
import { WhoView, type WhoFound } from './WhoView'

/**
 * "Say who it was": a person of an accident who has no name yet, or was written by hand. A staff record is what the report to INAIL needs.
 * One press on the name says it; "Undo" puts back what stood there. `onSaid`: the person as they are now (nothing is read again: each reading of
 * the people is recorded).
 */
interface WhoWindowProps { incident: { readonly id: string; readonly companyId: string }; person: IncidentPerson; canPick: boolean; onSaid: (person: IncidentPerson) => void; onClose: () => void }

/** It stands beside a page, not in it, so it brings the words itself. */
export function WhoWindow(props: WhoWindowProps) {
  return (
    <WithMessages namespaces={INCIDENT_NAMESPACES}>
      <Who {...props} />
    </WithMessages>
  )
}

function Who({ incident, person, canPick, onSaid, onClose }: WhoWindowProps) {
  const api = useOfficeApi()
  const t = useWords()
  const { doneWithUndo } = useUndo()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<WhoFound>({ status: 'loading' })
  const [name, setName] = useState(person.outsideName === UNNAMED_COLLEAGUE ? '' : (person.outsideName ?? ''))
  const [colleague, setColleague] = useState(person.colleague)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** The same choice pressed again after a lost answer is one press. */
  const press = useRef<{ readonly said: string; readonly key: string } | null>(null)

  useEffect(() => {
    if (!canPick) return
    const stop = new AbortController()
    const wait = setTimeout(
      () => {
        readPeople(api, incident.companyId, query.trim() || null, stop.signal).then(
          (value) => setFound({ status: 'ready', people: value.people, complete: value.complete }),
          () => (stop.signal.aborted ? undefined : setFound({ status: 'error' })),
        )
      },
      query ? 250 : 0,
    )
    return () => {
      clearTimeout(wait)
      stop.abort()
    }
  }, [api, canPick, incident.companyId, query])

  const say = async (said: WhoSaid) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    const what = JSON.stringify(said)
    if (press.current?.said !== what) press.current = { said: what, key: newIdempotencyKey() }
    try {
      const { version } = await editPerson(api, incident.id, person.id, whoBody(person, said, person.version), press.current.key)
      const now = saidWho(person, said, version)
      onSaid(now)
      onClose()
      doneWithUndo({
        message: t('who.said', { name: personName(now, t) }),
        undo: async (undoKey) => {
          const back = await editPerson(api, incident.id, person.id, whoBody(person, { outsideName: person.outsideName ?? UNNAMED_COLLEAGUE, colleague: person.colleague }, version), undoKey)
          onSaid({ ...person, version: back.version })
        },
      })
    } catch (error) {
      setProblem(problemOf(error).key)
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={t('who.title')} subtitle={`${personName(person, t)} · ${t(`involvement.${person.involvement}`)}`} size="md">
      <WhoView
        model={{ query, found: canPick ? found : null, name, colleague, busy, problem }}
        actions={{
          onQuery: setQuery,
          onPick: (picked) => void say({ employee: { id: picked.id, name: picked.name } }),
          onName: setName,
          onColleague: setColleague,
          onSave: () => void say({ outsideName: name.trim(), colleague }),
        }}
      />
    </Modal>
  )
}
