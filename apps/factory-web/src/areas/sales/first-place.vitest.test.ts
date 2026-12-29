import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * A window whose first act is to type opens with the cursor in that field: one click less, every time. Where a choice comes first, or where the window says
 * what will happen before it asks why, the cursor stays at its head: nobody is led past what they should read.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the first place in the windows of orders and customers', () => {
  it('is the field where the typing begins', () => {
    const first: Record<string, readonly string[]> = {
      './orders/record/money/view/MoneyDialogs.tsx': ['<Input value={input.share} data-autofocus', '<Input value={input.label} data-autofocus', '<Input value={amount} data-autofocus', '<Input value={typed} data-autofocus'],
      './customers/record/view/people/AddRiderDialog.tsx': ['<Input value={dialog.name} data-autofocus', '<Input type="search" value={dialog.search} data-autofocus'],
      './customers/record/view/people/ChangeTeamDialog.tsx': ['<Input type="search" value={dialog.search} data-autofocus'],
      './customers/portal/view/PortalDialogs.tsx': ['<Input value={draft.name} data-autofocus'],
      './customers/depth/view/PrivacyCard.tsx': ["words(t('objection.words'), t('objection.wordsHint'), true)", "words(t('copy.words'), t('copy.wordsHint'), true)"],
      './customers/depth/view/RequirementsTab.tsx': ['value={dialog.reason} data-autofocus'],
      './orders/list/office-sheet/windows/AsksWindow.tsx': ['<Textarea value={words} autoFocus'],
    }
    for (const [path, fields] of Object.entries(first)) for (const field of fields) expect(read(path), path).toContain(field)
  })

  it('is not the reason of an act that says first what will happen', () => {
    for (const path of ['./orders/record/money/view/MoneyDialogs.tsx', './customers/portal/view/ConfirmBox.tsx', './orders/list/commands/view/OrderCommandManyDialog.tsx', './customers/record/view/people/RefuseAddressDialog.tsx']) expect(read(path), path).not.toMatch(/<Textarea[^>]*autofocus/i)
    // Three windows share one field: to erase for good is read first.
    const privacy = read('./customers/depth/view/PrivacyCard.tsx')
    expect(privacy).toContain('data-autofocus={first || undefined}')
    expect(privacy).toContain("words(t('erase.words'), t('erase.wordsHint'), false)")
  })
})
