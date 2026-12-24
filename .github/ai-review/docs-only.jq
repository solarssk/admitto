# Input: the JSON array from the "list pull request files" API.
# $images (--argjson images '[...]'): the screenshots that scripts/ai-review-images.mjs accepted.
# Output: true when the change is documentation only, so a path rule approves it and no model runs.
#
# A change is documentation-only when every file it touches (including the old name of a renamed file)
# is a Markdown file under docs/, CHANGELOG.md or an accepted screenshot. AGENTS.md and CLAUDE.md are
# excluded wherever they sit: they steer agents, so they are code, not documentation. Anything else,
# including .github/, makes it an ordinary change that gets a model review.
def doc: test("^(docs/.*\\.md|CHANGELOG\\.md)$") and (test("(^|/)(AGENTS|CLAUDE)\\.md$") | not);
def ok: doc or (. as $name | any($images[]; . == $name));
length > 0 and all(.[]; (.filename | ok) and ((.previous_filename // .filename) | ok))
