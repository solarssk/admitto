-- The footer of the guest pages and the contact line of the registration mails, chosen by the organisation (v0.8). Additive only: one column with a
-- default that says what the product did before (today's sentence, "Powered by Admitto" shown), so every row that exists keeps its behaviour and every
-- reader and writer that does not know the column keeps working.

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "guest_footer" JSONB NOT NULL DEFAULT '{"text": null, "powered_by": true}';

-- An object with a switch and a text (a string of up to 160 characters, or null for today's sentence): the application refuses anything else, and the
-- database holds the same line. A key that is missing reads as NULL, which a CHECK would let through, so each key is read with COALESCE.
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_guest_footer_check"
  CHECK (
    jsonb_typeof("guest_footer") = 'object'
    AND COALESCE(jsonb_typeof("guest_footer" -> 'powered_by'), '') = 'boolean'
    AND COALESCE(jsonb_typeof("guest_footer" -> 'text'), '') IN ('null', 'string')
    AND (jsonb_typeof("guest_footer" -> 'text') <> 'string' OR char_length("guest_footer" ->> 'text') <= 160)
  );
