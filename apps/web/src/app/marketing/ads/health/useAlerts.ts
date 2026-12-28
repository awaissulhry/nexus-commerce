'use client'

/**
 * The open alerts of the chosen places, and what a person says about them. For the page Alerts & health and for the plan of the day on
 * the Overview: one reading, one count, one mark.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AdsTodayAlert, AdsTodayAlerts } from '@nexus/shared/ads-today'
import type { Where } from '../_frame'
import { whereAsked } from '../_parts/whereAsked'
import { serverWords } from '../_shared/serverWords'
import { useRead } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { titleOf } from './alert'
import type { Mark } from './mark'

export function useAlerts(where: Where, days: '7' | '14' | '30', on = true) {
  const amazon = whereAsked('amazon', where), ebay = whereAsked('ebay', where), read = useRead<AdsTodayAlerts>(on ? `/advertising/today/alerts?days=${days}` : null)
  // What a person says about an alert: it stays in its place until the next reading.
  const [marks, setMarks] = useState<Record<string, AdsTodayAlert['mark']>>({}), [no, setNo] = useState<string | null>(null)
  useEffect(() => setMarks({}), [read.at])
  const mark: Mark = useCallback(async (state, alerts, d = null, note) => {
    try {
      const { status, body } = await post({ method: 'POST', path: '/api/advertising/today/marks', body: { state, days: d, items: alerts.map((a) => ({ key: a.id, trouble: a.trouble, title: titleOf(a).slice(0, 400), note: note ?? null, moneyCents: a.moneyCents, currency: a.currency })) } })
      if (status >= 300) { const why = serverWords((body as { error?: string }).error, { status }); setNo(why); return why }
      setNo(null); setMarks((m) => ({ ...m, ...Object.fromEntries(alerts.map((a) => [a.id, state === 'open' ? null : { state, until: null, by: 'you', at: new Date().toISOString() }])) }))
      return null
    } catch { const why = 'No answer from Nexus. Look at the list again'; setNo(why); return why }
  }, [])
  const here = useCallback((a: Pick<AdsTodayAlert, 'channel' | 'market'>) => { const w = a.channel === 'ebay' ? ebay : amazon; return w.on && (a.market === null || !w.markets || w.markets.includes(a.market)) }, [amazon.on, ebay.on, amazon.markets?.join(), ebay.markets?.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => (read.data?.alerts ?? []).filter(here).map((a) => (a.id in marks ? { ...a, mark: marks[a.id]! } : a)), [read.data, here, marks])
  // The server's own mark decides who stands in the list; a mark given now leaves the row in its place.
  const listed = useMemo(() => all.filter((a) => { const was = read.data!.alerts.find((x) => x.id === a.id)!.mark; return !was || was.state === 'seen' }), [all, read.data]), open = listed.filter((a) => !a.mark || a.mark.state === 'seen')
  return { read, mark, no, setNo, all, listed, open, here, /** What nobody has seen or repaired yet: the number of the page. */ fresh: open.filter((a) => !a.mark) }
}
