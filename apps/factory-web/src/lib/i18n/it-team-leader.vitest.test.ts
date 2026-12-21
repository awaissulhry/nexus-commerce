import { describe, expect, it } from 'vitest'
import { lockRefusal } from '@nexus/factory-domain/plant/requests/lock'
import { leadConfirmRefusal } from '@nexus/factory-domain/plant/jobs/close'
import { standardReasonsOf } from '@nexus/factory-domain/reasons/standard'
import { TEAM_LEADER_WORDS } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { dataWords, RETIRED_ITALIAN } from '../floor-words/data-words'
import { CATALOGUE } from './messages'

/**
 * Fix round 21 Dec (FR-4, R3 #7 + F1 + F2): ONE Italian name for the team leader — the role's own name, "Capo squadra" (admin
 * roles.system.team_leader). Before, Italian said caposquadra, capoturno, capo linea and capolinea for the same person, and the help call
 * TEAM_LEADER said "Capo reparto" — the Floor supervisor's own name, which the SUPERVISOR call says too: a worker could not tell the two
 * calls apart. "Capo reparto" stays only for the Floor supervisor. English had a second name too ("line lead"): now "team leader".
 */
const WRONG_IT = /\b(capo ?turno|capi ?turno|capo ?linea|capi ?linea|capilinea|caposquadra|capisquadra)\b/i
const TEAM_LEADER_EN = /\bteam leaders?\b/i

const it_ = CATALOGUE.it
const en_ = CATALOGUE.en

describe('FR-4 R3 #7 — one Italian name for the team leader', () => {
  it('no Italian catalogue says caposquadra, capoturno, capo linea or capolinea (nor their plurals)', () => {
    const left: string[] = []
    for (const [namespace, words] of Object.entries(it_)) for (const [key, text] of Object.entries(words)) if (WRONG_IT.test(text)) left.push(`${namespace}:${key} — ${text}`)
    expect(left).toEqual([])
  })

  it('every Italian TEAM_LEADER word names the capo squadra, never the capo reparto', () => {
    const keys: string[] = []
    for (const [namespace, words] of Object.entries(it_)) {
      for (const [key, text] of Object.entries(words)) {
        if (!/(^|\.)TEAM_LEADER$/.test(key)) continue
        keys.push(`${namespace}:${key}`)
        expect(text, `${namespace}:${key}`).toMatch(/capo squadra/i)
        expect(text, `${namespace}:${key}`).not.toMatch(/capo reparto/i)
      }
    }
    // the call type's own names (the floor's help tiles, the emergency button, the chat role, the ask's "to")
    for (const [namespace, key] of [['floor-data', 'HELP_CALL.TEAM_LEADER'], ['floor-incident', 'emergency.callName.TEAM_LEADER'], ['floor-chat', 'role.TEAM_LEADER'], ['floor-help2', 'ask.to.TEAM_LEADER']] as const) {
      expect(it_[namespace]?.[key], `${namespace}:${key}`).toBe('Capo squadra')
    }
    expect(keys.length).toBeGreaterThanOrEqual(5)
  })

  it('an Italian string whose English says "team leader" never says "capo reparto"', () => {
    const wrong: string[] = []
    for (const [namespace, words] of Object.entries(en_)) {
      for (const [key, english] of Object.entries(words)) {
        const italian = it_[namespace]?.[key]
        if (italian && TEAM_LEADER_EN.test(english) && /capo reparto|capi reparto|capireparto/i.test(italian)) wrong.push(`${namespace}:${key} — ${italian}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('"Capo reparto" stays the Floor supervisor\'s: the role, the SUPERVISOR call, the supervisor\'s dashboard; the team leader role is "Capo squadra"', () => {
    expect(it_.admin?.['roles.system.floor_supervisor.name']).toBe('Capo reparto')
    expect(it_.admin?.['roles.system.team_leader.name']).toBe('Capo squadra')
    expect(it_['help-calls']?.['kind.SUPERVISOR']).toBe('Capo reparto')
    expect(it_['home-dashboards']?.['board.line-leader']).toBe('Capo reparto')
    expect(en_['home-dashboards']?.['board.line-leader']).toBe('Floor supervisor')
  })

  it('the data and the domain say it too: the standard TEAM_LEADER call, the chat\'s default name', () => {
    expect(standardReasonsOf('HELP_CALL').find((row) => row.code === 'TEAM_LEADER')?.labelIt).toBe('Capo squadra')
    expect(TEAM_LEADER_WORDS.it).toBe('Capo squadra')
  })

  it('F1: a TEAM_LEADER call type still in the old standard words says "Capo squadra" on an Italian floor; a site\'s own words stay', () => {
    expect(RETIRED_ITALIAN['HELP_CALL.TEAM_LEADER']).toEqual({ it: 'Capo reparto', en: 'Team leader' })
    const old = { code: 'TEAM_LEADER', labelIt: 'Capo reparto', labelEn: 'Team leader', labelI18n: {} }
    expect(dataWords(old, 'HELP_CALL', 'it')).toBe('Capo squadra')
    expect(dataWords(old, 'HELP_CALL', 'en')).toBe('Team leader')
    expect(dataWords({ ...old, labelIt: 'Responsabile di linea' }, 'HELP_CALL', 'it')).toBe('Responsabile di linea')
    // renamed in English only: the business wrote its own words, so the Italian stays as stored
    expect(dataWords({ ...old, labelEn: 'Line boss' }, 'HELP_CALL', 'it')).toBe('Capo reparto')
    // no family, or the SUPERVISOR call: as stored
    expect(dataWords(old, '', 'it')).toBe('Capo reparto')
    expect(dataWords({ code: 'SUPERVISOR', labelIt: 'Capo reparto', labelEn: 'Supervisor' }, 'HELP_CALL', 'it')).toBe('Capo reparto')
  })
})

describe('FR-4 R3 F2 — English says "team leader", never "line lead"', () => {
  const LINE_LEAD = /\bline lead(er)?s?\b/i

  it('no English catalogue says line lead or line leader', () => {
    const left: string[] = []
    for (const [namespace, words] of Object.entries(en_)) for (const [key, text] of Object.entries(words)) if (LINE_LEAD.test(text)) left.push(`${namespace}:${key} — ${text}`)
    expect(left).toEqual([])
  })

  it('the machine words: the team leader confirms, and only team leaders and technicians lock', () => {
    expect(en_['floor-machine']?.['action.leadConfirm']).toBe('Team leader: it works')
    expect(en_.plant?.['lead.title']).toBe('Team leader confirms')
    expect(en_['plant-settings']?.['lock.by.LEADS_AND_TECHNICIANS']).toBe('Team leaders and technicians only')
    expect(en_['planning-board']?.['publish.notifyLabel']).toBe('Notify team leaders')
  })

  it('the API\'s refusals (the domain\'s words) say team leader', () => {
    const lock = lockRefusal({ lockBy: 'LEADS_AND_TECHNICIANS' }, { lead: false, technician: false })
    expect(lock?.message).toMatch(TEAM_LEADER_EN)
    expect(`${lock?.message} ${lock?.fix}`).not.toMatch(LINE_LEAD)
    const confirmed = leadConfirmRefusal({ number: 'MJ-1', status: 'HANDED_BACK', leadConfirmedAt: new Date('2026-12-21T10:00:00Z') })
    expect(confirmed?.message).toBe('The team leader confirmed job MJ-1 already.')
    const notBack = leadConfirmRefusal({ number: 'MJ-2', status: 'IN_PROGRESS', leadConfirmedAt: null })
    expect(notBack?.message).toMatch(TEAM_LEADER_EN)
    expect(notBack?.message).not.toMatch(LINE_LEAD)
  })
})
