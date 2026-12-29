'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { downloadArchive, requestArchivePreview, type ArchiveQuery } from './archiveApi'
import { aboutBytes } from './archiveModel'
import type { MediaDestinationRow, MediaRead } from './model'
import { hasOwnMarket, type PlaceRef } from './places'
import { isStale, needsTime, type ZipAsk, type ZipJob } from './ZipWindow'

const IDLE = 1500, TRIES = 6

/** The ZIP of the page (2026-12-24): its size on the button before anybody opens it, the window, and the file that is being saved. */
export function useZip({ read, amazon, here, saved, say, refuse }: { read: MediaRead; amazon: MediaDestinationRow | null; here: PlaceRef; saved: string; say(text: ReactNode): void; refuse(message: string): void }) {
  const [ask, setAsk] = useState<ZipAsk | null>(null), [about, setAbout] = useState<string | null>(null), [job, setJob] = useState<ZipJob | null>(null)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const [last, setLast] = useState<string | null>(null)
  useEffect(() => { if (here.market) setLast(here.market) }, [here.market])
  const market = amazon ? here.market ?? (last && amazon.markets.includes(last) ? last : amazon.markets[0] ?? null) : null
  const only = !!amazon && !!here.market && hasOwnMarket(read, amazon, here.market), key = amazon ? `${amazon.accountId}|${market}|${only}` : ''
  // After the page stands and after the last edit: the list costs the server a read, the button does not wait for it.
  useEffect(() => {
    if (!amazon || !market) { setAbout(null); return }
    const abort = new AbortController(), timer = window.setTimeout(() => {
      const query = { accountId: amazon.accountId, market }
      void Promise.all([requestArchivePreview(read.rootId, { ...query, kind: only ? 'country' : 'slots' }, abort.signal), requestArchivePreview(read.rootId, { ...query, kind: 'safety' }, abort.signal)])
        .then(parts => { const sizes = parts.filter(p => p.files.length).flatMap(p => p.size ?? []); if (alive.current && !abort.signal.aborted) setAbout(sizes.length ? aboutBytes(sizes) : null) }, () => { if (alive.current && !abort.signal.aborted) setAbout(null) })
    }, IDLE)
    return () => { window.clearTimeout(timer); abort.abort() }
  }, [key, saved]) // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => ({
    ask, setAsk, about, job, market, close: () => setAsk(null),
    open: (wanted: string | null) => { const at = wanted ?? market; if (amazon && at) setAsk({ d: amazon, market: at, only: !!wanted && hasOwnMarket(read, amazon, wanted) }) },
    /** One file after the other. The server may need more time than one answer: the page asks again by itself. */
    download: (files: Array<{ query: ArchiveQuery & { digest: string }; filename: string }>, stale: () => void) => void (async () => {
      try {
        for (const { query, filename } of files) {
          setJob({ name: filename, received: 0, total: null, made: false })
          let blob: Blob | null = null
          for (let i = 0; !blob; i++) {
            try { blob = await downloadArchive(read.rootId, query, p => setJob(j => j && j.made && Math.floor(j.received / 1_000_000) === Math.floor(p.received / 1_000_000) ? j : { name: filename, ...p, made: true })) } catch (e) { if (!needsTime(e) || i >= TRIES) throw e }
          }
          const url = URL.createObjectURL(blob), link = document.createElement('a')
          link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
        }
        say(`${files.length === 1 ? `${files[0].filename} is` : `${files.length} ZIP files are`} saved. Upload ${files.length === 1 ? 'it' : 'them'} in Seller Central, then press “Read again”.`)
      } catch (e) { if (isStale(e)) stale(); refuse((e as Error).message) } finally { setJob(null) }
    })(),
  }), [ask, about, job, market, amazon, read, say, refuse])
}
