-- A guest who sends the form again for an address that is registered already is mailed a short notice (issue 2139): the
-- queue gets a sixth template name. Only the CHECK is replaced, with the same names and one more; no row changes.
ALTER TABLE "RegistrationMail" DROP CONSTRAINT IF EXISTS "RegistrationMail_template_name_check";
ALTER TABLE "RegistrationMail" ADD CONSTRAINT "RegistrationMail_template_name_check"
  CHECK ("template_name" IN (
    'registration-confirm', 'registration-received', 'registration-waitlist', 'registration-rejected', 'registration-known', 'ticket'
  ));
