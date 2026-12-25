'use client'

import { useEffect, useState } from 'react'
import { ImageIcon } from 'lucide-react'
import { Button, RadioCard } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useOfficeApi } from '../../../../../../lib/session/context'
import { useT } from '../../../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../../../lib/people-picture/view/PeoplePicture'
import { DESIGNER_ORDERS_MAX, giveToDesigner, listDesigners, type DesignerPerson, type SheetRowRead } from '../api'
import { NS } from '../map'
import { refusalWordsOf } from '../use-office-sheet'
import { designerReceiptOf } from '../give-designer' // owr-s2-38 step 2: the ONE receipt line (the at-once give says the same)
import '../office-sheet.css'

/**
 * owb-of4 extra step — "Give to the designer" over the selected orders: pick ONE office person (today's people a task may be given
 * to, `GET /tasks/assignees`), then `POST /sales/orders/designer` puts that person on each order (the server's people writer). What
 * was skipped (not confirmed yet, with the designer already) is said with its count; at most 100 orders at once.
 * owr-s2-14: the factory Modal (lib/i18n/ds-parts) with the design's head tile — the design has no window here (its bulk button
 * `prototype/js/sheet.js:152` "Give the graphics to the designer" draws `image`); the ONE head rule `ui.js:282` M_ICON /design/ =
 * image, pink (lucide ImageIcon).
 * owr-s2-24 (look W-14c): the list holds the DESIGNERS only (`listDesigners`: the office people with the role "designer"), not every
 * office person; nobody with the role yet → one line that says so (the act stays held: nothing is picked).
 * owr-s2-38 step 2 (look round 6 W-14c): this window opens only when the company has SEVERAL designers (kept beside the design, why:
 * a pick is needed — the design gives at once, sheet.js:152); ONE designer is given at once by the sheet (`give-designer.ts`). 520 wide
 * (the brief's window; the design's ask windows `.paymodal`).
 */
export function GiveDesignerWindow({ rows, skipped, onClose, onDone }: { rows: readonly Pick<SheetRowRead, 'id' | 'kind'>[]; skipped: number; onClose: () => void; onDone: (words: string | null) => void }) {
  const api = useOfficeApi()
  const t = useT(NS)
  const [people, setPeople] = useState<readonly DesignerPerson[] | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const tooMany = rows.length > DESIGNER_ORDERS_MAX

  useEffect(() => {
    const control = new AbortController()
    listDesigners(api, control.signal)
      .then((found) => !control.signal.aborted && setPeople(found))
      .catch((error: unknown) => {
        if (!control.signal.aborted) {
          setPeople([])
          setProblem(refusalWordsOf(error, t))
        }
      })
    return () => control.abort()
  }, [api, t])

  const give = async () => {
    if (!picked || tooMany || rows.length === 0) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await giveToDesigner(api, { rows, userId: picked })
      const name = people?.find((person) => person.id === picked)?.name ?? ''
      onDone(designerReceiptOf(t, answer.added, name, skipped))
    } catch (error) {
      setProblem(refusalWordsOf(error, t))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      width={520} // owr-s2-38 step 2: the brief's 520 (W-14c "keep the 520 window only when there are several")
      icon={ImageIcon}
      tone="pink"
      title={t('office.designer.title', { count: rows.length })}
      subtitle={skipped > 0 ? t('office.designer.skippedBefore', { count: skipped }) : t('office.designer.subtitle')}
      footer={
        <>
          <Button onClick={onClose}>{t('office.cancel')}</Button>
          <Button variant="primary" disabled={!picked || busy || tooMany || rows.length === 0} onClick={() => void give()}>
            {t('office.designer.go', { count: rows.length })}
          </Button>
        </>
      }
    >
      {problem && <Banner tone="danger" title={problem} />}
      {tooMany && <Banner tone="warning" title={t('office.designer.tooMany', { max: DESIGNER_ORDERS_MAX })} />}
      {rows.length === 0 && <Banner tone="warning" title={t('office.designer.none')} />}
      {people === null ? (
        <p className="fw-osp-muted">{t('office.reading')}</p>
      ) : people.length === 0 ? (
        <p className="fw-osp-muted">{t('office.designer.noDesigners')}</p>
      ) : (
        <DesignerPicks people={people} picked={picked} label={t('office.designer.who')} me={t('office.designer.me')} onPick={setPicked} />
      )}
    </Modal>
  )
}

/**
 * ds-controls 2026-12-19 (PR-C): the designers as DS RadioCards — it was a list of hand-made `role="radio"` buttons with no arrow keys
 * and a Tab stop each. Now ONE radio group by `name`: the browser's own radios (one Tab stop, the arrows move and pick), the DS's radio,
 * frame and picked look. Exported for the test (the window reads its people first).
 */
export function DesignerPicks({ people, picked, label, me, onPick }: { people: readonly DesignerPerson[]; picked: string | null; label: string; me: string; onPick: (id: string) => void }) {
  return (
    <div className="fw-osp-pick" role="radiogroup" aria-label={label}>
      {people.map((person) => (
        <RadioCard
          key={person.id}
          className="fw-osp-pick-card"
          name="fw-osp-designer"
          value={person.id}
          checked={picked === person.id}
          selected={picked === person.id}
          onChange={() => onPick(person.id)}
          title={
            <span className="fw-osp-pick-who">
              <PeoplePicture source={{ name: person.name }} size="sm" nameBeside />
              <span className="fw-osp-strong">{person.name}</span>
            </span>
          }
          aside={person.me ? <span className="fw-osp-muted">{me}</span> : undefined}
        />
      ))}
    </div>
  )
}
