-- The draft of a legal text that is being written (v0.8). Additive only: one new table, no change to an
-- existing one. Nothing reads a draft except the staff editor of the event, and /legal/* never does.

-- CreateTable
CREATE TABLE "LegalDocumentDraft" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "content_html" TEXT NOT NULL,
    "base_updated_at" TIMESTAMP(3),
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegalDocumentDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LegalDocumentDraft_event_id_kind_key_key" ON "LegalDocumentDraft"("event_id", "kind", "key");

-- AddForeignKey
ALTER TABLE "LegalDocumentDraft" ADD CONSTRAINT "LegalDocumentDraft_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The same closed set and key rules as LegalDocument (20261021130000_add_legal_document). Unlike a text, a
-- draft may have a blank title or body: it is not yet a text.
ALTER TABLE "LegalDocumentDraft" ADD CONSTRAINT "LegalDocumentDraft_kind_check"
  CHECK ("kind" IN ('privacy_notice', 'event_terms', 'consent'));

ALTER TABLE "LegalDocumentDraft" ADD CONSTRAINT "LegalDocumentDraft_key_iff_consent"
  CHECK (("kind" = 'consent') = ("key" <> ''));

ALTER TABLE "LegalDocumentDraft" ADD CONSTRAINT "LegalDocumentDraft_key_format"
  CHECK ("key" = '' OR "key" ~ '^[a-z0-9][a-z0-9_-]{0,39}$');
