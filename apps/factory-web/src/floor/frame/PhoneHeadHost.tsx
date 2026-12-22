'use client'

import { useEffect, useRef } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { fetchBasketHome } from '../basket/api'
import { readFloorBoard } from '../board/api'
import { problemsOf } from '../board/model'
import { DepartmentPickWindow } from '../basket/home/view/DepartmentPick'
import { keptProfileOf, wantProfile } from '../me/api'
import { allDepartmentsKept, keepAllDepartments } from './all-departments'
import { readAtWarehouse } from '../warehouse/api'
import { keepWarehouse, warehouseKept } from '../warehouse/place-kept'
import { headDepartmentOf, phoneHead, useDepartmentPickWith, usePhoneHead } from './phone-head'

/**
 * owb-fl-lm1 — the phone head's host, ONE per floor app (FloorApp mounts it inside its words and context, beside the page): on a phone
 * page (`on`), the first time a person's head is drawn without their department, it asks the server once (`GET
 * /production/baskets/home` names the session's department; the basket home's own read writes it too), and their team once (`GET
 * /floor/me/profile`, the read Me keeps). It holds the department window that the head's pill opens from any page. Nothing where the
 * phone's frame does not stand (owr-s5-4: a production station's tablet takes it on its basket pages).
 * owr-s5-4 F1: for a team leader (`leader`), the Whole floor's board once (`GET /production/baskets/board?scope=floor`, the Board's own
 * read), for the red problems count on the Board tab from the first page; the Board keeps it fresh on each read of the Whole floor.
 * N27 (2026-12-17): a leader's All departments is kept for the session (`sessionKey`, frame/all-departments.ts): read back once when
 * the page opens, kept on each change.
 */
export function PhoneHeadHost({ api, person, on, online, locale, sessionEnded, leader = false, sessionKey = null, warehouse = false }: { readonly api: ApiClient; readonly person: string | null; readonly on: boolean; readonly online: boolean; readonly locale: string; readonly sessionEnded: () => Promise<void>; readonly leader?: boolean; readonly sessionKey?: string | null; /** This person may stand at the warehouse. */ readonly warehouse?: boolean }) {
  const head = usePhoneHead(person)
  const asked = useRef<{ department: string | null; team: string | null; problems: string | null }>({ department: null, team: null, problems: null })
  const restored = useRef<string | null>(null)

  // N27: the session's All departments — read back once per session, then kept on each change (a worker never has it).
  useEffect(() => {
    if (!leader || !person || !sessionKey) return
    if (restored.current !== sessionKey) {
      restored.current = sessionKey
      if (allDepartmentsKept(sessionKey)) phoneHead.noteAll(person, true)
      return
    }
    keepAllDepartments(sessionKey, head.allDepartments)
  }, [leader, person, sessionKey, head.allDepartments])

  // "I am at the warehouse": what this device kept for the session at once, then the office's own word, once for each session.
  const place = useRef<string | null>(null)
  const asksPlace = useRef<string | null>(null)
  useEffect(() => {
    if (!warehouse || !person || !sessionKey) return
    if (place.current !== sessionKey) {
      place.current = sessionKey
      if (warehouseKept(sessionKey)) phoneHead.noteWarehouse(person, true)
      return
    }
    keepWarehouse(sessionKey, head.warehouse)
  }, [warehouse, person, sessionKey, head.warehouse])
  useEffect(() => {
    if (!warehouse || !person || !sessionKey || !online || asksPlace.current === sessionKey) return
    asksPlace.current = sessionKey
    const picks = phoneHead.get().picks
    void readAtWarehouse(api).then((answer) => {
      // A pick made while the question was on its way is newer than the answer.
      if (answer.ok && phoneHead.get().person === person && phoneHead.get().picks === picks) phoneHead.noteWarehouse(person, answer.value.atWarehouse)
      if (!answer.ok) asksPlace.current = null
    })
  }, [api, warehouse, person, sessionKey, online])

  useEffect(() => {
    if (!on || !person || !online) return
    let live = true
    if (!head.known && asked.current.department !== person) {
      asked.current.department = person
      void fetchBasketHome(api).then((answer) => {
        if (!live) return
        if (answer.ok) return phoneHead.noteDepartment(person, answer.value.department)
        asked.current.department = null // asked again when the network or the page comes back
      })
    }
    if (asked.current.team !== person) {
      asked.current.team = person
      const kept = keptProfileOf(person)
      if (kept) phoneHead.noteTeam(person, kept.team)
      else
        void wantProfile(api, person).then((answer) => {
          if (!live) return
          if (answer.ok) return phoneHead.noteTeam(person, answer.value.team)
          asked.current.team = null
        })
    }
    if (leader && asked.current.problems !== person) {
      asked.current.problems = person
      void readFloorBoard(api, 'floor').then((answer) => {
        if (!live) return
        if (answer.ok) return phoneHead.noteProblems(person, problemsOf(answer.value))
        asked.current.problems = null // asked again when the network or the page comes back
      })
    }
    return () => {
      live = false
    }
  }, [api, on, person, online, head.known, leader])

  const pick = useDepartmentPickWith({ api, online, sessionEnded, locale, person, leader, warehouse }, headDepartmentOf(head, locale), () => undefined, {
    open: head.open,
    setOpen: (open) => (open ? phoneHead.openPick() : phoneHead.closePick()),
  })

  if (!on) return null
  return <DepartmentPickWindow model={pick.model} onAction={pick.act} />
}
