-- Details from the company account (v0.8): for each field of the guest form that can take its value from the sign-in, the claim an event
-- fills it from. Additive only: four nullable columns, so every row that exists keeps its meaning (no field is filled from the account)
-- and every reader and writer that does not know them keeps working.

-- AlterTable
ALTER TABLE "EventRegistrationSettings" ADD COLUMN     "sso_first_name_claim" TEXT,
ADD COLUMN     "sso_last_name_claim" TEXT,
ADD COLUMN     "sso_company_claim" TEXT,
ADD COLUMN     "sso_department_claim" TEXT;

-- A claim name is at most 100 characters, as the claim of the restriction of the company sign-in, and never empty.
ALTER TABLE "EventRegistrationSettings" ADD CONSTRAINT "EventRegistrationSettings_sso_field_claims_length_check"
  CHECK (
    ("sso_first_name_claim" IS NULL OR char_length("sso_first_name_claim") BETWEEN 1 AND 100)
    AND ("sso_last_name_claim" IS NULL OR char_length("sso_last_name_claim") BETWEEN 1 AND 100)
    AND ("sso_company_claim" IS NULL OR char_length("sso_company_claim") BETWEEN 1 AND 100)
    AND ("sso_department_claim" IS NULL OR char_length("sso_department_claim") BETWEEN 1 AND 100)
  );

-- The claims belong to the company sign-in: no row keeps one while its way in is another.
ALTER TABLE "EventRegistrationSettings" ADD CONSTRAINT "EventRegistrationSettings_sso_field_claims_check"
  CHECK (
    ("sso_first_name_claim" IS NULL AND "sso_last_name_claim" IS NULL AND "sso_company_claim" IS NULL AND "sso_department_claim" IS NULL)
    OR 'sso' = ANY("access_methods")
  );
