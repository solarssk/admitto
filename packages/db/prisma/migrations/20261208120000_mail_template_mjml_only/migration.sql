-- Mail templates are written in MJML only (v0.8): the "html" format is withdrawn.
-- A template saved as "html" keeps its text: the body is wrapped in <mj-raw>, so it is valid MJML and opens in the
-- editor as it was. compiled_html_template is not touched, so mail that is queued or already sent does not change;
-- the wrapped body is compiled the next time someone saves the template.
UPDATE "MailTemplate"
SET "body_template" = '<mjml><mj-body><mj-section><mj-column><mj-raw>' || "body_template" || '</mj-raw></mj-column></mj-section></mj-body></mjml>'
WHERE "template_format" = 'html';
-- destructive-approved: after the UPDATE above no code reads the column any more (the editor, the API and the mail
-- queue use MJML only), so dropping it loses nothing an organiser could still use. Its CHECK constraint goes with it.
ALTER TABLE "MailTemplate" DROP COLUMN "template_format";
