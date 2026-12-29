'use client'

/**
 * Returns › Rules: the older Policies and Automation on one page. One table, the channels side by side: what we decide is a control, what
 * the channel or the law decides has a lock and says who. Everything is saved at once, with Undo. "Try it" says what would happen.
 */
import { Fragment, useState, type ReactNode } from 'react'
import { Lock, Plus, RotateCw } from 'lucide-react'
import { GRADES, PLACES, REASON_IDS, REASONS, RULE_COLUMNS, type ReasonId, type ReturnExceptionView, type ReturnRules, type RuleCell, type RuleColumn, type RuleLine } from '@nexus/shared/returns'
import { Banner, EmptyState, Listbox, useNarrow } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns'
import { Button, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { AreaPage } from '../../_area/AreaShell'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { countryWords } from '../../../insights/_lib/words'
import { clock } from '../../../channels/_lib/words'
import { DESK, put } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { plural } from '../_lib/words'
import { Box } from '../_parts/Box'
import { useReturns } from '../_shell/ReturnsShell'
import { AskWindow, type Ask } from '../../../settings/_parts/windows'
import { placesFor } from '../_scan/stationModel'
import { AddressWindow, ExceptionWindow, TextWindow, WordWindow } from './RuleWindows'
import { TryIt } from './TryIt'
import s from './rules.module.css'

const COLUMN_IDS = Object.keys(RULE_COLUMNS) as RuleColumn[]
const MAIN = ['IT', 'DE', 'UK', 'FR', 'ES']
/** Short words for the narrow cells; the window of a swap says them in full. */
const LEAVES: Record<string, string> = { NOW: 'today', POSTED: 'when posted', HERE: 'when here' }
const NO_RIGHT = 'You do not have the right to change rules. Ask the owner.'
type Asked = { kind: 'exception'; one: ReturnExceptionView | null } | { kind: 'address'; country: string } | { kind: 'text'; id: ReturnRules['texts'][number]['kind'] } | { kind: 'word' }

export function Rules() {
  const { authed, live, tick, refresh } = useReturns()
  const narrow = useNarrow()
  const told = useTold()
  const read = useAnswer<ReturnRules>(authed ? `${DESK}/rules` : null, tick)
  const [asked, setAsked] = useState<Asked | null>(null), [sure, setSure] = useState<Ask | null>(null)
  /** What was pressed and is not read again yet: it stands on the screen at once, and goes back when the server says no. */
  const [now, setNow] = useState<Record<string, unknown>>({})
  const rules = read.data

  /** Saves one thing: at once on the screen, then the server; its answer holds the way back. */
  const save = async (key: string, value: unknown, path: string, body: Record<string, unknown>, words: string) => {
    setNow((was) => ({ ...was, [key]: value }))
    const answer = await put<{ undo: Record<string, unknown> }>(`${DESK}/rules/${path}`, body)
    const forget = () => setNow((was) => { const { [key]: _gone, ...rest } = was; return rest })
    if (!answer.data) { forget(); told.fail(`Not saved. ${answer.error}`); refresh(); return false }
    read.again()
    window.setTimeout(forget, 1_500)
    const back = answer.data.undo
    told.done(words, back ? async () => { const undone = await put(`${DESK}/rules/${path}`, back); refresh(); return undone.error } : undefined)
    return true
  }

  if (!rules) return (
    <AreaPage title="Rules">{read.error ? <div className={s.fail}><EmptyState title={read.noRight ? 'You cannot see the rules' : 'The rules could not be read'} description={read.noRight ? 'Ask an owner for the right to see returns.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}><RotateCw size={14} aria-hidden />Try again</Button>} /></div>
      : <div className={s.page} aria-busy="true"><div className={s.col}><Skeleton height={520} radius={14} /><Skeleton height={260} radius={14} /></div><div className={s.col}><Skeleton height={400} radius={14} /><Skeleton height={240} radius={14} /></div></div>}</AreaPage>
  )
  const held = rules.canEdit ? null : NO_RIGHT
  const size = 'sm' as const
  const valueOf = <T,>(key: string, saved: T): T => (key in now ? now[key] as T : saved)

  const cell = (column: RuleColumn, line: ReturnRules['lines'][number], one: RuleCell): ReactNode => {
    if ('lock' in one) return <span className={s.theirs}><Lock size={12} aria-hidden /><span className={s.cut} title={one.lock}>{one.lock.replace(/^Amazon has no swap$/, 'no swap')}</span></span>
    const key = `${column}-${line.id}`, name = `${line.name}, ${RULE_COLUMNS[column]}`
    const value = valueOf(key, one.value)
    const set = (next: string | number | boolean, words: string) => void save(key, next, 'cell', { column, line: line.id as RuleLine, value: next }, `${name}: ${words}.`)
    if (!one.choices) {
      const on = value === true
      // A switch that is on can always be put off; what holds it only stops "on".
      const why = held ?? (on ? null : one.held ?? null)
      // It costs money each time without a press: a window says so first.
      const turn = (next: boolean) => (next && one.asks ? setSure({ title: `${line.name} for ${RULE_COLUMNS[column]}?`, verb: 'Yes, switch it on', words: one.asks, calm: true, run: async () => { set(true, 'on'); return null } }) : set(next, next ? 'on' : 'off'))
      return <span className={s.switch} title={why ?? one.note ?? undefined}><Toggle size="sm" checked={on} disabled={!!why} onChange={turn} aria-label={why ? `${name}. ${why}` : name} /><span className={s.cut}>{on ? 'Yes' : 'No'}</span>{why && !on && one.held ? <span className={s.why}>{one.held}</span> : !on && one.note ? <span className={s.why}>{one.note}</span> : null}</span>
    }
    const choice = one.choices.find((c) => c.value === value)
    return <Listbox size={size} width="100%" value={String(value)} disabled={!!(held ?? one.held)} onChange={(v) => { const next = one.choices!.find((c) => String(c.value) === String(v)); if (next && next.value !== value) set(next.value, next.label) }} options={(choice ? one.choices : [{ value, label: String(value) }, ...one.choices] as typeof one.choices).map((c) => ({ value: String(c.value), label: line.id === 'swapLeaves' ? LEAVES[String(c.value)] ?? c.label : c.label }))} ariaLabel={one.held ? `${name}. ${one.held}` : name} searchable={false} />
  }
  const flip = async (one: ReturnExceptionView, on: boolean) => { await save(`exc-${one.id}`, on, `exceptions/${encodeURIComponent(one.id)}`, { on }, `${one.name}: ${on ? 'on' : 'off'}.`) }
  const used = new Map(rules.addresses.map((one) => [one.country, one]))
  const addressRows = [...rules.addresses.filter((one) => one.country !== '*'), ...MAIN.filter((c) => !used.has(c)).map((c) => ({ country: c, countryName: countryWords(c), says: '', used: false, own: null })), ...rules.addresses.filter((one) => one.country === '*')]
  const reasonOptions = [{ value: 'none', label: 'Not sorted yet' }, ...REASON_IDS.filter((id) => id !== 'none').map((id) => ({ value: id, label: REASONS[id] }))]

  return (
    <AreaPage title="Rules" actions={<LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error} reading={read.reading} onRefresh={refresh} />}>
      <div className={s.page} data-returns-grow="">
        <div className={s.col}>
          {read.error && <Banner tone="warning" title={`Could not refresh. Last read ${read.at ? clock(new Date(read.at)) : 'at the start'}`} action={<Button size="sm" onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
          {held && <Banner tone="info" title="You can look, not change">{NO_RIGHT}</Banner>}
          <Box title="For each channel" sub={<span className={s.theirs}><Lock size={12} aria-hidden /> the channel or the law decides · the rest is yours, saved at once with Undo</span>} flush>
            {(rules.off ?? []).map((one) => <Banner key={one.id} tone="info" title={`Your rules for ${one.name} are switched off`} action={<Button size="sm" heldReason={held} onClick={() => void save(`off-${one.id}`, true, `exceptions/${encodeURIComponent(one.id)}`, { on: true }, `Your rules for ${one.name} count again.`)}>Switch them on</Button>}>They say: {one.says}. Now the rules Nexus starts with count.</Banner>)}
            <div className={s.matrix} role="table" aria-label="Rules for each channel">
              <div role="row" className={s.tr}><span className={s.hd} role="columnheader"><span className="nds-vh">Rule</span></span>{COLUMN_IDS.map((id) => <span className={s.hd} role="columnheader" key={id}>{RULE_COLUMNS[id]}</span>)}</div>
              {rules.lines.map((line) => <div role="row" className={s.tr} key={line.id}><span className={s.rule} role="rowheader">{line.name}<small>{line.says}</small></span>{COLUMN_IDS.map((id) => <span key={id} role="cell" data-ch={RULE_COLUMNS[id]}>{cell(id, line, line.cells[id])}</span>)}</div>)}
            </div>
            {rules.switches.some((one) => !one.on) && <p className={s.off}>{rules.switches.filter((one) => !one.on).map((one) => `${one.name}: ${one.words.charAt(0).toLowerCase()}${one.words.slice(1)}`).join(' ')}</p>}
          </Box>
          <div className={s.two}>
            <Box title="Exceptions" sub="they win over the table" action={<Button size="xs" touch={narrow} heldReason={held} onClick={() => setAsked({ kind: 'exception', one: null })}><Plus size={12} aria-hidden /> Add</Button>} flush>
              {rules.exceptions.length === 0 && <p className={s.none}>No exception. The table counts for every buyer.</p>}
              {rules.exceptions.map((one) => { const on = valueOf(`exc-${one.id}`, one.on); return <div className={`${s.line} ${s.exc}`} key={one.id}><Toggle size="sm" checked={on} disabled={!!held} onChange={(next) => void flip(one, next)} aria-label={one.name} /><span><span className={s.nm}>{one.name}</span><span className={s.sub}>{one.says}</span>{one.warn && <span className={s.warn}>{one.warn}</span>}</span>{one.id.startsWith('old:') ? <Tag tone="neutral">from Policies</Tag> : <Button size="xs" touch={narrow} heldReason={held} onClick={() => setAsked({ kind: 'exception', one })}>Edit</Button>}</div> })}
            </Box>
            <Box title="Grades" sub="what the scan station does with each" flush>
              {GRADES.map((grade) => {
                const saved = rules.grades.find((g) => g.grade === grade.id)!
                const own = valueOf(`grade-${grade.id}`, saved)
                const change = (next: Partial<typeof saved>, words: string) => void save(`grade-${grade.id}`, { ...own, ...next }, 'grades', { grade: grade.id, ...next, version: rules.version }, `${grade.name}: ${words}.`)
                return (
                  <div className={`${s.line} ${s.gr}`} key={grade.id}>
                    <span className={s.key}>{grade.key}</span><span><span className={s.nm}>{grade.name}</span><span className={s.sub}>{grade.says}</span></span>
                    <Listbox size={size} width="100%" disabled={!!held} value={own.place} onChange={(v) => { const p = PLACES.find((x) => x.id === v); if (p && p.id !== own.place) change({ place: p.id }, p.name.toLowerCase()) }} options={placesFor(grade.id).map((id) => ({ value: id, label: PLACES.find((p) => p.id === id)!.name }))} ariaLabel={`${grade.name} goes to`} searchable={false} />
                    <Listbox size={size} width="100%" disabled={!!held} value={String(own.offPercent)} onChange={(v) => { if (Number(v) !== own.offPercent) change({ offPercent: Number(v) }, Number(v) ? `${v} % off` : 'all back') }} options={[...new Set([0, 10, 20, 30, 50, 100, own.offPercent])].sort((a, b) => a - b).map((x) => ({ value: String(x), label: x === 0 ? 'all back' : x === 100 ? 'nothing back' : `${x} % off` }))} ariaLabel={`${grade.name}, off the money`} searchable={false} />
                  </div>
                )
              })}
            </Box>
          </div>
          <Box title="Reasons" sub="the words of each channel become one list of ours" action={<Button size="xs" touch={narrow} heldReason={held} onClick={() => setAsked({ kind: 'word' })}><Plus size={12} aria-hidden /> Add</Button>} flush>
            {rules.words.length > 0 && (
              <div className={s.words}>
                <p className={s.wordsHead}>{rules.words.some((w) => !w.reason) ? 'These words of a channel are new. Say what they mean.' : 'Words that you sorted'}</p>
                {rules.words.map((one) => <div className={`${s.line} ${s.rea}`} key={`${one.channel}-${one.word}`}><span><span className={s.nm}>{one.word}</span><span className={s.sub}>{one.channel.charAt(0) + one.channel.slice(1).toLowerCase()} · {plural(one.pieces, 'piece')}</span></span><Listbox size={size} width="100%" disabled={!!held} value={valueOf(`word-${one.channel}-${one.word}`, one.reason) ?? 'none'} onChange={(v) => { const reason = v === 'none' ? null : v as ReasonId; if (reason !== one.reason) void save(`word-${one.channel}-${one.word}`, reason, 'words', { channel: one.channel, word: one.word, reason, version: rules.version }, `“${one.word}” means: ${reason ? REASONS[reason].toLowerCase() : 'not sorted yet'}.`) }} options={reasonOptions} ariaLabel={`What “${one.word}” means`} searchable={false} /></div>)}
              </div>
            )}
            <div className={s.reasons} role="table" aria-label="Reasons">
              <div role="row" className={s.tr}>{['Our word', 'Amazon', 'eBay', 'Shopify', 'In 90 days'].map((h) => <span className={s.hd} role="columnheader" key={h}>{h}</span>)}</div>
              {rules.reasons.map((one) => <div role="row" className={s.tr} key={one.id}><b role="rowheader">{one.name}</b><span role="cell" data-ch="Amazon">{one.amazon}</span><span role="cell" data-ch="eBay">{one.ebay}</span><span role="cell" data-ch="Shopify">{one.shopify}</span><span role="cell" data-ch="In 90 days">{one.pieces}</span></div>)}
            </div>
          </Box>
        </div>
        <div className={s.col}>
          <TryIt last={rules.last} version={rules.version} lines={rules.lines} />
          <Box title="Return addresses" sub="where the label leads" flush>
            {addressRows.map((one) => <Fragment key={one.country}><div className={`${s.line} ${s.adr}`}><span className={s.nm}>{one.countryName}</span><span className={s.sub}>{one.says || 'None of its own: as all others'}</span>{one.used && one.own ? <span className={s.adrBtns}><Tag tone="success">Used</Tag><Button size="xs" touch={narrow} heldReason={held} onClick={() => setAsked({ kind: 'address', country: one.country })}>Edit</Button></span> : one.used ? <span className={s.adrBtns}><Tag tone="success">Used</Tag><Button size="xs" touch={narrow} heldReason={held} onClick={() => setAsked({ kind: 'address', country: one.country })}>Change</Button></span> : <Button size="xs" touch={narrow} heldReason={held} onClick={() => setAsked({ kind: 'address', country: one.country })}>Add one</Button>}</div></Fragment>)}
          </Box>
          <Box title="Texts for the buyer" sub="sent through Messages" flush>
            {rules.texts.map((one) => <div className={`${s.line} ${s.txt}`} key={one.kind}><span className={s.grow}><span className={s.nm}>{one.name}</span><span className={s.sub}>{one.says}</span></span><span className={s.langs}>{one.languages.map((lang) => <span className={s.lang} key={lang.id} data-old={lang.ready ? undefined : ''} title={lang.ready ? (lang.own ? 'Your own text' : 'The text of Nexus') : 'Look at it: another language of this text was changed later'}>{lang.id.toUpperCase()}</span>)}</span><Button size="xs" touch={narrow} onClick={() => setAsked({ kind: 'text', id: one.kind })}>{held ? 'Read' : 'Edit'}</Button></div>)}
          </Box>
        </div>
      </div>
      {asked?.kind === 'exception' && <ExceptionWindow one={asked.one} types={rules.productTypes} onClose={() => setAsked(null)} onSaved={(words, undo) => { setAsked(null); refresh(); told.done(words, undo) }} />}
      {asked?.kind === 'address' && <AddressWindow country={asked.country} own={used.get(asked.country)?.own ?? null} version={rules.version} onClose={() => setAsked(null)} onSaved={(words, undo) => { setAsked(null); refresh(); told.done(words, undo) }} />}
      <AskWindow ask={sure} onClose={() => setSure(null)} />
      {asked?.kind === 'text' && <TextWindow kind={asked.id} held={held} onClose={() => { setAsked(null); refresh() }} onSaved={(words, undo) => { refresh(); told.done(words, undo) }} />}
      {asked?.kind === 'word' && <WordWindow version={rules.version} onClose={() => setAsked(null)} onSaved={(words, undo) => { setAsked(null); refresh(); told.done(words, undo) }} />}
    </AreaPage>
  )
}
