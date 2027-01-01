# Documentation and Wiki rules

Read when a change adds or edits a Markdown document, the Wiki, or a pull request body.

---

**Do not create new top-level `.md` documentation files in this repo.** The doc set is fixed:

- `README.md`, `CHANGELOG.md`, `SECURITY.md`, `VERSIONING.md`, `DATA-PROTECTION.md`, `THIRD-PARTY-NOTICES.md`, `AGENTS.md`, `CLAUDE.md`.
- Package-level `README.md` files.
- `standards/` (the rules for agents, see [standards/README.md](README.md)) and `docs/*` referenced from them.

If something does not fit an existing file, add a section to the closest one. Do not hardcode a "current milestone/version" callout in prose. Point to `CHANGELOG.md`'s `[Unreleased]` section or the open GitHub milestone, so this file cannot drift out of date.

**User Wiki documentation gate:** `docs/wiki/` is the sole, versioned source for the published GitHub Wiki. It is the deliberate exception to the fixed-document-set rule above.

- **When to update:** for every human- or AI-authored PR, assess whether a user-visible workflow, role, terminology, availability status, or recovery step changed. Update the relevant Wiki source page when it did; otherwise complete the `No Wiki update needed` declaration in the PR template with a specific reason.
- **How to update:** edit the source pages under `docs/wiki/`, then run `npm run docs:check`.
- **Page files:** name a page file `NN-Page-Name.md`, where `NN` is its two-digit number in the order of `docs/wiki/_Sidebar.md`. `Home.md` and `_Sidebar.md` keep their names. The sidebar link text starts with the number (`05 · Create an Event`), and the page title has none. To add a page, give it the next number, or move the pages after it with `git mv` and fix every link to them, also outside `docs/wiki/`.
- **Links to a heading:** use the anchor that GitHub makes from the heading. `npm run docs:check` checks it. An icon in front of a heading leaves a hyphen in front of the anchor (`#-steps`), and the icons ⚖️ and 🛠️ also leave an invisible character that a link writes as `%EF%B8%8F`.
- **Publishing:** do not edit the GitHub Wiki directly. The publish workflow replaces it from `docs/wiki/` after merge.
- **Content restrictions:** write user guidance in clear English, use only synthetic examples, and never publish customer names, personal data, environments, credentials, or unsupported operational workarounds.

**`docs:pr-check` (CI wiki-docs job) is not `docs:check`.** The job also runs `scripts/check-pr-docs-impact.mjs`, which requires the PR body to include the template's `## Documentation impact` section with **exactly one** checked line on its own line:

```
- [x] Wiki updated
- [ ] No Wiki update needed - <specific reason>
```

(em/en/hyphen dash accepted before `<specific reason>`.)

- A Checklist bullet that merely mentions "Wiki updated" does **not** pass.
- Keep the other option present and unchecked.
- If wiki files changed, the checked option must be `Wiki updated`; if none changed, it must be `No Wiki update needed` with a real reason.
- **Agents: this is a hard handoff gate** (same priority as local tests before push). See `.cursor/rules/wiki-docs-pr-gate.mdc`.
- Body-only fixes need a **new push** on the PR head (`gh run rerun` keeps the stale event body); stacked PRs each need their own correct checkbox.

For workflow pages, use the same reader-facing structure. Each stage is a `##` heading that starts with its icon, and `npm run docs:check` fails a workflow page that lacks one:

| Icon | Heading |
|---|---|
| 🎯 | `What this page helps you do` |
| ✅ | `Before you start` |
| 🪜 | `Steps` |
| 🎉 | `Expected result` |
| ⚖️ | `Important decisions` |
| 🔄 | `What changes after this action` |
| 🛠️ | `Common problems` |
| 🔗 | `Related pages` |

Reference and landing pages may use a structure that fits their purpose. Verify factual instructions against the current `main` UI and domain behaviour; the documentation check proves structural consistency, not product correctness.


### Readable text

People with a B1 to C1 level of English read these documents, and they have to want to. Write for them, not for a tool that can read anything.

- A docs page covers one topic and stays under about 400 lines; a pull request body stays under about 800 words. A paragraph or list item over 80 words and a table cell over 60 words are reported too. The checks only warn, so a longer text needs a reason, not a bypass.
- One idea per paragraph, three or four lines at most. A sentence that needs a second breath is two sentences.
- Parallel facts go in a list or a table. A table cell holds one short fact. If a paragraph or a table cell runs past about 80 words, split it, and move a long cell's explanation under the table.
- Steps are numbered. Each step is one action, and a command gets its own code block.
- Give the answer first (what to do, what it means), then the detail. Rare detail goes in a collapsed section or on another page.
- No comparisons with other products. Describe how the product works today. Leave out version markers ("v0.4.13+", "since v0.4", "before v0.4"), "previously", "no longer" and "now also" narratives, dated decision logs and the release plan ("planned for v1.0", "the first live event comes with"). History belongs in `CHANGELOG.md`, and the plan in the open milestone.
- When you reword a document, keep every fact: names, numbers, limits and warnings. Compare the old and the new text before you push, and list anything you removed on purpose in the pull request.

### Visual documentation

- Use tables to compare roles, statuses, fields, providers, or actions.
- Use Mermaid only to explain a lifecycle, decision path, scope, or relationship that is harder to understand in a short list.
- Give every Mermaid diagram a nearby text explanation; it must not be the only source of essential guidance.
- Use at most one main diagram per page. Keep labels short and never include personal data, secrets, ticket URLs, QR values, customer names, or internal environment details.
- Use GitHub alerts only for important, risky, or irreversible information. Keep to one or two per page.
- Use collapsed sections only for optional or advanced detail, never for required steps or warnings.

### Screenshots

- Take them from the current build with synthetic data only (invented names, `@example.com` addresses), and crop to what matters.
- Give every screenshot the same look: rounded corners (14 px), a thin edge line and a soft shadow, on a transparent background. Add no frame or background colour around it. Keep a transparent margin of about 20 px, so the shadow and the badges fit.
- Number the steps with badges in the ink colour `#1d273b` with a white ring, from `packages/ui/src/styles/tokens/colors.css`. Add no new hue. Do not use the brand blue `#066fd1` for badges: in the product it means an action.
- A badge carries the number of the step it points to. A page with no screen to show has no picture.
- Save a 2x PNG under about 200 KB as `docs/wiki/assets/<page>-<step>.png` (the page name without its number). Embed it as `<img src="assets/..." width="N" alt="...">`, where N is the width in pixels that the reader sees (at most 896). `npm run docs:check` fails a picture whose file is missing or that has no alt text.
- The AI review approves a pull request with a screenshot only when the file is a plain PNG within its limits (at most 200 KB, 1800 px wide, 6000 px tall, a lower case name). The limits and the check are in [ai-review.md](../docs/dev/ai-review.md#wiki-screenshots). A file outside them leaves the pull request without an approval.

### Checking the PR body before handoff

#### Stacked PRs

Each PR in a stack has its **own** body. Fixing #728 does not fix #729/#730. When rebasing a stack that touches Wiki, re-verify Documentation impact on **every** PR that includes `docs/wiki/` in its base…head diff.

#### Local sanity

```bash
# After drafting the body, confirm before handoff:
gh pr view <n> --json body --jq .body | rg -n 'Documentation impact|Wiki updated|No Wiki'
git diff --name-only <base>...HEAD | rg '^docs/wiki/' || true
```
