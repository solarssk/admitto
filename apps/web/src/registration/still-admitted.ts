/**
 * The last look at the way in of a submission, under the locks of the write (`PlacementOptions.stillAdmitted`). What let
 * the request in was read before the challenge, the password hash and the locks: a method, password, provider or
 * restriction saved since, or a bot check switched on, must count before anything is stored.
 */
import type { Prisma } from "@admitto/db";
import { botProtectionApplies, getBotProtectionMode } from "./bot-protection-mode.js";
import type { ResolvedRegistration } from "./form-model.js";
import { proofSatisfies, restrictionOf } from "./sso-claim.js";
import type { GuestSsoIdentity } from "./sso-session.js";
import { resolveGuestSsoProvider } from "./sso-provider.js";

export interface Admission {
  open: Extract<ResolvedRegistration, { kind: "open" }>;
  /** Who signed in, for the company sign-in. */
  identity: GuestSsoIdentity | null;
  /** A bot challenge was passed by this request. */
  challenged: boolean;
}

/** The settings as they are now, their row held (FOR SHARE) so that a save waits until the write is done. */
async function readHeldSettings(tx: Prisma.TransactionClient, eventId: string) {
  await tx.$queryRaw`SELECT 1 FROM "EventRegistrationSettings" WHERE "event_id" = ${eventId} FOR SHARE`;
  return tx.eventRegistrationSettings.findUnique({
    where: { event_id: eventId },
    select: {
      access_methods: true,
      password_hash: true,
      sso_provider_id: true,
      sso_claim_name: true,
      sso_claim_values: true,
      bot_protection_enabled: true,
    },
  });
}

export function stillAdmittedAs({ open, identity, challenged }: Admission) {
  const { access, eventId } = open;
  return async (tx: Prisma.TransactionClient): Promise<boolean> => {
    const now = await readHeldSettings(tx, eventId);
    if (now?.access_methods.length !== 1 || now.access_methods[0] !== access.method) return false;
    if (access.method === "sso") {
      if (identity === null || now.sso_provider_id !== access.providerId) return false;
      if (!proofSatisfies(restrictionOf(now.sso_claim_name, now.sso_claim_values), identity.proof)) return false;
      return (await resolveGuestSsoProvider(tx, access.providerId)).state === "ready";
    }
    if (access.method === "password" && now.password_hash !== access.passwordHash) return false;
    return challenged || !botProtectionApplies(await getBotProtectionMode(tx), now.bot_protection_enabled);
  };
}
