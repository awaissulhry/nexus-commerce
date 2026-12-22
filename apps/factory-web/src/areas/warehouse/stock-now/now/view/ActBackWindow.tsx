'use client'

import { Undo2 } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { actSaid } from '../model'
import type { Say } from '../say'
import type { ActBackState } from '../use-act-back'
import { actWho } from './Acts'

/** "Take back…" of something that happened to the stock: what goes back, and a word why. View only. */
export function ActBackWindow({ state, say, onNote, onPress, onClose }: { readonly state: ActBackState; readonly say: Say; readonly onNote: (note: string) => void; readonly onPress: () => void; readonly onClose: () => void }) {
  const { t } = say
  const { act } = state
  const what = actSaid(act)
  const second = act.back.way === 'PRESS' && act.back.second === true
  const names = act.things.map((thing) => [thing.name, thing.colour].filter(Boolean).join(', '))
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={Undo2}
      tone="slate"
      title={t('undo.title')}
      subtitle={[t(what.key, what.params), say.when(act.at), actWho(act, say)].filter(Boolean).join(' · ')}
      closeHeld={state.busy ? t('busy') : null}
      act={{ words: t(second ? 'undo.ask' : 'undo.press'), icon: <Undo2 size={14} aria-hidden />, onAct: onPress, busy: state.busy }}
    >
      <div className="fw-bn-stack">
        {state.problem ? <Banner tone="danger" title={state.problem} /> : null}
        <p>{second ? t('undo.second') : act.kind === 'COUNTED' ? t('undo.whole', { count: act.moves }) : t('undo.act')}</p>
        <ul className="fw-sn-list">
          {act.things.map((thing, index) => (
            <li key={names[index]}>
              {names[index]} <b className="fw-bn-num">{act.kind === 'MOVED' ? say.amount(thing.quantity, thing.uom) : say.signed(thing.quantity, thing.uom)}</b>
            </li>
          ))}
          {act.moreThings > 0 ? <li className="fw-bn-hint">{t('andMore', { count: act.moreThings })}</li> : null}
        </ul>
        <Field label={t('undo.why')} hint={t('undo.whyMay')}>
          <Input value={state.note} maxLength={300} onChange={(event) => onNote(event.target.value)} />
        </Field>
      </div>
    </WindowShell>
  )
}
