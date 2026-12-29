# JMDict to HTML

Renders a `jmdict-simplified` entry as semantic HTML for Miwake cards.

```ts
import { renderEntry } from "jmdict_to_html";

const html = renderEntry(jmdictEntry);
```

HTML rendering uses the checked-in JMDict tag descriptions in the `data` package. When glosses in the same sense differ only in spelling, the renderer prefers the American spelling (`color` over `colour`). If both spellings are used in American English, it prefers the more distinctly American one (`ax` over `axe`). It doesn't rewrite standalone glosses.

Parenthetical spelling variants are omitted when they exactly repeat the immediately preceding word or phrase, such as `laborer (labourer)` or `imprisonment with hard labor (hard labour)`. Within comma-separated parenthetical lists, a variant is omitted only when the preferred spelling is another complete item: `orange (color, colour)` becomes `orange (color)`. Explanations such as `bright (colour)` are preserved.

Run the package tests with `deno test -P jmdict_to_html`. Update intentional HTML snapshot changes with `deno task --cwd jmdict_to_html test:update`.
