import type { IdentityProvider, Prisma, PrismaClient } from "@admitto/db";
import { parseSsoExtraClaims, type SsoExtraClaim } from "@admitto/shared";
import { encryptClientSecret, hasClientSecret } from "./provider-secret.js";
import { PROVIDER_TYPE_OIDC } from "./constants.js";
import { normalizeSsoLoginButtonLabelInput } from "./login-button-label.js";
import { fetchOidcDiscovery, normalizeIssuerInput } from "./discovery.js";
import { assertSafeOidcFetchUrl } from "./safe-url.js";

/** Admin form / API payload for creating or updating an OIDC identity provider. */
export interface IdentityProviderInput {
  display_name: string;
  issuer: string;
  client_id: string;
  client_secret?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  jwks_uri?: string;
  userinfo_endpoint?: string;
  /** Discovery-only - no admin form field sets this directly, see resolveEndpoints.
   * Tri-state: undefined preserves whatever is already stored (the normal save path never
   * touches this field at all); explicit null clears it (post-discovery, when the provider no
   * longer advertises one - see updateIdentityProvider/updateIdentityProviderWithMappings). */
  end_session_endpoint?: string | null;
  claim_email?: string;
  claim_name?: string;
  claim_groups?: string;
  claim_given_name?: string;
  claim_family_name?: string;
  claim_phone?: string;
  /** The extra claims forms may fill a field from (see `SsoExtraClaim`). The caller has judged them with
   * `ssoExtraClaimProblems`. Undefined keeps what is stored (every caller that does not edit them); a list replaces it. */
  extra_claims?: SsoExtraClaim[];
  enabled?: boolean;
  provider_type?: string;
  login_button_label?: string | null;
}

/** Serializable provider fields for admin HTML forms (secrets as boolean flags only). */
export interface IdentityProviderFormView {
  id: string;
  provider_type: string;
  display_name: string;
  issuer: string;
  client_id: string;
  has_client_secret: boolean;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint: string | null;
  claim_email: string;
  claim_name: string;
  claim_groups: string;
  claim_given_name: string;
  claim_family_name: string;
  claim_phone: string;
  extra_claims: SsoExtraClaim[];
  enabled: boolean;
  login_button_label: string | null;
}

/** Map a DB provider row to admin form view (no decrypted secrets). */
export function toProviderFormView(provider: IdentityProvider): IdentityProviderFormView {
  return {
    id: provider.id,
    provider_type: provider.provider_type,
    display_name: provider.display_name,
    issuer: provider.issuer,
    client_id: provider.client_id,
    has_client_secret: hasClientSecret(provider.client_secret_enc),
    authorization_endpoint: provider.authorization_endpoint,
    token_endpoint: provider.token_endpoint,
    jwks_uri: provider.jwks_uri,
    userinfo_endpoint: provider.userinfo_endpoint,
    claim_email: provider.claim_email,
    claim_name: provider.claim_name,
    claim_groups: provider.claim_groups,
    claim_given_name: provider.claim_given_name,
    claim_family_name: provider.claim_family_name,
    claim_phone: provider.claim_phone,
    extra_claims: parseSsoExtraClaims(provider.extra_claims),
    enabled: provider.enabled,
    login_button_label: provider.login_button_label,
  };
}

/** List enabled OIDC providers for the login SSO picker. */
export function findEnabledOidcProviders(
  prisma: PrismaClient | Prisma.TransactionClient,
): Promise<IdentityProvider[]> {
  return prisma.identityProvider.findMany({
    where: { enabled: true, provider_type: PROVIDER_TYPE_OIDC },
    orderBy: { display_name: "asc" },
  });
}

/** Load one OIDC provider by id, or null when missing or not OIDC type. */
export function findOidcProviderById(
  prisma: PrismaClient | Prisma.TransactionClient,
  id: string,
): Promise<IdentityProvider | null> {
  return prisma.identityProvider.findFirst({
    where: { id, provider_type: PROVIDER_TYPE_OIDC },
  });
}

/** List all OIDC providers for superadmin configuration UI. */
export function listOidcProviders(
  prisma: PrismaClient | Prisma.TransactionClient,
): Promise<IdentityProvider[]> {
  return prisma.identityProvider.findMany({
    where: { provider_type: PROVIDER_TYPE_OIDC },
    orderBy: { display_name: "asc" },
  });
}

/** Fetch or validate OIDC endpoints from input; may call discovery HTTP when endpoints are omitted. */
async function resolveEndpoints(input: IdentityProviderInput): Promise<ResolvedEndpoints> {
  // Also strips an accidentally-pasted /.well-known/openid-configuration suffix - see
  // normalizeIssuerInput. Endpoints given explicitly below skip discovery entirely, so this is
  // the only place that would otherwise save an issuer no token's `iss` claim will ever match.
  const normalizedIssuer = normalizeIssuerInput(input.issuer);
  assertSafeOidcFetchUrl(normalizedIssuer);
  if (input.authorization_endpoint && input.token_endpoint && input.jwks_uri) {
    assertSafeOidcFetchUrl(input.authorization_endpoint);
    assertSafeOidcFetchUrl(input.token_endpoint);
    assertSafeOidcFetchUrl(input.jwks_uri);
    if (input.userinfo_endpoint) assertSafeOidcFetchUrl(input.userinfo_endpoint);
    if (input.end_session_endpoint) assertSafeOidcFetchUrl(input.end_session_endpoint);
    return {
      issuer: normalizedIssuer,
      authorization_endpoint: input.authorization_endpoint,
      token_endpoint: input.token_endpoint,
      jwks_uri: input.jwks_uri,
      userinfo_endpoint: input.userinfo_endpoint ?? null,
      end_session_endpoint: input.end_session_endpoint ?? null,
    };
  }
  // discovery.issuer (the value the IdP's own document reports) is used below, not
  // normalizedIssuer - it's the authoritative bare issuer regardless of what was pasted here.
  const discovery = await fetchOidcDiscovery(input.issuer);
  const endpoints = {
    issuer: discovery.issuer,
    authorization_endpoint: input.authorization_endpoint ?? discovery.authorization_endpoint,
    token_endpoint: input.token_endpoint ?? discovery.token_endpoint,
    jwks_uri: input.jwks_uri ?? discovery.jwks_uri,
    userinfo_endpoint: input.userinfo_endpoint ?? discovery.userinfo_endpoint ?? null,
    end_session_endpoint: input.end_session_endpoint ?? discovery.end_session_endpoint ?? null,
  };
  assertSafeOidcFetchUrl(endpoints.authorization_endpoint);
  assertSafeOidcFetchUrl(endpoints.token_endpoint);
  assertSafeOidcFetchUrl(endpoints.jwks_uri);
  if (endpoints.userinfo_endpoint) assertSafeOidcFetchUrl(endpoints.userinfo_endpoint);
  if (endpoints.end_session_endpoint) assertSafeOidcFetchUrl(endpoints.end_session_endpoint);
  return endpoints;
}

/** OIDC endpoints resolved from discovery or explicit admin input. */
export interface ResolvedEndpoints {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint: string | null;
  end_session_endpoint: string | null;
}

/** Create provider record from pre-resolved endpoints (no outbound HTTP). */
export function createIdentityProviderWithEndpoints(
  prisma: PrismaClient | Prisma.TransactionClient,
  input: IdentityProviderInput,
  endpoints: ResolvedEndpoints,
): Promise<IdentityProvider> {
  return prisma.identityProvider.create({
    data: {
      provider_type: input.provider_type ?? PROVIDER_TYPE_OIDC,
      display_name: input.display_name,
      issuer: endpoints.issuer,
      client_id: input.client_id,
      client_secret_enc: input.client_secret ? encryptClientSecret(input.client_secret) : null,
      authorization_endpoint: endpoints.authorization_endpoint,
      token_endpoint: endpoints.token_endpoint,
      jwks_uri: endpoints.jwks_uri,
      userinfo_endpoint: endpoints.userinfo_endpoint,
      end_session_endpoint: endpoints.end_session_endpoint,
      claim_email: input.claim_email ?? "email",
      claim_name: input.claim_name ?? "name",
      claim_groups: input.claim_groups ?? "groups",
      claim_given_name: input.claim_given_name ?? "given_name",
      claim_family_name: input.claim_family_name ?? "family_name",
      claim_phone: input.claim_phone ?? "phone_number",
      extra_claims: input.extra_claims ?? [],
      enabled: input.enabled ?? false,
      login_button_label:
        input.login_button_label === undefined
          ? null
          : normalizeSsoLoginButtonLabelInput(input.login_button_label ?? undefined),
    },
  });
}

/** Create provider; encrypts client_secret when supplied. */
export async function createIdentityProvider(
  prisma: PrismaClient | Prisma.TransactionClient,
  input: IdentityProviderInput,
): Promise<IdentityProvider> {
  const endpoints = await resolveEndpoints(input);
  return createIdentityProviderWithEndpoints(prisma, input, endpoints);
}

/** Update provider record from pre-resolved endpoints (no outbound HTTP). */
export function updateIdentityProviderWithEndpoints(
  prisma: PrismaClient | Prisma.TransactionClient,
  id: string,
  input: IdentityProviderInput,
  endpoints: ResolvedEndpoints,
  existing: IdentityProvider,
): Promise<IdentityProvider> {
  return prisma.identityProvider.update({
    where: { id },
    data: {
      display_name: input.display_name,
      issuer: endpoints.issuer,
      client_id: input.client_id,
      ...(input.client_secret !== undefined && input.client_secret !== ""
        ? { client_secret_enc: encryptClientSecret(input.client_secret) }
        : {}),
      authorization_endpoint: endpoints.authorization_endpoint,
      token_endpoint: endpoints.token_endpoint,
      jwks_uri: endpoints.jwks_uri,
      userinfo_endpoint: endpoints.userinfo_endpoint,
      end_session_endpoint: endpoints.end_session_endpoint,
      claim_email: input.claim_email ?? existing.claim_email,
      claim_name: input.claim_name ?? existing.claim_name,
      claim_groups: input.claim_groups ?? existing.claim_groups,
      claim_given_name: input.claim_given_name ?? existing.claim_given_name,
      claim_family_name: input.claim_family_name ?? existing.claim_family_name,
      claim_phone: input.claim_phone ?? existing.claim_phone,
      ...(input.extra_claims === undefined ? {} : { extra_claims: input.extra_claims }),
      enabled: input.enabled ?? existing.enabled,
      login_button_label:
        input.login_button_label === undefined
          ? existing.login_button_label
          : normalizeSsoLoginButtonLabelInput(input.login_button_label ?? undefined),
    },
  });
}

/**
 * Explicit null must win over existing (a caller - handleApiDiscoverProvider - that just re-ran
 * discovery and found no endpoint), not fall through to it like `??` would: only true omission
 * (undefined, every other caller) means "preserve whatever is already stored." Shared by
 * updateIdentityProvider and updateIdentityProviderWithMappings (SonarCloud duplication).
 */
function resolveEndSessionEndpointOnUpdate(
  input: Pick<IdentityProviderInput, "end_session_endpoint">,
  existing: Pick<IdentityProvider, "end_session_endpoint">,
): string | null | undefined {
  return input.end_session_endpoint === undefined
    ? existing.end_session_endpoint ?? undefined
    : input.end_session_endpoint;
}

/** Shared by updateIdentityProvider and updateIdentityProviderWithMappings (SonarCloud duplication). */
async function resolveExistingAndEndpoints(
  prisma: PrismaClient | Prisma.TransactionClient,
  id: string,
  input: IdentityProviderInput,
): Promise<{ existing: IdentityProvider; endpoints: ResolvedEndpoints }> {
  const existing = await prisma.identityProvider.findUniqueOrThrow({ where: { id } });
  const endpoints = await resolveEndpoints({
    ...input,
    issuer: input.issuer || existing.issuer,
    authorization_endpoint: input.authorization_endpoint ?? existing.authorization_endpoint,
    token_endpoint: input.token_endpoint ?? existing.token_endpoint,
    jwks_uri: input.jwks_uri ?? existing.jwks_uri,
    userinfo_endpoint: input.userinfo_endpoint ?? existing.userinfo_endpoint ?? undefined,
    end_session_endpoint: resolveEndSessionEndpointOnUpdate(input, existing),
  });
  return { existing, endpoints };
}

/**
 * Update provider — omitted client_secret leaves existing encrypted value unchanged (mailer pattern).
 */
export async function updateIdentityProvider(
  prisma: PrismaClient | Prisma.TransactionClient,
  id: string,
  input: IdentityProviderInput,
): Promise<IdentityProvider> {
  const { existing, endpoints } = await resolveExistingAndEndpoints(prisma, id, input);
  return updateIdentityProviderWithEndpoints(prisma, id, input, endpoints, existing);
}

export { testOidcConnection } from "./discovery.js";

/** Build the registered OAuth redirect URI for a provider on this Admitto base URL. */
export function buildOidcRedirectUri(baseUrl: string, providerId: string): string {
  const base = baseUrl.replace(/\/$/, "");
  return `${base}/api/auth/oidc/${providerId}/callback`;
}

/** Build the IdP authorization URL with PKCE S256 and OpenID scopes. */
export function buildOidcAuthorizeUrl(
  provider: IdentityProvider,
  params: {
    redirectUri: string;
    state: string;
    nonce: string;
    codeChallenge: string;
  },
): string {
  const url = new URL(provider.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", provider.client_id);
  url.searchParams.set("redirect_uri", params.redirectUri);
  // Deliberately not requesting "phone": an unconfigured/unconsented optional scope can make
  // some IdPs reject the whole authorization request (invalid_scope), turning phone-claim sync
  // into an SSO outage for every existing provider. claim_phone still reads whatever the token
  // already contains under the scopes below - phone sync just stays inactive for IdPs that only
  // expose phone_number behind their own "phone" scope.
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", params.state);
  url.searchParams.set("nonce", params.nonce);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/** One group→role rule row from the admin provider mappings form. */
export interface GroupRoleMappingInput {
  group: string;
  role: string;
  scope_type: string;
  scope_id?: string | null;
}

const ALLOWED_MAPPING_ROLES = new Set(["superadmin", "admin", "operator"]);
const ALLOWED_MAPPING_SCOPE_TYPES = new Set(["instance", "organization", "event"]);

/** The only scope each role can hold - same pairing the admin SPA's mapping repeater derives
 * scope from (identityProviderValidation.ts's scopeForRole) and UserEditModal.tsx's direct role
 * grants already enforce; kept here too since this function is the actual write-time gate. */
const MAPPING_ROLE_SCOPE: Record<string, string> = {
  superadmin: "instance",
  admin: "organization",
  operator: "event",
};

/** Reject mapping rows that would fail RoleAssignment CHECK constraints at login time. */
export function validateGroupRoleMappingInput(mapping: GroupRoleMappingInput): void {
  const group = mapping.group.trim();
  if (!group) {
    throw new Error("group is required for each mapping row");
  }
  if (!ALLOWED_MAPPING_ROLES.has(mapping.role)) {
    throw new Error(
      `Invalid role "${mapping.role}"; must be one of: superadmin, admin, operator`,
    );
  }
  if (!ALLOWED_MAPPING_SCOPE_TYPES.has(mapping.scope_type)) {
    throw new Error(
      `Invalid scope_type "${mapping.scope_type}"; must be one of: instance, organization, event`,
    );
  }
  if (mapping.scope_type !== MAPPING_ROLE_SCOPE[mapping.role]) {
    throw new Error(
      `Invalid scope_type "${mapping.scope_type}" for role "${mapping.role}"; ${mapping.role} mappings must use ${MAPPING_ROLE_SCOPE[mapping.role]} scope`,
    );
  }
  mappingStorageScopeId(mapping.scope_type, mapping.scope_id);
}

/** Map instance scope to empty storage key; require non-empty scope_id for org/event. */
function mappingStorageScopeId(scopeType: string, scopeId?: string | null): string {
  if (scopeType === "instance") return "";
  const trimmed = scopeId?.trim();
  if (!trimmed) {
    throw new Error(`scope_id is required for scope_type ${scopeType}`);
  }
  return trimmed;
}

/** Replace all group→role mapping rows for one provider (validated, atomic at caller). */
export async function replaceProviderGroupMappings(
  prisma: PrismaClient | Prisma.TransactionClient,
  providerId: string,
  mappings: GroupRoleMappingInput[],
): Promise<void> {
  await prisma.oidcGroupRoleMapping.deleteMany({ where: { provider_id: providerId } });
  if (mappings.length === 0) return;
  for (const mapping of mappings) {
    validateGroupRoleMappingInput(mapping);
  }
  await prisma.oidcGroupRoleMapping.createMany({
    data: mappings.map((m) => ({
      provider_id: providerId,
      group: m.group,
      role: m.role,
      scope_type: m.scope_type,
      scope_id: mappingStorageScopeId(m.scope_type, m.scope_id),
    })),
  });
}

/** Create provider and group mappings; discovery HTTP runs before the DB transaction. */
export async function createIdentityProviderWithMappings(
  prisma: PrismaClient,
  input: IdentityProviderInput,
  mappings: GroupRoleMappingInput[],
): Promise<IdentityProvider> {
  const endpoints = await resolveEndpoints(input);
  return prisma.$transaction(async (tx) => {
    const provider = await createIdentityProviderWithEndpoints(tx, input, endpoints);
    await replaceProviderGroupMappings(tx, provider.id, mappings);
    return provider;
  });
}

/** Update provider and group mappings; discovery HTTP runs before the DB transaction. */
export async function updateIdentityProviderWithMappings(
  prisma: PrismaClient,
  id: string,
  input: IdentityProviderInput,
  mappings: GroupRoleMappingInput[],
): Promise<IdentityProvider> {
  const { existing, endpoints } = await resolveExistingAndEndpoints(prisma, id, input);
  return prisma.$transaction(async (tx) => {
    const provider = await updateIdentityProviderWithEndpoints(tx, id, input, endpoints, existing);
    await replaceProviderGroupMappings(tx, provider.id, mappings);
    return provider;
  });
}

/** List group→role mapping rows configured for one OIDC provider. */
export function listProviderGroupMappings(
  prisma: PrismaClient | Prisma.TransactionClient,
  providerId: string,
) {
  return prisma.oidcGroupRoleMapping.findMany({
    where: { provider_id: providerId },
    orderBy: { group: "asc" },
  });
}
