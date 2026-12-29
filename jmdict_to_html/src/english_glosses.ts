import type { JMdictGloss as ExternalJMdictGloss } from "@scriptin/jmdict-simplified-types";
import { toGB, toUS } from "en-spelling";

/**
 * JMDict gloss accepted by the renderer's spelling filter.
 * Like `JMDictWord`, this alias avoids Deno documentation lint treating the npm type as private.
 * @internal
 */
export type JMdictGloss = ExternalJMdictGloss;

/** Removes redundant variants within a sense and converts English glosses to US spelling. */
export function normalizeEnglishGlosses(glosses: JMdictGloss[]): JMdictGloss[] {
  glosses = glosses.map((gloss) => {
    if (gloss.lang !== "eng") {
      return gloss;
    }
    const text = removeParentheticalVariants(gloss.text);
    return text === gloss.text ? gloss : { ...gloss, text };
  });
  const redundant = redundantVariants(
    glosses.filter((gloss) => gloss.lang === "eng").map((gloss) => gloss.text),
  );
  // Prefer an existing US gloss before converting the rest. Leave names like "Louvre" alone.
  return glosses.filter((gloss) => gloss.lang !== "eng" || !redundant.has(gloss.text))
    .map((gloss) => {
      if (gloss.lang !== "eng") {
        return gloss;
      }
      const text = toUS(gloss.text, { lowercaseOnly: true });
      return text === gloss.text ? gloss : { ...gloss, text };
    });
}

function redundantVariants(texts: string[]): Set<string> {
  const variants = new Set(texts);
  const redundant = new Set<string>();
  for (const text of variants) {
    const us = toUS(text);
    if (us !== text && variants.has(us)) {
      redundant.add(text);
    }
    // Both "axe" and "ax" are valid in the US. Only `toGB` distinguishes them.
    const gb = toGB(text);
    if (gb !== text && variants.has(gb)) {
      redundant.add(gb);
    }
  }
  return redundant;
}

function removeParentheticalVariants(text: string): string {
  let result = "";
  let lastIndex = 0;
  for (const match of text.matchAll(/ *\(([^()]*)\)/gu)) {
    result += text.slice(lastIndex, match.index);
    lastIndex = match.index + match[0].length;
    const variant = match[1];
    if (
      /^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/u.test(variant) &&
      !/[\p{L}\p{M}\p{N}_]/u.test(text[lastIndex] ?? "")
    ) {
      // Compare the same number of complete words immediately before the parentheses.
      const words = result.match(/[\p{L}\p{M}\p{N}_'’-]+/gu) ?? [];
      const previous = words.slice(-variant.split(" ").length).join(" ");
      if (result.endsWith(previous)) {
        const redundant = redundantVariants([previous, variant]);
        if (redundant.has(previous)) {
          result = result.slice(0, -previous.length) + variant;
          continue;
        }
        if (redundant.has(variant)) {
          continue;
        }
      }
    }
    const items = variant.split(/,\s*/u);
    const redundant = redundantVariants(items);
    result += redundant.size === 0
      ? match[0]
      : match[0].replace(variant, () => items.filter((item) => !redundant.has(item)).join(", "));
  }
  return result + text.slice(lastIndex);
}
