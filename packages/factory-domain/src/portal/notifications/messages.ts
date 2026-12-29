import { CUSTOMER_NUMBER_KINDS, customerNumberOf, type CustomerNumberKind } from '../../sales/customer-numbers'
import { isPartnerTaskKind, taskWords, type PortalLocale } from '../tasks/kinds'
import { GATE_WORDS, isBrandGate } from '../../production-brand/portal-read' // B-PR-31: {gate}
import { repairBackWords } from '../../sales/repairs-depth/told'
import { packageNoticeWords } from '../../shipping-packages/words'
import { inQuoteMarks } from '../../core/quotes'
import { returnOutcomeWords } from '../../sales/portal-returns/outcome-words'
import { frequencyOf, type PartnerEmailFrequency, type PartnerEmailTopic } from './topics'

/**
 * What a partner person is told (B-W2b-167, PLT-148; design portal.frame Notifications "what changed, on which record,
 * when"). A partner notification is a Notification row of the person (partyId = their party) whose `messageKey` is one of
 * these and whose `params` hold only what the sentence needs: never an amount, never an office person's id (the partner
 * role cannot read `actorId` either), never another partner's name. The sentence is made in the reader's language when it
 * is read or mailed. Each key has its e-mail topic (COL-063) and the notification category of the bell.
 */

export const PARTNER_MESSAGE_TEMPLATES = {
  'portal.task.opened': { topic: null, category: 'ASSIGNMENT', en: '{company} asks you: {what}', it: '{company} vi chiede: {what}' },
  'portal.task.reminded': { topic: 'REMINDERS', category: 'ASSIGNMENT', en: 'Reminder: {what}{due}', it: 'Promemoria: {what}{due}' },
  // th2-backend step 7 (§0.5): {yours} is the customer's own words of its request, quote or order ("your order 12", in the
  // reader's language) when the notice names one, else the record's label (a supplier's PO keeps its number).
  // The reader's own message, which could not go when its ten seconds were over (its words wait in the chat).
  'portal.message.not_sent': { topic: 'MESSAGES', category: 'FOLLOWING', en: 'Your message to {company} on {yours} did not go: open it to send it again', it: 'Il vostro messaggio a {company} per {yours} non è partito: apritelo per inviarlo di nuovo' },
  'portal.message.posted': { topic: 'MESSAGES', category: 'FOLLOWING', en: 'New message from {company} on {yours}', it: 'Nuovo messaggio da {company} per {yours}' },
  'portal.order.sent': { topic: 'ORDERS', category: 'FOLLOWING', en: 'New purchase order {label}', it: "Nuovo ordine d'acquisto {label}" },
  'portal.order.confirmed': { topic: 'ORDERS', category: 'FOLLOWING', en: '{Yours} is confirmed{forReturn}{prices}', it: '{Yours} è confermato{forReturn}{prices}' },
  // B-TH-006 (L2-G06): an order that waits for our yes (credit, an approval rule, measures to check) is received, not
  // confirmed; "confirmed" follows the yes.
  'portal.order.received': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We received {yours}: it is waiting for our approval', it: 'Abbiamo ricevuto {yours}: è in attesa della nostra approvazione' },
  // The yes of an order the customer was told is confirmed was taken back: it waits for our yes again. "confirmed" follows the new yes.
  // A cancel the customer had asked for and was told of, and a no they were told of: taken back, it goes on.
  'portal.order.goes_on': { topic: 'ORDERS', category: 'FOLLOWING', en: '{Yours} goes on: it is not cancelled', it: '{Yours} va avanti: non è annullato' },
  // A colleague who fills orders but may not send them asks the ones who may.
  'portal.order_request.ask_to_send': { topic: 'ORDERS', category: 'ASSIGNMENT', en: '{who} asks you: read the order {label} and send it to the factory', it: '{who} vi chiede: leggete l’ordine {label} e inviatelo alla fabbrica' },
  'portal.order_request.open_again': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We are looking at your order {label} again', it: 'Stiamo guardando di nuovo il vostro ordine {label}' },
  'portal.order.waiting_again': { topic: 'ORDERS', category: 'FOLLOWING', en: '{Yours} is waiting for our yes again: please pay nothing yet', it: '{Yours} è di nuovo in attesa della nostra conferma: per ora non pagate nulla' },
  'portal.order.dates_changed': { topic: 'DATES', category: 'FOLLOWING', en: 'The delivery date of {yours} changed{due}', it: 'Nuova data di consegna per {yours}{due}' },
  // ---- B-PR-31 (production plan §6 "Notifications" L15, review fix R-51; walls PW-P07, PW-15): a customer's orders in production,
  // each by its own number ({yours}: "your order 12", never SO-…). Topic PRODUCTION (non-essential: a daily summary by default).
  // Which event makes which: factory-domain production-brand/notices.ts; the rules: apps/factory-api platform/portal/notifications/
  // rules/production.ts and change-requests.ts. Our acts say "we", never a name ("Changed by us"); {more}: how many more of ITS OWN
  // orders the same act named (" and 2 more"); {inYours}: the order of its batch whose conversation holds our answer. Never an
  // amount, a reason a person typed, a work order, a line, a site or a person. Italian in "voi".
  'portal.production.cutting': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Cutting has started on {yours}', it: 'È iniziato il taglio per {yours}' },
  'portal.production.sewing': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Sewing has started on {yours}', it: 'È iniziata la cucitura per {yours}' },
  'portal.production.quality': { topic: 'PRODUCTION', category: 'FOLLOWING', en: '{Yours} is at the quality check', it: '{Yours} è al controllo qualità' },
  'portal.production.ready': { topic: 'PRODUCTION', category: 'FOLLOWING', en: '{Yours} is ready to ship', it: '{Yours} è pronto per la spedizione' },
  // B-SC-004 (stage control B): a person moved the stage back of a stage the customer was told (production-brand/notices
  // STAGE_CORRECTION_KEYS): one correction, the plain stage only — never "by hand", a reason, a note or who.
  'portal.production.corrected_preparing': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Correction: {yours} is still being prepared', it: 'Correzione: {yours} è ancora in preparazione' },
  'portal.production.corrected_cutting': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Correction: {yours} is at the cutting stage', it: 'Correzione: {yours} è alla fase di taglio' },
  'portal.production.corrected_sewing': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Correction: {yours} is at the sewing stage', it: 'Correzione: {yours} è alla fase di cucitura' },
  'portal.production.corrected_quality': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Correction: {yours} is at the quality check', it: 'Correzione: {yours} è al controllo qualità' },
  'portal.production.at_risk': { topic: 'PRODUCTION', category: 'FOLLOWING', en: '{Yours} is at risk of missing its date', it: '{Yours} rischia di non rispettare la data' },
  'portal.production.late': { topic: 'PRODUCTION', category: 'FOLLOWING', en: '{Yours} is late', it: '{Yours} è in ritardo' },
  'portal.production.on_hold': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Work on {yours} is on hold', it: 'La lavorazione per {yours} è sospesa' },
  'portal.production.hold_lifted': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Work on {yours} has resumed', it: 'La lavorazione per {yours} è ripresa' },
  'portal.production.set_regular': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'We set {yours}{more} back to Regular', it: 'Abbiamo riportato {yours}{more} a normale' },
  'portal.production.locked': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'We locked {yours}{more} at Regular', it: 'Abbiamo bloccato {yours}{more} su normale' },
  'portal.production.unlocked': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'We unlocked the urgency of {yours}{more}', it: "Abbiamo sbloccato l'urgenza per {yours}{more}" },
  'portal.production.problem_answered': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'We answered the problem you reported on {yours}', it: 'Abbiamo risposto al problema che avete segnalato per {yours}' },
  'portal.production.problem_answered_in': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'We answered the problem you reported on {yours} in the conversation of {inYours}', it: 'Abbiamo risposto al problema che avete segnalato per {yours} nella conversazione {inYours}' },
  // The answer to a production ask (the words are on the order's page) and our counter-offer to any ask (it waits in Waiting for
  // you; its amount, if any, never here). A change or cancel countered is order news (ORDERS, at once), as its answer is.
  'portal.production.rush_accepted': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your urgent request on {yours} was accepted', it: 'La vostra richiesta di urgenza per {yours} è stata accettata' },
  'portal.production.rush_refused': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your urgent request on {yours} was not accepted', it: 'La vostra richiesta di urgenza per {yours} non è stata accettata' },
  'portal.production.hold_accepted': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your pause request on {yours} was accepted', it: 'La vostra richiesta di pausa per {yours} è stata accettata' },
  'portal.production.hold_refused': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your pause request on {yours} was not accepted', it: 'La vostra richiesta di pausa per {yours} non è stata accettata' },
  'portal.production.resume_accepted': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your resume request on {yours} was accepted', it: 'La vostra richiesta di ripresa per {yours} è stata accettata' },
  'portal.production.resume_refused': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your resume request on {yours} was not accepted', it: 'La vostra richiesta di ripresa per {yours} non è stata accettata' },
  'portal.production.split_accepted': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your request to ship what is ready on {yours} was accepted', it: 'La vostra richiesta di spedire ciò che è pronto per {yours} è stata accettata' },
  'portal.production.split_refused': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your request to ship what is ready on {yours} was not accepted', it: 'La vostra richiesta di spedire ciò che è pronto per {yours} non è stata accettata' },
  'portal.production.sample_accepted': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your request for another sample on {yours} was accepted', it: 'La vostra richiesta di un altro campione per {yours} è stata accettata' },
  'portal.production.sample_refused': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'Your request for another sample on {yours} was not accepted', it: 'La vostra richiesta di un altro campione per {yours} non è stata accettata' },
  'portal.production.countered': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'We answered your request on {yours} with a counter-offer: it waits for your answer', it: 'Abbiamo risposto alla vostra richiesta per {yours} con una controproposta: attende la vostra risposta' },
  'portal.order.countered': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We answered your request on {yours} with a counter-offer: it waits for your answer', it: 'Abbiamo risposto alla vostra richiesta per {yours} con una controproposta: attende la vostra risposta' },
  // F-PR-15's ask (06-tree §0.5): a gate passed or started before, only at + Gates & dates ({gate}: ": PP sample", the gate in the
  // customer's words; never the reason we went ahead); a final inspection's result, only at + Quality & photos and only of work made
  // for it alone ({more}: its other orders the same work order makes). Never a work order, a lot, a sample size or a person.
  'portal.production.gate_passed': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'A step of {yours} is done{gate}', it: 'Una tappa per {yours} è superata{gate}' },
  'portal.production.gate_started_before': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'We started work on {yours} before a step was done{gate}', it: 'Abbiamo avviato la lavorazione per {yours} prima che una tappa fosse superata{gate}' },
  'portal.production.qc_passed': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'The final inspection of {yours}{more} passed', it: "L'ispezione finale per {yours}{more} è superata" },
  'portal.production.qc_failed': { topic: 'PRODUCTION', category: 'FOLLOWING', en: 'The final inspection of {yours}{more} did not pass', it: "L'ispezione finale per {yours}{more} non è superata" },
  // ---- end B-PR-31
  // th3b follow-up 5 (§0.5): a delivery of the customer's own order ({yours}: "your order 12"), never the office's SH-… series.
  'portal.shipment.shipped': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'A delivery of {yours} has shipped', it: 'È stata spedita una consegna per {yours}' },
  // It was marked as left and is here still: only for who was told that it left.
  'portal.shipment.not_left': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'A delivery of {yours} has not left yet: we marked it too early. We tell you when it goes', it: 'Una consegna per {yours} non è ancora partita: l’abbiamo segnata troppo presto. Vi avvisiamo quando parte' },
  // Some pieces of a delivery that waited in our warehouse went out on their own ({carrier}: shipping-packages/words packageNoticeWords).
  'portal.shipment.part_sent': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'Pieces of {yours} left our warehouse{carrier}', it: 'Sono partiti dal nostro magazzino dei capi per {yours}{carrier}' },
  'portal.shipment.part_not_sent': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'Pieces of {yours} have not left our warehouse yet: we marked them too early. We tell you when they go', it: 'Dei capi per {yours} non sono ancora partiti dal nostro magazzino: li abbiamo segnati troppo presto. Vi avvisiamo quando partono' },
  // A package of the customer ({label}: "Package 7", its own number, in the reader's language). A package that left is told here instead
  // of by its shipment. {leaves}, {carrier}, {comes}, {why}: factory-domain shipping-packages/words packageNoticeWords.
  'portal.package.yes': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'We said yes to {label}{leaves}', it: 'Abbiamo detto sì a {label}{leaves}' },
  'portal.package.yes_part': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'We said yes to {label}, but not everything goes: look at it{leaves}', it: 'Abbiamo detto sì a {label}, ma non parte tutto: guardatelo{leaves}' },
  'portal.package.changed': { topic: 'SHIPPED', category: 'ASSIGNMENT', en: 'We changed {label}. It needs your yes', it: 'Abbiamo modificato {label}. Serve il vostro sì' },
  'portal.package.told': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'We changed something in {label}: look at it{leaves}', it: 'Abbiamo cambiato qualcosa in {label}: guardatelo{leaves}' },
  'portal.package.as_agreed': { topic: 'SHIPPED', category: 'FOLLOWING', en: '{label} goes as you agreed last. Our change is gone: nothing to answer{leaves}', it: '{label} parte come concordato l’ultima volta. La nostra modifica non c’è più: non serve una risposta{leaves}' },
  'portal.package.reminded': { topic: 'REMINDERS', category: 'ASSIGNMENT', en: 'Reminder: we changed {label}. It needs your yes', it: 'Promemoria: abbiamo modificato {label}. Serve il vostro sì' },
  'portal.package.no': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'We said no to {label}{why}', it: 'Abbiamo detto no a {label}{why}' },
  'portal.package.looks_again': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'We are looking at {label} again', it: 'Stiamo guardando di nuovo {label}' },
  'portal.package.stopped': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'We stopped {label}, as you asked', it: 'Abbiamo fermato {label}, come avete chiesto' },
  // A repaired garment goes back to its customer ({label}: the garment as they name it; {back}: what was done and how it goes, sales/repairs-depth/told).
  'portal.repair.sent_back': { topic: 'SHIPPED', category: 'FOLLOWING', en: '{label}: {back}', it: '{label}: {back}' },
  // Said it left, and it did not: only to who was told.
  'portal.repair.not_sent': { topic: 'SHIPPED', category: 'FOLLOWING', en: '{label}: it has not left us yet. We tell you when it does.', it: '{label}: non è ancora partito. Vi avvisiamo quando parte.' },
  'portal.package.left': { topic: 'SHIPPED', category: 'FOLLOWING', en: '{label} is on its way{carrier}{comes}', it: '{label} è in viaggio{carrier}{comes}' },
  'portal.package.box_left': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'One box of {label} is on its way{carrier}{comes}', it: 'Una scatola di {label} è in viaggio{carrier}{comes}' },
  'portal.package.not_left': { topic: 'SHIPPED', category: 'FOLLOWING', en: '{label} has not left yet: we marked it too early. We tell you when it goes', it: '{label} non è ancora partito: l’abbiamo segnato troppo presto. Vi avvisiamo quando parte' },
  'portal.package.box_not_left': { topic: 'SHIPPED', category: 'FOLLOWING', en: 'One box of {label} has not left yet: we marked it too early. We tell you when it goes', it: 'Una scatola di {label} non è ancora partita: l’abbiamo segnata troppo presto. Vi diciamo quando parte' },
  'portal.package.arrived': { topic: 'SHIPPED', category: 'FOLLOWING', en: '{label} arrived', it: '{label} è arrivato' },
  // One notice for one paper: the invoice says until when it is to pay (no second one asks for it), a credit note what it is for.
  'portal.invoice.issued': { topic: 'INVOICES', category: 'FOLLOWING', en: 'Invoice {label} was issued{toPay}', it: 'È stata emessa la fattura {label}{toPay}' },
  'portal.credit_note.issued': { topic: 'INVOICES', category: 'FOLLOWING', en: 'Credit note {label} was issued{credits}', it: 'È stata emessa la nota di credito {label}{credits}' },
  // A return of the customer ({yours}: "your return 4", never RMA-…). Our yes with the last day for the goods; our no with the words the office
  // wrote for them; what each piece gets after the check ({outcome}: sales/portal-returns outcomeWords, never a grade, a cause or an amount).
  'portal.return.authorised': { topic: 'CLAIMS', category: 'ASSIGNMENT', en: 'We approved {yours}: please send the goods back{due}', it: 'Abbiamo approvato {yours}: rispedite la merce{due}' },
  'portal.return.nothing_back': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'We approved {yours}. You need to send nothing back: we tell you what comes next', it: 'Abbiamo approvato {yours}. Non dovete rispedire nulla: vi diciamo noi il prossimo passo' },
  'portal.return.new_day': { topic: 'CLAIMS', category: 'ASSIGNMENT', en: 'A new day for {yours}: please send the goods back{due}', it: 'Nuova data per {yours}: rispedite la merce{due}' },
  'portal.return.now_send': { topic: 'CLAIMS', category: 'ASSIGNMENT', en: 'A change for {yours}: now please send the goods back{due}', it: 'Una modifica per {yours}: ora rispedite la merce{due}' },
  'portal.return.now_nothing': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'A change for {yours}: you need to send nothing back any more', it: 'Una modifica per {yours}: non dovete più rispedire nulla' },
  'portal.return.refused': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'We did not accept {yours}{reason}', it: 'Non abbiamo accettato {yours}{reason}' },
  'portal.return.cancelled': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'We cancelled {yours}: please do not send the goods', it: 'Abbiamo annullato {yours}: non rispedite la merce' },
  'portal.return.called_off': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'We cancelled {yours}', it: 'Abbiamo annullato {yours}' },
  'portal.return.keep_it': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'You need to send nothing back for {yours}: you get a credit note', it: 'Per {yours} non dovete rispedire nulla: ricevete una nota di credito' },
  'portal.return.here': { topic: 'CLAIMS', category: 'FOLLOWING', en: '{Yours} is here: we look at it now', it: '{Yours} è arrivato: ora lo controlliamo' },
  'portal.return.answered': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'We checked {yours}: {outcome}', it: 'Abbiamo controllato {yours}: {outcome}' },
  // The accountant's: a month was handed over (its numbered export), or handed over again with what changed ({number}: that export's).
  'portal.accounting.ready': { topic: 'DOCUMENTS', category: 'FOLLOWING', en: '{label} is ready: the accounting files of {company}', it: 'È pronto {label}: i file contabili di {company}' },
  'portal.accounting.changed': { topic: 'DOCUMENTS', category: 'FOLLOWING', en: 'Something changed in {label}: the new files of {company} are in {number}', it: 'Qualcosa è cambiato in {label}: i nuovi file di {company} sono in {number}' },
  // A later export that only added what no earlier one carried: nothing they hold has changed.
  'portal.accounting.more': { topic: 'DOCUMENTS', category: 'FOLLOWING', en: 'There are more files for {label}: {company} added them in {number}', it: 'Ci sono altri file per {label}: {company} li ha aggiunti in {number}' },
  'portal.claim.sent': { topic: 'CLAIMS', category: 'FOLLOWING', en: 'New claim {label}', it: 'Nuovo reclamo {label}' },
  // B-W2b-183: the office's answer to a change or cancel request from the portal (the words are on the order's page).
  'portal.order.change_accepted': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your change request on {yours} was accepted', it: 'La vostra richiesta di modifica per {yours} è stata accettata' },
  'portal.order.change_refused': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your change request on {yours} was not accepted', it: 'La vostra richiesta di modifica per {yours} non è stata accettata' },
  'portal.order.cancel_accepted': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your cancel request on {yours} was accepted', it: 'La vostra richiesta di annullamento per {yours} è stata accettata' },
  'portal.order.cancel_refused': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your cancel request on {yours} was not accepted', it: 'La vostra richiesta di annullamento per {yours} non è stata accettata' },
  // B-SA-046 (sales page plan P7, R3): a design change — received, then our answer (the words are on the order's page).
  'portal.order.design_received': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your design change request on {yours} was received', it: 'La vostra richiesta di modifica del design per {yours} è arrivata' },
  'portal.order.design_accepted': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your design change request on {yours} was accepted', it: 'La vostra richiesta di modifica del design per {yours} è stata accettata' },
  'portal.order.design_refused': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your design change request on {yours} was not accepted', it: 'La vostra richiesta di modifica del design per {yours} non è stata accettata' },
  // B-W2b-F15: our check of a delivery address the person added ({label}: the address in short; {reason}: the office's
  // reason of a refusal, which the customer also reads on its address list). Orders need it: a transactional topic.
  'portal.address.approved': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your delivery address {label} was checked: your orders can use it', it: 'Il vostro indirizzo di consegna {label} è stato verificato: i vostri ordini possono usarlo' },
  'portal.address.refused': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your delivery address {label} was not accepted{reason}', it: 'Il vostro indirizzo di consegna {label} non è stato accettato{reason}' },
  // B-TH-011 (threads plan N24, L2-G05, L2-G19): a request's news; th2-backend step 7 (§0.5): the customer's own number only
  // ({yours}: "your request 7", from params.yourKind / yourSeq), never the office's series. Received is the copy of what the
  // person sent (P-CUS-NEW.receipt-F02); a question from us and our no follow; a catalogue order we did not accept (its words are
  // on the request's page). Orders need them: a transactional topic.
  'portal.request.received': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We received {yours}', it: 'Abbiamo ricevuto {yours}' },
  'portal.request.need_info': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We need something from you on {yours}', it: 'Ci serve qualcosa da voi per {yours}' },
  'portal.request.declined': { topic: 'ORDERS', category: 'FOLLOWING', en: '{Yours} was declined', it: '{Yours} non è stata accettata' },
  'portal.order_request.refused': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Your order request {label} was not accepted', it: "La vostra richiesta d'ordine {label} non è stata accettata" },
  // B-TH-068 (threads plan TH-5, PROJ.members-F04): the factory added the person to a project of their organisation ({label}: its
  // number and name, which the portal shows); told to that person only.
  // B-SA-054 (sales page plan R8): an outside workshop is told that a job's order changed ({label}: its own subcontract order's
  // number); never the customer, the sales order or a price.
  'portal.job.order_changed': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Order changed — check quantities: {label}', it: 'Ordine cambiato — controllate le quantità: {label}' },
  // owr-s3-asks (N14 items 4 and 5): our answer to "I paid" (to the people who see prices only; {reason}: the office's words, never an
  // amount: the office's step refuses one), and the file the customer asked us for. Orders need them: a transactional topic.
  'portal.payment.recorded': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We received the payment you told us about for {yours}{reason}', it: 'Abbiamo ricevuto il pagamento che ci avete comunicato per {yours}{reason}' },
  'portal.payment.not_found': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We did not find the payment you told us about for {yours}{reason}', it: 'Non abbiamo trovato il pagamento che ci avete comunicato per {yours}{reason}' },
  'portal.file.sent': { topic: 'ORDERS', category: 'FOLLOWING', en: 'The file you asked for on {yours} is here: check it', it: 'Il file che avete chiesto per {yours} è arrivato: controllatelo' },
  // An answer that waited its seconds and could not be given ({yours}: the customer's own order, else what was asked).
  'portal.answer.withdrawn': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We did not take your answer for {yours}: we had taken the question back', it: 'Non abbiamo preso la vostra risposta per {yours}: avevamo ritirato la domanda' },
  'portal.answer.changed': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We did not take your answer for {yours}: it changed in the same moment. Please look at it again', it: 'Non abbiamo preso la vostra risposta per {yours}: è cambiato nello stesso momento. Guardatelo di nuovo' },
  'portal.answer.answered': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We did not take your answer for {yours}: there was another answer first', it: 'Non abbiamo preso la vostra risposta per {yours}: c’era già un’altra risposta' },
  'portal.answer.no_right': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We did not take the answer of {who} for {yours}: they may not answer any more. It waits for you again', it: 'Non abbiamo preso la risposta di {who} per {yours}: non può più rispondere. Aspetta di nuovo voi' },
  'portal.prices.yes_not_taken': { topic: 'ORDERS', category: 'FOLLOWING', en: 'We did not take the yes of {who} to our new prices: they may not say yes any more. The prices wait for you again', it: 'Non abbiamo preso il sì di {who} ai nostri nuovi prezzi: non può più dire sì. I prezzi aspettano di nuovo voi' },
  'portal.prices.yes_price_changed': { topic: 'ORDERS', category: 'FOLLOWING', en: 'Our price changed just after the yes of {who}: we did not take that yes. The new price waits for you', it: 'Il nostro prezzo è cambiato subito dopo il sì di {who}: non abbiamo preso quel sì. Il nuovo prezzo vi aspetta' },
  // A colleague who sees no prices asks the one who does.
  'portal.answer.asked': { topic: 'ORDERS', category: 'ASSIGNMENT', en: '{who} asks you: say yes or no to our question about {yours}. A price is in it', it: '{who} vi chiede: dite sì o no alla nostra domanda su {yours}. C’è un prezzo' },
  'portal.project.added': { topic: 'MESSAGES', category: 'FOLLOWING', en: '{company} added you to the project {label}', it: '{company} vi ha aggiunto al progetto {label}' },
} as const satisfies Record<string, { readonly topic: PartnerEmailTopic | null; readonly category: 'ASSIGNMENT' | 'FOLLOWING' | 'SYSTEM'; readonly en: string; readonly it: string }>

export type PartnerMessageKey = keyof typeof PARTNER_MESSAGE_TEMPLATES
export const PARTNER_MESSAGE_KEYS = Object.freeze(Object.keys(PARTNER_MESSAGE_TEMPLATES)) as readonly PartnerMessageKey[]
export const isPartnerMessageKey = (value: unknown): value is PartnerMessageKey => typeof value === 'string' && Object.hasOwn(PARTNER_MESSAGE_TEMPLATES, value)

/** A notification as the sentence needs it. */
export interface PartnerNotice {
  readonly messageKey: string
  readonly recordLabel: string
  readonly params: unknown
}

/** What "your order is confirmed" says of a price the customer had not read when it sent the order: never an amount. */
export type PricesTold = 'NOW' | 'LATER'
const PRICES_TOLD_WORDS: Readonly<Record<PricesTold, { readonly en: string; readonly it: string }>> = Object.freeze({
  NOW: { en: '. Its price is on the order now', it: '. Il prezzo ora è sull’ordine' },
  LATER: { en: '. Its price follows', it: '. Il prezzo segue' },
})

/**
 * ": please pay it by 5 Nov": an invoice with something left to pay (`toPay`), and its first open day (`toPayBy`). Who reads the invoice but may not
 * pay it (`pays` false) is asked for nothing: ": to be paid by 5 Nov". Never an amount.
 */
function toPayWords(params: Record<string, unknown>, locale: PortalLocale, timeZone: string): string {
  if (params.toPay !== true) return ''
  const by = typeof params.toPayBy === 'string' && !Number.isNaN(Date.parse(params.toPayBy)) ? shortDate(new Date(params.toPayBy), locale, timeZone) : null
  if (params.pays === false) return locale === 'it' ? `: va pagata${by ? ` entro il ${by}` : ''}` : `: to be paid${by ? ` by ${by}` : ''}`
  return locale === 'it' ? `: da pagare${by ? ` entro il ${by}` : ''}` : `: please pay it${by ? ` by ${by}` : ''}`
}

/** ": it lowers invoice FT-12 (your return 4)": the invoice a credit note takes from (`ofInvoice`), and the return it is for (`forReturn`). */
function creditsWords(params: Record<string, unknown>, locale: PortalLocale): string {
  const invoice = typeof params.ofInvoice === 'string' && params.ofInvoice.trim() !== '' ? params.ofInvoice.trim() : null
  const back = typeof params.forReturn === 'number' ? (locale === 'it' ? `il vostro reso ${params.forReturn}` : `your return ${params.forReturn}`) : null
  if (invoice) return `${locale === 'it' ? ': riduce la fattura' : ': it lowers invoice'} ${invoice}${back ? ` (${back})` : ''}`
  return back ? (locale === 'it' ? `: è per ${back}` : `: it is for ${back}`) : ''
}

const paramsOf = (params: unknown): Record<string, unknown> => (params !== null && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {})

/** "5 Nov" / "5 nov", on the factory's clock; a day without an hour (midnight UTC) stays that day. */
export function shortDate(value: Date, locale: PortalLocale, timeZone: string): string {
  return new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { timeZone: value.getTime() % 86_400_000 === 0 ? 'UTC' : timeZone, day: 'numeric', month: 'short' }).format(value)
}

/**
 * The e-mail topic of a notification: its key's, or for a new request its kind's (the API passes the kind's topic). A key
 * this list does not know has none (never e-mailed).
 */
export function topicOfNotice(notice: PartnerNotice, kindTopic: (kind: string) => PartnerEmailTopic | null): PartnerEmailTopic | null {
  if (!isPartnerMessageKey(notice.messageKey)) return null
  const template = PARTNER_MESSAGE_TEMPLATES[notice.messageKey]
  if (template.topic !== null) return template.topic
  const kind = paramsOf(notice.params).kind
  return typeof kind === 'string' ? kindTopic(kind) : null
}

/** What a return says (`portal.return.*`), and the reminder of its goods. That it is here asks nothing of them: it may wait for a summary. */
const isOfReturn = (notice: PartnerNotice): boolean => (notice.messageKey.startsWith('portal.return.') && notice.messageKey !== 'portal.return.here') || (notice.messageKey === 'portal.task.reminded' && paramsOf(notice.params).kind === 'SEND_GOODS_BACK')

/**
 * News that no other mail of ours says: it is mailed also when a mail about the same record reached the person a moment ago (a message on the
 * return's conversation is not our yes to it; an order's own mail does say what its notice says).
 */
export const saidByNoOtherMail = (notice: PartnerNotice): boolean => notice.messageKey.startsWith('portal.accounting.') || notice.messageKey.startsWith('portal.return.') || isOfReturn(notice)

/**
 * How often this notice is mailed to a person: its topic's frequency (frequencyOf). What we say of a return goes at once also to who chose a
 * summary: the goods wait for it, and have a last day; the first visit's page offers the summary "for updates that are not urgent", and it is
 * chosen there from the start. Who switched the topic off still gets nothing. `guest`: the accountant, with their own defaults.
 */
export function noticeFrequencyOf(notice: PartnerNotice, kindTopic: (kind: string) => PartnerEmailTopic | null, stored: ReadonlyMap<PartnerEmailTopic, PartnerEmailFrequency>, guest = false): PartnerEmailFrequency {
  const topic = topicOfNotice(notice, kindTopic)
  const chosen = topic === null ? 'OFF' : frequencyOf(topic, stored, guest)
  return chosen !== 'OFF' && isOfReturn(notice) ? 'INSTANT' : chosen
}

// ---- th-backend-g step 2 (B-TH-279: the portal's new-message mail reads its template) --------------------------------------------
/**
 * The record a notice names, as its customer reads it (th2-backend step 7, §0.5): its own words of its request, quote or order ("your
 * order 12" / "Your order 12", in the reader's language), else the record's label (a supplier's PO keeps its number). A request notice
 * made before step 7 named only yourSeq (REQUEST).
 */
export function yoursOf(notice: PartnerNotice, locale: PortalLocale): { readonly yours: string; readonly Yours: string } {
  const params = paramsOf(notice.params)
  const yourKind: CustomerNumberKind = typeof params.yourKind === 'string' && (CUSTOMER_NUMBER_KINDS as readonly string[]).includes(params.yourKind) ? (params.yourKind as CustomerNumberKind) : 'REQUEST'
  const yourNumber = customerNumberOf(yourKind, typeof params.yourSeq === 'number' ? params.yourSeq : null)
  const own = yourNumber ? yourNumber.words[locale] : null
  return { yours: own ? `${own.charAt(0).toLowerCase()}${own.slice(1)}` : notice.recordLabel, Yours: own ?? notice.recordLabel }
}
// ---- end th-backend-g step 2

// ---- B-PR-31: the words a production notice adds ------------------------------------------------------------------------------
/**
 * {inYours}: the customer's own order whose conversation holds our answer to a problem it reported on several of its orders
 * ("your order 13" / "del vostro ordine 13"; params.inSeq), or, without a number of its own, "another of your orders". {more}:
 * how many more of its own orders one act of ours named (params.more: " and 2 more" / " e altri 2"; none: nothing). Both name only
 * the customer's own orders, by its own count.
 */
export function productionWordsOf(params: unknown, locale: PortalLocale): { readonly inYours: string; readonly more: string; readonly gate: string } {
  const values = paramsOf(params)
  const inSeq = typeof values.inSeq === 'number' && Number.isInteger(values.inSeq) && values.inSeq > 0 ? values.inSeq : null
  const more = typeof values.more === 'number' && Number.isInteger(values.more) && values.more > 0 ? values.more : 0
  const gateKind = values.gate // F-PR-15's ask
  return {
    inYours: inSeq !== null ? (locale === 'it' ? `del vostro ordine ${inSeq}` : `your order ${inSeq}`) : locale === 'it' ? 'di un altro vostro ordine' : 'another of your orders',
    more: more === 0 ? '' : locale === 'it' ? ` e altri ${more}` : ` and ${more} more`,
    // F-PR-15's ask: {gate} (params.gate, one of the customer's gate kinds): ": PP sample"; any other value names nothing.
    gate: typeof gateKind === 'string' && isBrandGate(gateKind) ? `: ${GATE_WORDS[gateKind][locale]}` : '',
  }
}
// ---- end B-PR-31

/** The sentence in the reader's language; `company` is the factory's name as the portal shows it, `timeZone` its clock. */
export function partnerSentence(notice: PartnerNotice, locale: PortalLocale, company: string, timeZone: string): string {
  if (!isPartnerMessageKey(notice.messageKey)) return notice.recordLabel
  const params = paramsOf(notice.params)
  const kind = params.kind
  const what = isPartnerTaskKind(kind) ? taskWords(kind, notice.recordLabel, locale, typeof params.about === 'string' ? params.about : null /* owr-s3-asks: a deposit, a floor question */) : notice.recordLabel
  const dueAt = typeof params.dueAt === 'string' && !Number.isNaN(Date.parse(params.dueAt)) ? new Date(params.dueAt) : null
  const due = dueAt ? (locale === 'it' ? ` (entro il ${shortDate(dueAt, locale, timeZone)})` : ` (by ${shortDate(dueAt, locale, timeZone)})`) : ''
  // B-W2b-F15: a reason the office wrote, as it wrote it, in quotation marks after our sentence (it may be in another language). Free text (the reason; an address typed by the customer as the
  // label) goes in by a function, so a "$&" in it is never read as a replacement pattern.
  const reason = typeof params.reason === 'string' && params.reason.trim() !== '' ? `: ${inQuoteMarks(params.reason, locale)}` : ''
  // B-TH-011/105 and th2-backend step 7 (§0.5): the customer's own words of its request, quote or order ("your request 7", "il
  // vostro ordine 12"), in the reader's language; a notice of no such record (a supplier's PO) reads its label instead. A request
  // notice made before step 7 named only yourSeq (REQUEST).
  const { yours, Yours } = yoursOf(notice, locale) // th-backend-g step 2: one rule, shared with the new-message mail's template
  const { inYours, more, gate } = productionWordsOf(notice.params, locale) // B-PR-31
  const pack = packageNoticeWords(notice.params, locale)
  const who = typeof params.who === 'string' && params.who.trim() !== '' ? params.who.trim() : locale === 'it' ? 'un collega' : 'a colleague'
  return PARTNER_MESSAGE_TEMPLATES[notice.messageKey][locale]
    .replace('{who}', () => who)
    .replace('{yours}', () => yours)
    .replace('{Yours}', () => Yours)
    .replace('{company}', company)
    .replace('{what}', what)
    .replace('{label}', () => notice.recordLabel)
    .replace('{due}', due)
    .replace('{reason}', () => reason)
    .replace('{outcome}', () => returnOutcomeWords(params.outcomes, locale, params.sizes))
    // The order that makes a return good (another size, a replacement): the customer knows it by their return.
    .replace('{forReturn}', () => (typeof params.forReturn === 'number' ? { en: `: it is for your return ${params.forReturn}`, it: `: è per il vostro reso ${params.forReturn}` }[locale] : ''))
    .replace('{toPay}', () => toPayWords(params, locale, timeZone))
    .replace('{credits}', () => creditsWords(params, locale))
    .replace('{prices}', () => PRICES_TOLD_WORDS[String(params.prices) as PricesTold]?.[locale] ?? '')
    // B-PR-31
    .replace('{inYours}', () => inYours)
    .replace('{more}', () => more)
    .replace('{gate}', () => gate)
    .replace('{number}', () => (typeof params.number === 'string' ? params.number : ''))
    .replace('{leaves}', () => pack.leaves)
    .replace('{carrier}', () => pack.carrier)
    .replace('{comes}', () => pack.comes)
    .replace('{why}', () => pack.why)
    .replace('{back}', () => repairBackWords(notice.params, locale))
}
