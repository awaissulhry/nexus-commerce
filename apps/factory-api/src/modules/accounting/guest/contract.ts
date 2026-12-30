import { z } from 'zod'
import {
  accountantParams,
  againAccountantBody,
  accountantsAnswer,
  accountantsQuery,
  changeAccountantBody,
  changedAccountantAnswer,
  endAccountantBody,
  endedAccountantAnswer,
  guestDownloadBody,
  guestFileParams,
  guestOverviewAnswer,
  guestPeriodAnswer,
  guestPeriodParams,
  guestZipBody,
  inviteAccountantBody,
  invitedAccountantAnswer,
} from '@nexus/factory-domain/accounting/guest/contracts'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'
import { presignedView } from '../../../platform/files/contract'

/** The route contracts of accountant access (B-W2b-201): the shapes are factory-domain's accounting/guest/contracts. */

export const guestOverviewContract = defineContract({ response: { 200: guestOverviewAnswer } })
/** N33 F4: `f` the filter bar's term over the period's e-invoices (./bar.ts); the files, the counts and the zips stay the whole period's. */
export const guestPeriodContract = defineContract({ params: guestPeriodParams, querystring: input({ f: filterTerm() }), response: { 200: guestPeriodAnswer } })
export const guestDownloadContract = defineContract({
  params: guestFileParams,
  body: guestDownloadBody,
  response: { 200: output({ file: output({ id: id(), name: z.string() }), download: presignedView }) },
})
/** The zip itself answers (an attachment, stored nowhere); a refusal is the usual JSON error. */
export const guestZipContract = defineContract({ body: guestZipBody, response: {} })

export const accountantsContract = defineContract({ querystring: accountantsQuery, response: { 200: accountantsAnswer } })
export const inviteAccountantContract = defineContract({ body: inviteAccountantBody, response: { 201: invitedAccountantAnswer } })
export const changeAccountantContract = defineContract({ params: accountantParams, body: changeAccountantBody, response: { 200: changedAccountantAnswer } })
export const againAccountantContract = defineContract({ params: accountantParams, body: againAccountantBody, response: { 200: invitedAccountantAnswer } })
export const endAccountantContract = defineContract({ params: accountantParams, body: endAccountantBody, response: { 200: endedAccountantAnswer } })
