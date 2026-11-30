# First-class functions regression harness

The recovered differential corpus compares diagnostics and results against the committed
`baseline.json`. Run it from the repository root with `npm run check:fns`. The input combines
compiler programs and editor cases, including named functions and namespace precedence.

Use `node tests/fns-nonreg/harnais.mjs diff /path/to/other-checkout` to compare another tree.
The `baseline` mode overwrites the checked-in baseline and is for intentional corpus updates.

`balayage-classe.mjs` surveys assertion patterns in the Flux tests. To compare two revisions
with the historical confrontation script, run
`node tests/fns-nonreg/confrontation-classe.mjs /path/to/current /path/to/previous`.
