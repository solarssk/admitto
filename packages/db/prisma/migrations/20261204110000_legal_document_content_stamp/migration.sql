-- When the title or the HTML of a legal text last changed, apart from updated_at, which also moves when the text is
-- published or withdrawn. A draft is compared with this stamp, so publishing does not make it look out of date.
-- Additive for LegalDocument (existing rows start at their updated_at); a rename for the draft table, which keeps its rows.

ALTER TABLE "LegalDocument" ADD COLUMN "content_updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "LegalDocument" SET "content_updated_at" = "updated_at";

ALTER TABLE "LegalDocumentDraft" RENAME COLUMN "base_updated_at" TO "base_content_at";
