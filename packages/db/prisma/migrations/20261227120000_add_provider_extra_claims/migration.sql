-- Extra claims of an identity provider (v0.8, guest form details from the company account). Additive only: one column with a
-- default, so every row that exists keeps its meaning (no extra claims) and every reader and writer that does not know the column
-- keeps working.

-- AlterTable
ALTER TABLE "IdentityProvider" ADD COLUMN     "extra_claims" JSONB NOT NULL DEFAULT '[]';

-- A list, and a short one: the application refuses more than 20, and the database holds the same line.
ALTER TABLE "IdentityProvider" ADD CONSTRAINT "IdentityProvider_extra_claims_check"
  CHECK (jsonb_typeof("extra_claims") = 'array' AND jsonb_array_length("extra_claims") <= 20);
