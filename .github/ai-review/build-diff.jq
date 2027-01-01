# Input: the JSON array from the "list pull request files" or "compare" API (.files).
# --argjson images '[...]' (optional): the screenshots that scripts/ai-review-images.mjs accepted.
# --argjson unchanged '[...]' (optional): the renamed files that script found to have the content of the
# old file. Without it (the backtest) no rename counts as unchanged.
# Output: the text the reviewer reads. Lockfiles are left out by exact file name (named on the first
# line); a file GitHub sends no patch for is marked UNAVAILABLE, except a rename that did not change the
# file (it has no patch because nothing changed, and must not make a docs move unreviewable) and an
# accepted screenshot, which gets a note instead. A rename is not trusted for its own "0 changes":
# GitHub counts no lines for a binary file, so only the content shows that it did not change. Nothing
# is excluded by directory or extension, because a PR could then hide any file from the reviewer by
# choosing its path.
($ARGS.named.images // []) as $images
| ($ARGS.named.unchanged // []) as $unchanged
| ([.[] | select(.filename | test("(^|/)(package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml)$")) | .filename]) as $skipped
| (if ($skipped | length) > 0
     then "EXCLUDED FROM THIS REVIEW (lockfiles; covered by dependency-review and Snyk): " + ($skipped | join(", ")) + "\n\n"
     else "" end),
  (.[] | select(.filename | test("(^|/)(package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml)$") | not)
    | "diff --git a/\(.previous_filename // .filename) b/\(.filename)\n"
      + (.patch // (if .status == "renamed" and (.filename as $name | any($unchanged[]; . == $name))
                    then "(renamed without content changes)"
                    elif (.filename as $name | any($images[]; . == $name))
                    then (if .status == "removed" then "(screenshot removed)"
                          else "(screenshot PNG: a script checked its format and size, nobody looked at the picture)" end)
                    else "UNAVAILABLE: GitHub returned no patch for this file (binary or too large); it could not be reviewed"
                    end))
      + "\n")
