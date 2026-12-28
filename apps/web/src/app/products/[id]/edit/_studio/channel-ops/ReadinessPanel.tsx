'use client'

/**
 * Needs attention, part 1 — what to fix, and how every place stands. One index response feeds this page and the scope
 * bar's dots; no readiness is computed in the browser, the causes are only grouped (`problems.ts`).
 */
import { useMemo, useState } from 'react'

import { Banner, Card, Disclosure } from '@/design-system/components'
import { Button, Pill, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { readinessMeta } from '@/design-system/grid/renderers/readiness'
import { NOT_LISTED_LABEL } from '@nexus/shared/listing-readiness'
import Link from '@/lib/workspaces/Link'

import { useReadinessRefresh, useScopeReadiness, useStudioProduct, useStudioScope } from '../contracts'
import { channelLabel, languageLabel } from '../scopes'
import { MASTER_SCOPE, type ReadinessMatrixEntry } from '../types'
import { groupProblems, isNotListed, placeWords, problemsSummary, productsWords, type Problem } from './problems'
import styles from './readiness.module.css'

/** One place in one language: its state in words. The number is said only while something is still to fill. */
function ReadinessValue({ entry }: { entry: ReadinessMatrixEntry }) {
  const language = languageLabel(entry.language)
  const data = { 'data-readiness-language': entry.language }
  // Being checked again since a save: the stored verdict predates it, so it is not shown as current.
  if (entry.pendingSince) return <Pill tone="neutral" title="A save changed this product. Nexus is checking this place again." {...data} data-readiness-state="checking">{language}: Checking…</Pill>
  const meta = readinessMeta(entry.state, 'scope')
  // Nothing is listed there: a fact, not a fault, and no percentage of a listing that is not there (2026-12-24).
  if (isNotListed(entry)) return <Pill tone={meta.tone} title={entry.note} {...data} data-readiness-state={entry.state}>{NOT_LISTED_LABEL}</Pill>
  return <Pill tone={meta.tone} title={entry.note} {...data} data-readiness-state={entry.state} data-readiness-pct={entry.pct ?? 'null'}>
    {language}: {meta.label}{entry.pct !== null && entry.pct < 100 ? ` · ${entry.pct}% filled` : ''}
  </Pill>
}

const FIELDS_SHOWN = 8

function ProblemRow({ problem }: { problem: Problem }) {
  const { fields, places, fix } = problem
  return (
    <li className={styles.problem} data-problem={problem.id}>
      <div className={styles.problemHead}>
        <Pill tone={problem.blocks ? 'danger' : fix === 'none' ? 'neutral' : 'warning'}>{problem.blocks ? 'Stops a publish' : fix === 'none' ? 'Good to know' : 'To look at'}</Pill>
        <h4 className={styles.problemTitle}>{problem.title}</h4>
        <span className={styles.muted}>{productsWords(problem.products)}</span>
      </div>
      <p className={styles.text}>{problem.text}</p>
      {fields.length > 0 && <p className={styles.muted}>{fields.slice(0, FIELDS_SHOWN).join(' · ')}{fields.length > FIELDS_SHOWN ? ` · and ${fields.length - FIELDS_SHOWN} more` : ''}</p>}
      {fix === 'none'
        ? <p className={styles.muted}>{places.map(p => p.label).join(' · ')}</p>
        : <div className={styles.places} role="group" aria-label={`Open ${problem.title}`}>
          {places.map(place => (
            <Button key={place.key} asChild size="sm" variant="secondary">
              <Link href={place.href} title={fix === 'variants' ? `Open Variants of ${place.label}` : `Open the first row in the sheet of ${place.label}, ${languageLabel(place.language)}`}>
                {place.label}{places.length > 1 && place.products !== problem.products ? ` · ${place.products}` : ''}
              </Link>
            </Button>
          ))}
        </div>}
    </li>
  )
}

type PlaceRow = { key: string; label: string; entries: ReadinessMatrixEntry[] }

export function ReadinessPanel() {
  const readiness = useScopeReadiness()
  const refresh = useReadinessRefresh()
  const product = useStudioProduct()
  const { scope, coordinate, accountId } = useStudioScope()
  const [all, setAll] = useState(false)

  const matrix = readiness.status === 'ready' ? readiness.matrix : null
  const own = scope !== MASTER_SCOPE && !all
  const entries = useMemo(() => (matrix ?? []).filter(entry => !own || entry.channel === scope), [matrix, own, scope])
  const market = coordinate?.marketplace ?? null
  const problems = useMemo(() => groupProblems(entries, product.id, entry => market !== null && entry.channel === scope && entry.market === market && (!accountId || entry.accountId === accountId)),
    [entries, product.id, scope, market, accountId])
  const places = useMemo(() => {
    const rows = new Map<string, PlaceRow>()
    for (const entry of entries) {
      const row = rows.get(entry.coordinateKey) ?? { key: entry.coordinateKey, label: placeWords(entry), entries: [] }
      row.entries.push(entry); rows.set(entry.coordinateKey, row)
    }
    return [...rows.values()]
  }, [entries])
  const checking = entries.some(entry => entry.pendingSince)
  // What stops or needs somebody is on the page; what Amazon keeps to itself is one press away.
  const todo = problems.filter(p => p.fix !== 'none'), facts = problems.filter(p => p.fix === 'none')

  if (readiness.status === 'loading') return <Card header="What to fix" headingLevel={3}><div className={styles.stack} role="status" aria-label="Reading what needs attention"><Skeleton height={16} width="40%" /><Skeleton height={16} width="85%" /><Skeleton height={16} width="70%" /></div></Card>
  if (readiness.status !== 'ready') return (
    <Banner tone={readiness.status === 'error' ? 'danger' : 'neutral'} title="Nexus could not check this product" action={<Button size="sm" onClick={() => refresh()}>Try again</Button>}>
      {readiness.status === 'error' ? readiness.message : readiness.reason}
    </Banner>
  )
  return <>
    <Card header="What to fix" headingLevel={3} description={entries.length === 0 ? 'Nexus has not checked this product yet.' : problemsSummary(todo)}
      headerAction={<span className={styles.headActions}>
        {checking && <span className={styles.muted} role="status">Checking again…</span>}
        {scope !== MASTER_SCOPE && <SegmentedControl size="sm" ariaLabel="Which places" value={all ? 'all' : 'own'} onChange={value => setAll(value === 'all')}
          options={[{ value: 'own', label: channelLabel(scope) }, { value: 'all', label: 'All places' }]} />}
      </span>}>
      <div className={styles.stack}>
        {readiness.refreshError && <Banner tone="warning" title="This may be old" action={<Button size="sm" onClick={() => refresh()}>Try again</Button>}>Nexus could not check again: {readiness.refreshError}</Banner>}
        {todo.length > 0
          ? <ul className={styles.problems}>{todo.map(problem => <ProblemRow key={problem.id} problem={problem} />)}</ul>
          : entries.length > 0 && <p className={styles.text}>There is nothing to repair here.</p>}
        {facts.length > 0 && <Disclosure summary={`Good to know (${facts.length})`}><ul className={styles.problems}>{facts.map(problem => <ProblemRow key={problem.id} problem={problem} />)}</ul></Disclosure>}
      </div>
    </Card>
    {places.length > 0 && <Card header="All places" headingLevel={3} description="Each place in each of its languages.">
      <ul className={styles.placeList} aria-label="How every place stands">
        {places.map(row => (
          <li key={row.key} className={styles.placeRow}>
            <span className={styles.placeName}>{row.label}</span>
            <span className={styles.states}>{row.entries.map(entry => <ReadinessValue key={entry.language} entry={entry} />)}</span>
          </li>
        ))}
      </ul>
    </Card>}
  </>
}
