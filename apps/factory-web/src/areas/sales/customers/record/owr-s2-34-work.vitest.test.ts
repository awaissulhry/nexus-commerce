import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { WORK_COLUMN_GROUPS, WORK_SET, workPreset } from './view/WorkTab'

/**
 * owr-s2-34 (look round 5, C-O10a: the customer's Work tab as the design — prototype rec.js:203 sheetbar "Orders · 4 orders … Most
 * urgent first", ordersGrid Picture · order | Subject | Where it is | Promised | Urgency | New messages under ORDER · WHAT · WORK · TALK,
 * sheetfoot "4 rows · ⓘ"; the Owner's D12 rule: an act with no place in the design goes into the page's ONE More actions menu).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-34 the Work tab hands the sheet the design\'s grid and bar', () => {
  it('the six columns under the design\'s strip: Urgency rides with WORK, New messages with TALK', () => {
    expect([...WORK_SET]).toEqual(['number', 'subject', 'whereItIs', 'promised', 'urgency', 'newMessages'])
    const groupOf = (id: string) => WORK_COLUMN_GROUPS.find((group) => group.columns.includes(id))?.id
    expect(WORK_SET.map(groupOf)).toEqual(['order', 'what', 'work', 'work', 'work', 'talk'])
    expect(workPreset().design).toBe(true)
  })

  it('the bar: "Orders" on All orders, else the group or view shown; its tools while the More actions line asks or a search is on', () => {
    const tab = read('./view/WorkTab.tsx')
    expect(tab).toContain("const barTitle = rows === 'all' && !waiting && !notEqual && !phase ? s('title') : viewName")
    expect(tab).toContain("const toolsHeld = sheet.model.q.trim() !== ''")
    expect(tab).toContain('const toolsOpen = !!tools?.asked || toolsHeld')
    expect(tab).toContain('useEffect(() => onHeld?.(toolsHeld), [onHeld, toolsHeld])')
    expect(tab).toContain('designBar: { title: barTitle, tools: toolsOpen },')
  })

  it('the band\'s ONE More actions menu holds "Search, sort and views" on the Work tab only — ticked while open, held while a search is on', () => {
    const page = read('./CustomerRecord.tsx')
    expect(page).toContain("const workToolsLine = tab === 'work' && can.orders ? { open: workTools || workToolsHeld, held: workToolsHeld, onToggle: () => setWorkTools((open) => !open) } : null")
    expect(page).toContain('tools={{ asked: workTools, onHeld: setWorkToolsHeld } /* owr-s2-34 */}')
    expect(page).toContain('workTools={workToolsLine /* owr-s2-34 */}')
    const view = read('./view/CustomerRecordView.tsx')
    expect(view).toContain("...(workTools ? [{ id: 'workTools', label: t('customers.work.tools'), checked: workTools.open, onSelect: workTools.onToggle, ...(workTools.held ? { disabled: true, description: t('customers.work.toolsHeld') } : {}) }] : []),")
    // owr-s2-39b step 5 (pin moved): + the Terms tab's lines after it.
    expect(view).toContain('more: customerMore(model, party, t, onAddTask, onImport /* F-CP-104 */, workTools /* owr-s2-34 */, termsMore ? termsMoreLines(termsMore.model, termsMore.actions, termsSay) : [] /* owr-s2-39b */) })')
  })

  it('the line\'s words in en AND it, no "⋯" in them', () => {
    for (const locale of LOCALES) {
      for (const key of ['customers.work.tools', 'customers.work.toolsHeld']) {
        const value = CATALOGUE[locale].parties?.[key]
        expect(value, `${locale} ${key}`).toBeTruthy()
        expect(String(value)).not.toContain('⋯')
      }
    }
    expect(CATALOGUE.en.parties?.['customers.work.tools']).toBe('Search, sort and views')
  })
})
