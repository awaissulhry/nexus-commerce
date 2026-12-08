# Plan notes found while designing (fold into plan.md / BUILD-SPEC before the build)

| From | Note | Plan effect |
|---|---|---|
| D-A | Automation triggers and conditions cover bulk jobs and schedules only (today's engine). | Boards show only those; no new triggers. |
| D-A | A rule may have no conditions, but the DS RuleBuilder needs one → boards add "Every time · Only when…". | AUTO-2: small RuleBuilder option (DS change) or keep the choice as drawn. |
| D-A | Nothing creates approvals today; the "Waiting for approval" queue fills only after the safety change (price/stock actions wait for approval by default). | AUTO-1 carries that server change. |
| D-A | An all-rules Runs list needs a new read (today: runs per rule). | AUTO-1: `GET /api/bulk-automation-rules/executions` (paged). |
| D-A | "Try it · Test against" picker replaces today's JSON input — a design guess. | Owner to confirm on the board. |
| D-W | Edit window: the code's mode words are "Set to · Raise · Lower" (not "Raise by"); boards use the code's words; "No rounding" added as the default rounding choice. | BULK-1 uses the code's words + "No rounding". |
| D-W | Edit window: Apply on a change that reaches > 200 live listings opens the big-change confirm first. | BULK-1 flow: Apply → confirm → save. |
| D-W | The Edit dialog's code has no "Product" field group (Status, Brand on Shared need new fields). | BULK-1 adds Status + Brand fields (plan §5 already says so). |
| D-H | Not drawn: delete confirms (standard `useActionConfirm`), the New scheduled export form (same steps as New export + cadence + delivery), the Status roll back "Nexus status only — channels unchanged" warning. | Build uses the standard confirm; EXP-2 reuses the New export stepper; HIST-3 adds the Status warning line. |
| D-H | History › Edits has no tick boxes: no bulk action on edits in this build ("Put back" is Later). | OK (exception to "every list has a bulk bar": nothing to do in bulk). |
| D-G | At 1440 with a docked 224 px sub-sidebar the default columns (~1,300 px) do not fit the ~1,040 px box: the sheet scrolls sideways (Product pinned); Shared hides FBA/Brand/Readiness off-screen, Amazon hides Qty/FBA/Listing status/Readiness. | Decision: sub-sidebar as a heading button (content full width) vs docked column. |
| D-G | The studio footer shows a refusal before the send note; Shared board shows the send note + "1 refused". | PAGE-1 follows the studio order. |
