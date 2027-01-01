import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, relative } from "node:path";
import { decodedFragment, htmlImages, missingStageHeadings, pageAnchors } from "./wiki-check-lib.mjs";

const repositoryRoot = resolve(import.meta.dirname, "..");
const wikiRoot = resolve(repositoryRoot, "docs/wiki");
const requiredPages = [
  "Home.md",
  "01-About-Admitto.md",
  "03-Roles-and-Permissions.md",
  "04-First-Event-Checklist.md",
  "05-Create-an-Event.md",
  "06-Event-Overview-and-Settings.md",
  "08-Managing-Attendees.md",
  "09-Importing-Attendees.md",
  "10-Ticket-Types.md",
  "11-Custom-Attendee-Fields.md",
  "16-Requirements-and-Fulfilment.md",
  "17-Event-Items-and-Check-in-Behaviour.md",
  "18-QR-Tickets.md",
  "19-Pass-Statuses.md",
  "21-Email-Templates.md",
  "22-Advanced-Email-Templates.md",
  "23-Template-Variables.md",
  "24-Sending-Tickets-and-Delivery.md",
  "26-Email-Delivery-Statuses.md",
  "27-Operator-Quick-Start.md",
  "28-Scanning-Tickets-and-Results.md",
  "29-Manual-Lookup-and-Corrections.md",
  "30-Check-in-Connection-Problems.md",
  "07-Reports-and-Archiving.md",
  "31-Organisation-Administration.md",
  "32-Users-and-Roles-Administration.md",
  "33-Superadmin-Quick-Start.md",
  "34-Organisation-Settings.md",
  "36-Mail-Delivery-Administration.md",
  "37-Identity-and-SSO.md",
  "35-Logs-and-Audit.md",
  "42-Import-File-Reference.md",
  "41-Glossary.md",
  "46-Help-and-Troubleshooting.md",
  "47-Technical-Documentation.md",
  "40-Reference-and-Troubleshooting.md",
  "_Sidebar.md",
];
const metadataLabels = ["Audience", "Required role", "Feature status", "Last verified"];
const validStatuses = new Set(["Available", "Preview", "Planned", "Deprecated"]);
const statusIcons = { Available: "✅", Preview: "🧪", Planned: "🗺️", Deprecated: "🚫" };
const requiredSidebarSections = [
  "Start Here",
  "Event Management",
  "Registration and Attendees",
  "Event items and Fulfilment",
  "Tickets and Passes",
  "Communication",
  "Check-in Operations",
  "Organisation Administration",
  "System Administration",
  "Integrations",
  "Reference",
  "Help",
  "Technical Documentation",
];
const workflowPages = new Set([
  "05-Create-an-Event.md",
  "06-Event-Overview-and-Settings.md",
  "08-Managing-Attendees.md",
  "09-Importing-Attendees.md",
  "10-Ticket-Types.md",
  "11-Custom-Attendee-Fields.md",
  "17-Event-Items-and-Check-in-Behaviour.md",
  "18-QR-Tickets.md",
  "21-Email-Templates.md",
  "22-Advanced-Email-Templates.md",
  "24-Sending-Tickets-and-Delivery.md",
  "27-Operator-Quick-Start.md",
  "28-Scanning-Tickets-and-Results.md",
  "29-Manual-Lookup-and-Corrections.md",
  "30-Check-in-Connection-Problems.md",
  "07-Reports-and-Archiving.md",
  "31-Organisation-Administration.md",
  "32-Users-and-Roles-Administration.md",
  "33-Superadmin-Quick-Start.md",
  "34-Organisation-Settings.md",
  "36-Mail-Delivery-Administration.md",
  "37-Identity-and-SSO.md",
  "35-Logs-and-Audit.md",
]);

function fail(message) {
  console.error(`docs:check: ${message}`);
  process.exitCode = 1;
}

function allFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = resolve(directory, entry.name);
    return entry.isDirectory() ? allFiles(entryPath) : [entryPath];
  });
}

function* markdownLinks(text) {
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const labelStart = text.indexOf("[", searchFrom);
    if (labelStart === -1) return;

    const labelEnd = text.indexOf("]", labelStart + 1);
    const targetStart = labelEnd === -1 ? -1 : labelEnd + 1;
    if (targetStart === -1 || text[targetStart] !== "(") {
      searchFrom = labelStart + 1;
      continue;
    }

    const targetEnd = text.indexOf(")", targetStart + 1);
    if (targetEnd === -1) return;

    const contents = text.slice(targetStart + 1, targetEnd);
    const separator = [...contents].findIndex((character) => character.trim().length === 0);
    const target = separator === -1 ? contents : contents.slice(0, separator);
    yield {
      target,
      isImage: labelStart > 0 && text[labelStart - 1] === "!",
      alternativeText: text.slice(labelStart + 1, labelEnd),
    };
    searchFrom = targetEnd + 1;
  }
}

/** Parses just the page's own metadata byline - the first non-blank line after the "# Title"
 * line, formatted as "**Label:** value · **Label:** value · ...". Reading only that specific
 * line (not scanning the whole page) means a label mentioned elsewhere - an example, a code
 * block, prose - can never satisfy the metadata check in its place. */
function parseMetadataByline(text) {
  const rows = new Map();
  const lines = text.split("\n");
  let bylineLine;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === "") continue;
    bylineLine = lines[index];
    break;
  }
  if (!bylineLine) return rows;
  for (const segment of bylineLine.split("·")) {
    const trimmed = segment.trim();
    if (!trimmed.startsWith("**")) continue;
    const labelEnd = trimmed.indexOf(":**", 2);
    if (labelEnd === -1) continue;
    const label = trimmed.slice(2, labelEnd).trim();
    if (label) rows.set(label, trimmed.slice(labelEnd + 3).trim());
  }
  return rows;
}

const anchorCache = new Map();
function anchorsOf(path) {
  if (!anchorCache.has(path)) anchorCache.set(path, pageAnchors(readFileSync(path, "utf8")));
  return anchorCache.get(path);
}

function isEmailCharacter(character) {
  return (character >= "a" && character <= "z")
    || (character >= "A" && character <= "Z")
    || (character >= "0" && character <= "9")
    || "._%+-".includes(character);
}

function emailDomains(text) {
  const domains = [];
  for (let atIndex = text.indexOf("@"); atIndex !== -1; atIndex = text.indexOf("@", atIndex + 1)) {
    let localStart = atIndex;
    while (localStart > 0 && isEmailCharacter(text[localStart - 1])) localStart -= 1;
    let domainEnd = atIndex + 1;
    while (domainEnd < text.length && isEmailCharacter(text[domainEnd])) domainEnd += 1;

    const localPart = text.slice(localStart, atIndex);
    const domain = text.slice(atIndex + 1, domainEnd);
    const topLevelDomain = domain.slice(domain.lastIndexOf(".") + 1);
    if (localPart && domain.includes(".") && topLevelDomain.length >= 2) domains.push(domain);
  }
  return domains;
}

function localTargetForLink(target, isImage) {
  const withoutAnchor = target.split("#", 1)[0];
  if (!withoutAnchor || /^(?:https?:|mailto:|tel:|data:)/i.test(withoutAnchor)) return null;
  return resolve(wikiRoot, isImage || withoutAnchor.endsWith(".md") ? withoutAnchor : `${withoutAnchor}.md`);
}

if (!existsSync(wikiRoot) || !statSync(wikiRoot).isDirectory()) {
  fail("docs/wiki is missing.");
} else {
  const files = allFiles(wikiRoot);
  for (const page of requiredPages) {
    if (!existsSync(resolve(wikiRoot, page))) fail(`required page ${page} is missing.`);
  }

  for (const filePath of files.filter((path) => path.endsWith(".md"))) {
    const text = readFileSync(filePath, "utf8");
    const relativePath = relative(repositoryRoot, filePath);
    const fileName = relative(wikiRoot, filePath);
    if (filePath !== resolve(wikiRoot, "_Sidebar.md")) {
      if (!text.startsWith("# ")) fail(`${relativePath} is missing its page title.`);
      const metadataRows = parseMetadataByline(text);
      for (const label of metadataLabels) {
        if (!metadataRows.get(label)?.trim()) fail(`${relativePath} is missing ${label} metadata.`);
      }
      const statusValue = metadataRows.get("Feature status")?.trim() ?? "";
      const statusSpace = statusValue.indexOf(" ");
      const statusIcon = statusSpace === -1 ? "" : statusValue.slice(0, statusSpace);
      const status = statusSpace === -1 ? "" : statusValue.slice(statusSpace + 1).trim();
      if (!status || !validStatuses.has(status) || statusIcon !== statusIcons[status]) {
        fail(`${relativePath} has an invalid feature status.`);
      }
      if (workflowPages.has(fileName)) {
        for (const { icon, title } of missingStageHeadings(text)) {
          fail(`${relativePath} is missing the "${icon} ${title}" section.`);
        }
      }
    }

    for (const { target, isImage, alternativeText } of [...markdownLinks(text), ...htmlImages(text)]) {
      const localTarget = localTargetForLink(target, isImage);
      if (isImage && !target) fail(`${relativePath} has an image without a source.`);
      if (isImage && !alternativeText) fail(`${relativePath} has an image without alternative text.`);
      const fragmentStart = target.indexOf("#");
      const anchorPage = target.startsWith("#") ? filePath : localTarget;
      if (!isImage && fragmentStart !== -1 && anchorPage?.startsWith(wikiRoot) && existsSync(anchorPage)) {
        if (!anchorsOf(anchorPage).has(decodedFragment(target.slice(fragmentStart + 1)))) {
          fail(`${relativePath} links to a missing heading: ${target}`);
        }
      }
      if (!localTarget) continue;
      if (!localTarget.startsWith(wikiRoot)) {
        fail(`${relativePath} links outside docs/wiki: ${target}`);
      } else if (!existsSync(localTarget)) {
        fail(`${relativePath} links to missing file: ${target}`);
      }
    }

    for (const emailDomain of emailDomains(text)) {
      const domain = emailDomain.toLowerCase();
      if (!domain.startsWith("example.")) {
        fail(`${relativePath} contains a non-synthetic email address.`);
      }
    }
  }

  const sidebar = readFileSync(resolve(wikiRoot, "_Sidebar.md"), "utf8");
  for (const section of requiredSidebarSections) {
    if (!sidebar.includes(`**${section}**`)) fail(`_Sidebar.md is missing the ${section} section.`);
  }
  for (const page of requiredPages.filter((page) => page !== "_Sidebar.md")) {
    const slug = page.slice(0, -3);
    if (!sidebar.includes(`](${slug})`)) fail(`_Sidebar.md does not link to ${slug}.`);
  }
}

if (!process.exitCode) console.log("docs:check: Wiki source is valid.");
