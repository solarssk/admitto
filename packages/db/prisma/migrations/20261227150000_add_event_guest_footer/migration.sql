-- The footer of the guest pages and the contact line of the registration mails of ONE event (v0.8): the event's own, or NULL for the organisation's
-- (Organization.guest_footer). Additive only: one nullable column with no default, so every event that exists keeps following its organisation and
-- every reader and writer that does not know the column keeps working.

-- AlterTable
ALTER TABLE "EventRegistrationSettings" ADD COLUMN     "guest_footer" JSONB;

-- NULL, or the same shape as the organisation's footer (Organization_guest_footer_check): an object with a switch and a text (a string of up to 160
-- characters, or null for today's sentence). A JSON null is not the same as NULL and is refused. A key that is missing reads as NULL, which a CHECK
-- would let through, so each key is read with COALESCE.
ALTER TABLE "EventRegistrationSettings" ADD CONSTRAINT "EventRegistrationSettings_guest_footer_check"
  CHECK (
    "guest_footer" IS NULL
    OR (
      jsonb_typeof("guest_footer") = 'object'
      AND COALESCE(jsonb_typeof("guest_footer" -> 'powered_by'), '') = 'boolean'
      AND COALESCE(jsonb_typeof("guest_footer" -> 'text'), '') IN ('null', 'string')
      AND (jsonb_typeof("guest_footer" -> 'text') <> 'string' OR char_length("guest_footer" ->> 'text') <= 160)
    )
  );
