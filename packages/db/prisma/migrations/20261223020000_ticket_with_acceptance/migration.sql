-- An event may accept a guest with a mail that says so now and send the ticket later (issue 2141): a switch on the event's
-- registration settings (on = the ticket with the acceptance, as it always was, so no existing event changes) and a seventh
-- template name for the queue. The CHECK is replaced with the same names and one more; no row changes.
ALTER TABLE "EventRegistrationSettings" ADD COLUMN "ticket_with_acceptance" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "RegistrationMail" DROP CONSTRAINT IF EXISTS "RegistrationMail_template_name_check";
ALTER TABLE "RegistrationMail" ADD CONSTRAINT "RegistrationMail_template_name_check"
  CHECK ("template_name" IN (
    'registration-confirm', 'registration-received', 'registration-waitlist', 'registration-rejected', 'registration-known', 'registration-accepted', 'ticket'
  ));
