'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import {
  createLine,
  createStation,
  createWorkCentre,
  editLine,
  editSite,
  editStation,
  editWorkCentre,
  getCompany,
  getFloorSettings,
  getSite,
  listDevices,
  listPrinters,
  putFloorSettings,
  type Address,
  type Device,
  type FloorSettings,
  type Printer,
  type SiteStructure,
} from '../shared/api'
import { putEmergency } from '../shared/emergency/emergency'
import { addressToStart, siteMovedTo, siteWithAddress } from '../companies/model'
import { useT } from '../../../lib/i18n/provider'
import { useUndo } from '../../../lib/undo/use-undo'
import { failed, loaded, loading, problemKey, problemNotice, type Loaded, type Notice } from '../shared/model'
import { floorBody, siteTabOf, type FloorDraft, type PartDraft, type SiteDialog } from './model'
import { SiteRecordView } from './view/SiteRecordView'
import { WithMessages } from '../../../record-panels/i18n'
// ---- B-TH-269: the docked thread on the site (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../_shared/record-thread/OfficeRecordThread'

/**
 * `/w/<company>/admin/companies/<company id>/sites/<id>` (SCR-009): reads the site's structure (`GET /org/sites/:id`),
 * its floor times (`GET /auth/floor/sites/:id/settings`, devices.view), its devices and printers; adds and changes
 * lines, work centres and stations (each with the version read), saves the floor times, archives what nothing uses. B-TH-269: the
 * site's thread docks beside every tab (notes only — an admin record has no party, W03; with threads.read); `?tab=structure|centres|
 * calendars|devices`, the old `activity` lands on Structure with the thread opened.
 */
export function SiteRecord(props: { siteId: string }) {
  return (
    <WithMessages namespaces={['admin']}>
      <Container {...props} />
    </WithMessages>
  )
}

function Container({ siteId }: { siteId: string }) {
  const api = useOfficeApi()
  const router = useRouter()
  const params = useSearchParams()
  const session = useOfficeSession()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const tab = siteTabOf(params?.get('tab'))
  const [structure, setStructure] = useState<SiteStructure | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [floor, setFloor] = useState<{ settings: FloorSettings | null; problem?: string | null }>({ settings: null })
  const [devices, setDevices] = useState<Loaded<Device>>(loading())
  const [printers, setPrinters] = useState<Loaded<Printer>>(loading())
  const [showArchived, setShowArchived] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  // The site was just made with "the registered office is here too", and that one did not arrive: said once, here.
  const [notice, setNotice] = useState<Notice | null>(() => (params?.get('companyWaits') ? { key: 'site.companyWaits', tone: 'warning' } : null))
  // A door that names the address ("this plant has none") opens its window.
  const [dialog, setDialog] = useState<SiteDialog | null>(() => (params?.get('show') === 'address' ? { kind: 'address' } : null))
  const [addressStart, setAddressStart] = useState<Address | null>(null)
  const t = useT('admin')
  const { doneWithUndo } = useUndo()
  const can = { manage: held.has('sites.manage'), viewDevices: held.has('devices.view'), manageDevices: held.has('devices.manage'), viewPrinters: held.has('print.view'), places: held.has('inventory.locations.manage') }

  const load = useCallback(async () => {
    try {
      setStructure(await getSite(api, siteId))
      setProblem(null)
    } catch (error) {
      setProblem(problemKey(error))
    }
  }, [api, siteId])
  const loadFloor = useCallback(async () => {
    if (!held.has('devices.view')) return
    try {
      setFloor({ settings: await getFloorSettings(api, siteId) })
    } catch (error) {
      setFloor({ settings: null, problem: problemKey(error) })
    }
    try {
      setDevices(loaded(await listDevices(api, siteId)))
    } catch (error) {
      setDevices(failed(problemKey(error)))
    }
    if (held.has('print.view')) {
      try {
        setPrinters(loaded(await listPrinters(api, siteId)))
      } catch (error) {
        setPrinters(failed(problemKey(error)))
      }
    }
  }, [api, held, siteId])
  useEffect(() => {
    void load()
    void loadFloor()
  }, [load, loadFloor])

  // The only place of a company is where the company is: its address is offered. Nobody waits for this answer.
  const bareOf = structure && !structure.site.address && can.manage && held.has('companies.view') ? structure.site.companyId : null
  useEffect(() => {
    if (!bareOf) return setAddressStart(null)
    let here = true
    getCompany(api, bareOf)
      .then(({ company, sites }) => here && setAddressStart(addressToStart({ ...company, sites: sites.filter((site) => site.id !== siteId) })))
      .catch(() => undefined)
    return () => {
      here = false
    }
  }, [api, bareOf, siteId])

  /** One change: on success the structure is read again and the dialog closes; a 409 reads it again too. */
  const change = async (work: () => Promise<unknown>, done: string | null): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    try {
      await work()
      setDialog(null)
      setNotice(done === null ? null : { key: done, tone: 'success' })
      await load()
      return true
    } catch (error) {
      setDialogProblem(problemNotice(error).key)
      if (isApiError(error) && error.kind === 'conflict') void load()
      return false
    } finally {
      setBusy(false)
    }
  }
  const versionOf = (target: 'line' | 'station' | 'centre', id: string) => {
    const rows: ReadonlyArray<{ id: string; version: number }> = !structure ? [] : target === 'line' ? structure.lines : target === 'centre' ? structure.workCentres : structure.stations
    return rows.find((row) => row.id === id)?.version ?? 1
  }

  // B-TH-269: the site's thread docked beside every tab (notes only: no party on an admin record, W03), with threads.read (the API asks
  // nothing more of a Site thread); Activity's tools are in its "⋯" (R-ACT).
  const site = structure?.site ?? null
  const record = site ? { type: 'Site', id: site.id, companyId: site.companyId, siteId: site.id } : null
  const mayThread = held.has('threads.read')
  const thread = site && record && mayThread ? <OfficeRecordThread docked record={record} title={`${site.code} · ${site.name}`} recordLabel={site.code} party={null} /> : null

  return (
    <SiteRecordView
      model={{ prefix, tab, structure, problem, can, floor, devices, printers, showArchived, dialog, addressStart, busy, dialogProblem, notice, personId: session.user.id /* B-TH-269 */ }}
      thread={thread}
      actions={{
        onDialog: (next) => {
          setDialog(next)
          setDialogProblem(null)
        },
        onShowArchived: setShowArchived,
        onOpen: (path) => router.push(path),
        onCreate: (kind: 'line' | 'station' | 'centre', draft: PartDraft) =>
          change(
            () =>
              kind === 'line'
                ? createLine(api, siteId, { code: draft.code, name: draft.name.trim() })
                : kind === 'centre'
                  ? createWorkCentre(api, siteId, { code: draft.code, name: draft.name.trim(), kind: draft.kind })
                  : createStation(api, siteId, { code: draft.code, name: draft.name.trim(), workCentreId: draft.workCentreId, lineId: draft.lineId || null }),
            `site.done.${kind}`,
          ),
        onRename: (target, id, name) =>
          change(
            () =>
              target === 'line'
                ? editLine(api, id, { version: versionOf(target, id), name })
                : target === 'centre'
                  ? editWorkCentre(api, id, { version: versionOf(target, id), name })
                  : editStation(api, id, { version: versionOf(target, id), name }),
            'site.done.renamed',
          ),
        onMove: (stationId, lineId) => change(() => editStation(api, stationId, { version: versionOf('station', stationId), lineId }), 'site.done.moved'),
        onArchive: (target, id) =>
          change(
            () =>
              target === 'site'
                ? editSite(api, id, { version: structure?.site.version ?? 1, status: 'ARCHIVED' })
                : target === 'line'
                  ? editLine(api, id, { version: versionOf(target, id), status: 'ARCHIVED' })
                  : target === 'centre'
                    ? editWorkCentre(api, id, { version: versionOf(target, id), status: 'ARCHIVED' })
                    : editStation(api, id, { version: versionOf(target, id), status: 'ARCHIVED' }),
            'site.done.archived',
          ),
        onAddress: async (address) => {
          if (!structure) return
          const before = structure.site
          let version = before.version
          const done = await change(async () => {
            version = (await editSite(api, before.id, { version: before.version, ...siteWithAddress(before, address) })).version
          }, null)
          if (!done) return
          doneWithUndo({
            message: t('site.done.address', { name: before.name }),
            undo: () => editSite(api, before.id, { version, address: before.address, timezone: before.timezone }).then(() => undefined),
            onAnswer: () => void load(),
          })
        },
        onCountry: (country) => (structure ? change(() => editSite(api, structure.site.id, { version: structure.site.version, ...siteMovedTo(structure.site, country) }), 'site.done.country') : Promise.resolve(false)),
        onSaveFloor: async (draft: FloorDraft) => {
          setBusy(true)
          setNotice(null)
          try {
            const settings = await putFloorSettings(api, siteId, floorBody(draft, floor.settings?.version))
            setFloor({ settings })
            setNotice({ key: 'site.done.floor', tone: 'success' })
            return true
          } catch (error) {
            setNotice(problemNotice(error))
            if (isApiError(error) && error.kind === 'conflict') void loadFloor()
            return false
          } finally {
            setBusy(false)
          }
        },
        onEmergency: async (number: string) => {
          setNotice(null)
          try {
            const emergency = await putEmergency(api, siteId, number)
            setFloor((current) => (current.settings ? { ...current, settings: { ...current.settings, emergency } } : current))
            setNotice({ key: 'site.done.floor', tone: 'success' })
            return null
          } catch (error) {
            setNotice(problemNotice(error))
            return problemKey(error)
          }
        },
        onRetry: () => {
          setProblem(null)
          setStructure(null)
          void load()
          void loadFloor()
        },
        onDismissNotice: () => setNotice(null),
      }}
    />
  )
}
