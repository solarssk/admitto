import type { PrismaClient } from "@admitto/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALLOWED_PLACEHOLDERS,
  DEFAULT_BODY_MJML,
  DEFAULT_SAMPLE_VARS,
  DEFAULT_TEMPLATE_NAME,
  REVOKED_NOTICE_TEMPLATE_NAME,
  SYSTEM_TEMPLATE_FORBIDDEN_PLACEHOLDERS,
  SYSTEM_TEMPLATE_NAMES,
  UnknownBuiltinTemplateError,
  UnknownPlaceholdersError,
  URL_PLACEHOLDERS,
  REQUIRED_URL_PLACEHOLDERS,
  defaultTemplateLabel,
  disallowedPlaceholdersForTemplate,
  extractPlaceholderTokens,
  findMissingRequiredPlaceholders,
  getBuiltinTemplate,
  getBuiltinTemplateSource,
  holdsDeferredLinkPlaceholder,
  isReservedTemplateName,
  isSystemTemplateName,
  renderTemplate,
  requiredPlaceholdersForTemplate,
  resolveEventContactVars,
  resolveTemplateForEvent,
  setMailTemplate,
  systemTemplateLabel,
  validateTemplate,
} from "../src/index.js";
import { mjmlBody } from "./mjmlBody.js";

const EVENT = { id: "evt-1", organization_id: "org-1" };

function fakePrisma(rows: Record<string, { name: string }> = {}) {
  const findUnique = vi.fn(
    async ({ where }: { where: { scope_type_scope_id_name: { scope_type: string; name: string } } }) => {
      const key = where.scope_type_scope_id_name;
      const row = rows[`${key.scope_type}:${key.name}`];
      return row
        ? {
            id: `id-${key.scope_type}-${key.name}`,
            label: `Label ${key.name}`,
            subject_template: "S",
            compiled_html_template: "<p>C</p>",
          }
        : null;
    },
  );
  return { prisma: { mailTemplate: { findUnique } } as unknown as PrismaClient, findUnique };
}

describe("system template names", () => {
  it("are the six registration mails and the revoked notice, and ticket is not one of them", () => {
    expect([...SYSTEM_TEMPLATE_NAMES]).toEqual([
      "registration-confirm",
      "registration-received",
      "registration-waitlist",
      "registration-rejected",
      "registration-known",
      "registration-accepted",
      "ticket-revoked",
    ]);
    expect(REVOKED_NOTICE_TEMPLATE_NAME).toBe("ticket-revoked");
    expect(isSystemTemplateName("registration-received")).toBe(true);
    expect(isSystemTemplateName(DEFAULT_TEMPLATE_NAME)).toBe(false);
    expect(isSystemTemplateName("reminder")).toBe(false);
    expect(isSystemTemplateName("constructor")).toBe(false);
    expect(isSystemTemplateName("__proto__")).toBe(false);
  });

  it("have one picker label each, which is also the label of the built-in default and of a new row", () => {
    expect(SYSTEM_TEMPLATE_NAMES.map((name) => systemTemplateLabel(name))).toEqual([
      "Registration: confirm email",
      "Registration: received",
      "Registration: waiting list",
      "Registration: declined",
      "Registration: already registered",
      "Registration: accepted",
      "Ticket: revoked",
    ]);
    for (const name of SYSTEM_TEMPLATE_NAMES) {
      expect(getBuiltinTemplateSource(name).label, name).toBe(systemTemplateLabel(name));
      expect(defaultTemplateLabel(name), name).toBe(systemTemplateLabel(name));
    }
  });

  it("reserve ticket and every system name against a free template", () => {
    expect(isReservedTemplateName("ticket")).toBe(true);
    for (const name of SYSTEM_TEMPLATE_NAMES) expect(isReservedTemplateName(name)).toBe(true);
    expect(isReservedTemplateName("registration_received")).toBe(false);
  });

  it("forbid the ticket, QR, wallet and ticket type placeholders for system names only", () => {
    expect([...SYSTEM_TEMPLATE_FORBIDDEN_PLACEHOLDERS].sort()).toEqual([
      "apple_wallet_url",
      "download_page_url",
      "google_wallet_url",
      "qr_image_url",
      "ticket_type",
      "ticket_url",
    ]);
    expect(disallowedPlaceholdersForTemplate("registration-confirm")).toBe(SYSTEM_TEMPLATE_FORBIDDEN_PLACEHOLDERS);
    expect(disallowedPlaceholdersForTemplate("registration-waitlist").has("confirm_url")).toBe(true);
    expect(disallowedPlaceholdersForTemplate("registration-waitlist").has("contact_line")).toBe(false);
    // The revoked notice names no one, on top of what every system mail refuses: the sender renders the names empty.
    const revoked = disallowedPlaceholdersForTemplate(REVOKED_NOTICE_TEMPLATE_NAME);
    for (const token of [...SYSTEM_TEMPLATE_FORBIDDEN_PLACEHOLDERS, "confirm_url", "first_name", "last_name", "full_name"]) {
      expect(revoked.has(token), token).toBe(true);
    }
    expect(revoked.has("contact_line")).toBe(false);
    expect(disallowedPlaceholdersForTemplate("registration-accepted").has("first_name")).toBe(false);
    for (const name of ["ticket", "reminder"]) {
      const set = disallowedPlaceholdersForTemplate(name);
      for (const token of ["confirm_url", "contact_name", "contact_email", "contact_line"]) {
        expect(set.has(token)).toBe(true);
      }
    }
  });
});

describe("new placeholders", () => {
  it("are whitelisted, and only confirm_url is a (non-required) URL placeholder", () => {
    for (const name of ["confirm_url", "contact_name", "contact_email", "contact_line"]) {
      expect(ALLOWED_PLACEHOLDERS.has(name)).toBe(true);
    }
    expect(URL_PLACEHOLDERS.has("confirm_url")).toBe(true);
    expect(URL_PLACEHOLDERS.has("contact_email")).toBe(false);
    expect(REQUIRED_URL_PLACEHOLDERS.has("confirm_url")).toBe(false);
  });

  it("render with the sample vars", async () => {
    const template = await getBuiltinTemplate("registration-confirm");
    const out = renderTemplate(
      { subject: template.subjectTemplate, compiledHtml: template.compiledHtmlTemplate },
      DEFAULT_SAMPLE_VARS,
    );
    expect(out.html).toContain("https://tickets.example.com/r/sample-event/confirm/");
    expect(out.html).toContain("organizer@example.com");
  });
});

describe("built-in registry", () => {
  it("serves ticket by default, unchanged", async () => {
    const byDefault = await getBuiltinTemplate();
    expect(byDefault).toBe(await getBuiltinTemplate("ticket"));
    expect(getBuiltinTemplateSource("ticket").body).toBe(DEFAULT_BODY_MJML);
    expect(byDefault.compiledHtmlTemplate).toContain("{{ticket_url}}");
  });

  it("throws on a name it does not know, instead of falling back to the ticket mail", async () => {
    await expect(getBuiltinTemplate("nope")).rejects.toBeInstanceOf(UnknownBuiltinTemplateError);
    await expect(getBuiltinTemplate("constructor")).rejects.toBeInstanceOf(UnknownBuiltinTemplateError);
    expect(() => getBuiltinTemplateSource("__proto__")).toThrow(UnknownBuiltinTemplateError);
  });

  it.each([...SYSTEM_TEMPLATE_NAMES])("%s compiles, is valid and carries no ticket or wallet link", async (name) => {
    const source = getBuiltinTemplateSource(name);
    const forbidden = SYSTEM_TEMPLATE_FORBIDDEN_PLACEHOLDERS;
    expect(validateTemplate({ subject: source.subject, body: source.body }, undefined, forbidden)).toEqual([]);
    const tokens = [...extractPlaceholderTokens(source.subject), ...extractPlaceholderTokens(source.body)];
    expect(tokens.filter((t) => forbidden.has(t))).toEqual([]);
    expect(tokens).toEqual(expect.arrayContaining(["event_name", "contact_line"]));

    const compiled = await getBuiltinTemplate(name);
    expect(compiled.source).toBe("builtin");
    expect(compiled.compiledHtmlTemplate.toLowerCase()).toContain("<table");
    expect(defaultTemplateLabel(name)).toBe(source.label);
    const rendered = renderTemplate(
      { subject: compiled.subjectTemplate, compiledHtml: compiled.compiledHtmlTemplate },
      DEFAULT_SAMPLE_VARS,
    );
    expect(rendered.html).not.toMatch(/\{\{/);
  });

  it("greets no one by name, because a mail to an unconfirmed address is rendered without the guest's names", () => {
    for (const name of SYSTEM_TEMPLATE_NAMES) {
      const source = getBuiltinTemplateSource(name);
      const tokens = [...extractPlaceholderTokens(source.subject), ...extractPlaceholderTokens(source.body)];
      expect(tokens.filter((token) => ["first_name", "last_name", "full_name"].includes(token))).toEqual([]);
      expect(source.body).toContain("Hello,");
    }
  });

  it("tells whoever did not register to ignore the five mails that can reach an unconfirmed address", () => {
    for (const name of ["registration-confirm", "registration-received", "registration-waitlist", "registration-known", "registration-accepted"] as const) {
      expect(getBuiltinTemplateSource(name).body).toContain("you can ignore this email");
    }
    expect(getBuiltinTemplateSource("registration-rejected").body).not.toContain("you can ignore this email");
  });

  it("tells an accepted guest that the ticket comes later, and holds no ticket, link or name", () => {
    const { subject, body } = getBuiltinTemplateSource("registration-accepted");
    expect(subject).toBe("You are in for {{event_name}}");
    expect(body).toContain("accepted your registration");
    expect(body).toContain("We will email your ticket closer to the event.");
    const tokens = new Set([...extractPlaceholderTokens(subject), ...extractPlaceholderTokens(body)]);
    expect([...tokens].filter((token) => !["event_name", "event_date", "event_location", "contact_line"].includes(token))).toEqual([]);
    expect(body).not.toContain("href=");
  });

  it("tells the owner of a known address that it is registered, and holds no ticket, link, name or state", () => {
    // Anyone can make this mail go out by typing the address, so it says what any registered guest may be told and nothing more.
    const { subject, body } = getBuiltinTemplateSource("registration-known");
    expect(subject).toBe("You are registered for {{event_name}}");
    const tokens = new Set([...extractPlaceholderTokens(subject), ...extractPlaceholderTokens(body)]);
    expect([...tokens].filter((token) => !["event_name", "event_date", "event_location", "contact_line"].includes(token))).toEqual([]);
    expect(body).toContain("registered already");
    expect(body).not.toContain("href=");
    expect(body).not.toMatch(/waiting list|declined|rejected|cancelled|ticket_url|qr_image_url/i);
    // It promises neither a ticket that was sent nor an email about a decision: a ticket mail can fail, and staff may turn a guest down
    // without an email.
    expect(body).toContain("Your ticket, if you have one, is sent in a separate email.");
    expect(body).not.toMatch(/we will email|as soon as|we sent you|was sent|has been sent/i);
  });

  it("tells a guest the ticket was cancelled, and holds no name, ticket, link or reason", () => {
    // Staff choose to send it when they revoke a pass. It goes to an address that may be one nobody confirmed, so it names no one and
    // links nothing; the contact line of the skeleton says whom to write to.
    const { subject, body } = getBuiltinTemplateSource("ticket-revoked");
    expect(subject).toBe("Your ticket for {{event_name}} was cancelled");
    expect(body).toContain("The organizers cancelled your ticket for {{event_name}}. It does not work at the entrance any more.");
    expect(body).toContain("If you think this is a mistake, please contact the organizers.");
    const tokens = new Set([...extractPlaceholderTokens(subject), ...extractPlaceholderTokens(body)]);
    expect([...tokens].filter((token) => !["event_name", "event_date", "event_location", "contact_line"].includes(token))).toEqual([]);
    expect(body).not.toContain("href=");
    expect(validateTemplate({ subject, body }, undefined, disallowedPlaceholdersForTemplate("ticket-revoked"))).toEqual([]);
  });

  it("requires the confirmation link in the confirmation mail only, and every built-in mail meets its own requirement", () => {
    expect([...requiredPlaceholdersForTemplate("registration-confirm")]).toEqual(["confirm_url"]);
    for (const name of ["registration-received", "registration-waitlist", "registration-rejected", "registration-known", "registration-accepted", "ticket-revoked", "ticket", "reminder"]) {
      expect(requiredPlaceholdersForTemplate(name).size, name).toBe(0);
    }
    for (const name of SYSTEM_TEMPLATE_NAMES) {
      const { body } = getBuiltinTemplateSource(name);
      expect(findMissingRequiredPlaceholders("", body, requiredPlaceholdersForTemplate(name)), name).toEqual([]);
    }
  });

  it("puts the confirm button only in registration-confirm", () => {
    expect(getBuiltinTemplateSource("registration-confirm").body).toContain('href="{{confirm_url}}"');
    for (const name of SYSTEM_TEMPLATE_NAMES.filter((n) => n !== "registration-confirm")) {
      expect(getBuiltinTemplateSource(name).body).not.toContain("{{confirm_url}}");
    }
  });

  it("labels an unknown name by itself", () => {
    expect(defaultTemplateLabel("reminder")).toBe("reminder");
    expect(defaultTemplateLabel("ticket")).toBe("Ticket email");
  });
});

describe("resolveTemplateForEvent by name", () => {
  it("asks for ticket when no name is given (existing callers unchanged)", async () => {
    const { prisma, findUnique } = fakePrisma();
    const resolved = await resolveTemplateForEvent(EVENT, prisma);
    expect(resolved.source).toBe("builtin");
    expect(resolved.compiledHtmlTemplate).toContain("{{ticket_url}}");
    const names = findUnique.mock.calls.map(([arg]) => arg.where.scope_type_scope_id_name.name);
    expect(names).toEqual(["ticket", "ticket"]);
  });

  it("resolves a named template event row, then organization row, then built-in", async () => {
    const name = "registration-received";
    const a = fakePrisma({ [`event:${name}`]: { name }, [`organization:${name}`]: { name } });
    expect((await resolveTemplateForEvent(EVENT, a.prisma, name)).source).toBe("event");

    const b = fakePrisma({ [`organization:${name}`]: { name } });
    expect((await resolveTemplateForEvent(EVENT, b.prisma, name)).source).toBe("organization");

    const c = fakePrisma({ "event:ticket": { name: "ticket" } });
    const builtin = await resolveTemplateForEvent(EVENT, c.prisma, name);
    expect(builtin.source).toBe("builtin");
    expect(builtin.subjectTemplate).toBe(getBuiltinTemplateSource(name).subject);
  });

  it("throws for an unknown name with no row", async () => {
    const { prisma } = fakePrisma();
    await expect(resolveTemplateForEvent(EVENT, prisma, "nope")).rejects.toBeInstanceOf(
      UnknownBuiltinTemplateError,
    );
  });
});

describe("setMailTemplate on a system name", () => {
  const upsert = vi.fn(async () => undefined);
  const prisma = { mailTemplate: { upsert } } as unknown as PrismaClient;
  const scope = { scopeType: "organization", scopeId: "org-1", name: "registration-received" } as const;

  beforeEach(() => upsert.mockClear());

  it("refuses {{ticket_url}}", async () => {
    await expect(
      setMailTemplate(scope, { subject: "S", body: '<a href="{{ticket_url}}">x</a>' }, prisma),
    ).rejects.toBeInstanceOf(UnknownPlaceholdersError);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses confirm_url outside registration-confirm", async () => {
    await expect(
      setMailTemplate(scope, { subject: "S", body: '<a href="{{confirm_url}}">x</a>' }, prisma),
    ).rejects.toBeInstanceOf(UnknownPlaceholdersError);
    await expect(
      setMailTemplate({ ...scope, name: "ticket" }, { subject: "S", body: "{{contact_line}}" }, prisma),
    ).rejects.toBeInstanceOf(UnknownPlaceholdersError);
  });

  it("refuses the guest's name in the revoked notice, which is rendered without one", async () => {
    const revoked = { ...scope, name: "ticket-revoked" } as const;
    for (const token of ["first_name", "last_name", "full_name"]) {
      await expect(
        setMailTemplate(revoked, { subject: "S", body: mjmlBody(`<p>Hi {{${token}}}</p>`) }, prisma),
      ).rejects.toBeInstanceOf(UnknownPlaceholdersError);
    }
    expect(upsert).not.toHaveBeenCalled();
    await setMailTemplate(revoked, { subject: "S", body: mjmlBody("<p>{{event_name}} {{contact_line}}</p>") }, prisma);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("accepts the contact line and gives a new row its built-in label", async () => {
    await setMailTemplate(scope, { subject: "S", body: mjmlBody("<p>{{contact_line}}</p>") }, prisma);
    expect(upsert).toHaveBeenCalledTimes(1);
    const arg = upsert.mock.calls[0] as unknown as [{ create: { label: string } }];
    expect(arg[0].create.label).toBe("Registration: received");
  });

  it("still lets the ticket name use ticket_url", async () => {
    await setMailTemplate(
      { ...scope, name: "ticket" },
      { subject: "S", body: mjmlBody('<a href="{{ticket_url}}">x</a>') },
      prisma,
    );
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});

describe("holdsDeferredLinkPlaceholder", () => {
  it("is true when the subject or the body still holds a ticket or wallet link, kept literal in a stored message", () => {
    for (const name of ["ticket_url", "qr_image_url", "apple_wallet_url", "google_wallet_url"]) {
      expect(holdsDeferredLinkPlaceholder({ subject: "S", html: `<a href="{{${name}}}">x</a>` }), name).toBe(true);
      expect(holdsDeferredLinkPlaceholder({ subject: `S {{${name}}}`, html: "<p>x</p>" }), name).toBe(true);
    }
  });

  it("is false for a stored message with no such link, and when it is asked again (the shared expression keeps no state)", () => {
    const message = { subject: "Your ticket for {{event_name}} was cancelled", html: "<p>{{contact_line}} {{event_name}}</p>" };
    expect(holdsDeferredLinkPlaceholder(message)).toBe(false);
    expect(holdsDeferredLinkPlaceholder(message)).toBe(false);
    expect(holdsDeferredLinkPlaceholder({ subject: "", html: "" })).toBe(false);
    // The same text, asked again after a message that holds a link, is not affected by it.
    expect(holdsDeferredLinkPlaceholder({ subject: "S", html: "{{ticket_url}}" })).toBe(true);
    expect(holdsDeferredLinkPlaceholder(message)).toBe(false);
  });

  it("does not take a look-alike for a placeholder", () => {
    expect(holdsDeferredLinkPlaceholder({ subject: "{ticket_url} {{ticket_url }} {{TICKET_URL}}", html: "ticket_url" })).toBe(false);
  });

  it("holds for the built-in ticket mail and not for the revoked notice", async () => {
    const ticket = await getBuiltinTemplate("ticket");
    expect(holdsDeferredLinkPlaceholder({ subject: ticket.subjectTemplate, html: ticket.compiledHtmlTemplate })).toBe(true);
    const revoked = await getBuiltinTemplate("ticket-revoked");
    expect(holdsDeferredLinkPlaceholder({ subject: revoked.subjectTemplate, html: revoked.compiledHtmlTemplate })).toBe(false);
  });
});

describe("resolveEventContactVars", () => {
  /** `eventFooter`: what the event's settings hold (`undefined` is an event with no settings row). */
  function contactPrisma(contact: unknown, org: unknown, eventFooter?: unknown) {
    const findFirst = vi.fn(async () => contact);
    const findUnique = vi.fn(async () => ({
      organization: org,
      registration_settings: eventFooter === undefined ? null : { guest_footer: eventFooter },
    }));
    return {
      prisma: { eventContact: { findFirst }, event: { findUnique } } as unknown as PrismaClient,
      findFirst,
    };
  }

  it("takes the first event contact with an e-mail, in sort order", async () => {
    const { prisma, findFirst } = contactPrisma({ name: "Ann", email: "ann@example.com" }, null);
    expect(await resolveEventContactVars("evt-1", prisma)).toEqual({
      contact_name: "Ann",
      contact_email: "ann@example.com",
      contact_line: "Questions? Contact Ann at ann@example.com.",
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ event_id: "evt-1", email: { not: null } }),
        orderBy: [{ sort_order: "asc" }, { created_at: "asc" }, { id: "asc" }],
      }),
    );
  });

  it("falls back to the organization support contact, named or by organization name", async () => {
    const named = contactPrisma(null, { name: "Org", support_contact_name: "Help", support_contact_email: "h@example.com" });
    expect(await resolveEventContactVars("evt-1", named.prisma)).toEqual({
      contact_name: "Help",
      contact_email: "h@example.com",
      contact_line: "Questions? Contact Help at h@example.com.",
    });
    const unnamed = contactPrisma(null, { name: "Org", support_contact_name: null, support_contact_email: "h@example.com" });
    expect(await resolveEventContactVars("evt-1", unnamed.prisma)).toEqual({
      contact_name: "Org",
      contact_email: "h@example.com",
      contact_line: "Questions? Contact Org at h@example.com.",
    });
  });

  it("is empty when neither exists", async () => {
    const none = contactPrisma(null, { name: "Org", support_contact_name: null, support_contact_email: null });
    expect(await resolveEventContactVars("evt-1", none.prisma)).toEqual({ contact_name: "", contact_email: "", contact_line: "" });
  });

  describe("the footer the organisation chose", () => {
    const org = (guest_footer: unknown) => ({ name: "Nethervane Partners", support_contact_name: "Help", support_contact_email: "help@example.com", guest_footer });
    const line = async (guest_footer: unknown, contact: unknown = { name: "Ann", email: "ann@example.com" }, organization: unknown = org(guest_footer)) =>
      (await resolveEventContactVars("evt-1", contactPrisma(contact, organization).prisma)).contact_line;

    it("keeps today's sentence when it chose none, and for a footer written in another shape", async () => {
      expect(await line({ text: null, powered_by: true })).toBe("Questions? Contact Ann at ann@example.com.");
      expect(await line(undefined)).toBe("Questions? Contact Ann at ann@example.com.");
      expect(await line({ unexpected: true })).toBe("Questions? Contact Ann at ann@example.com.");
    });

    it("writes its own text with the variables filled in, the same text the guest page shows", async () => {
      expect(await line({ text: "Questions about parking? Write to {contact_email}.", powered_by: true })).toBe("Questions about parking? Write to ann@example.com.");
      expect(await line({ text: "{organisation}: ask {contact_name} at {contact_email}", powered_by: false })).toBe(
        "Nethervane Partners: ask Ann at ann@example.com",
      );
    });

    it("writes no line for an empty text, whatever the contact is", async () => {
      expect(await line({ text: "", powered_by: true })).toBe("");
    });

    it("drops the line when a variable it uses has no value, and keeps one that uses none", async () => {
      const noContact = org({ text: "Write to {contact_email}.", powered_by: true });
      expect(await line(noContact.guest_footer, null, { ...noContact, support_contact_email: null })).toBe("");
      expect(await line({ text: "{organisation} welcomes you.", powered_by: true }, null, { ...org({ text: "{organisation} welcomes you.", powered_by: true }), support_contact_email: null })).toBe(
        "Nethervane Partners welcomes you.",
      );
    });

    it("reads the footer of the organisation of the event, from the one query for it", async () => {
      const { prisma } = contactPrisma({ name: "Ann", email: "ann@example.com" }, org({ text: null, powered_by: true }));
      await resolveEventContactVars("evt-1", prisma);
      const findUnique = (prisma as unknown as { event: { findUnique: ReturnType<typeof vi.fn> } }).event.findUnique;
      expect(findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "evt-1" },
          select: { organization: { select: expect.objectContaining({ guest_footer: true, name: true }) }, registration_settings: { select: { guest_footer: true } } },
        }),
      );
    });
  });

  describe("the footer the event wrote itself", () => {
    const ORG = { name: "Nethervane Partners", support_contact_name: "Help", support_contact_email: "help@example.com", guest_footer: { text: "Write to the organisation.", powered_by: true } };
    const ANN = { name: "Ann", email: "ann@example.com" };
    const line = async (eventFooter: unknown, contact: unknown = ANN, organization: unknown = ORG) =>
      (await resolveEventContactVars("evt-1", contactPrisma(contact, organization, eventFooter).prisma)).contact_line;

    it("writes the text of the event, with the variables filled in, and not the organisation's", async () => {
      expect(await line({ text: "Questions about parking? Write to {contact_email}.", powered_by: false })).toBe("Questions about parking? Write to ann@example.com.");
    });

    it("follows the organisation's footer while the event wrote none, with a settings row that says NULL and with no row at all", async () => {
      expect(await line(null)).toBe("Write to the organisation.");
      expect(await line(undefined)).toBe("Write to the organisation.");
    });

    it("writes today's sentence when the event chose it, whatever the organisation wrote", async () => {
      expect(await line({ text: null, powered_by: true })).toBe("Questions? Contact Ann at ann@example.com.");
    });

    it("writes no line for an event that chose none, even when the organisation has one", async () => {
      expect(await line({ text: "", powered_by: true })).toBe("");
    });

    it("fills a variable of the event's text from the support contact of the organisation when the event has no contact, and drops the line when there is none", async () => {
      expect(await line({ text: "Ask {contact_name}: {contact_email}", powered_by: true }, null)).toBe("Ask Help: help@example.com");
      expect(await line({ text: "Ask {contact_name}: {contact_email}", powered_by: true }, null, { ...ORG, support_contact_email: null })).toBe("");
    });
  });
});
