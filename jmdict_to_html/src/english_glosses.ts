import type { JMdictGloss as ExternalJMdictGloss } from "@scriptin/jmdict-simplified-types";
import { toGB, toUS } from "en-spelling";

/**
 * JMDict gloss accepted by the renderer's spelling filter.
 * Like `JMDictWord`, this alias avoids Deno documentation lint treating the npm type as private.
 * @internal
 */
export type JMdictGloss = ExternalJMdictGloss;

/** Removes redundant English spelling variants in parentheses and separate same-sense glosses. */
export function filterRedundantBritishEnglishGlosses(glosses: JMdictGloss[]): JMdictGloss[] {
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
  return glosses.filter((gloss) => gloss.lang !== "eng" || !redundant.has(gloss.text));
}

// Prefer a spelling shared by both dialects (ax → axe), otherwise the American
// spelling (colour → color). Only drop a variant if this spelling is present.
function preferredSpelling(text: string): string {
  return toUS(toGB(text));
}

function removeParentheticalVariants(text: string): string {
  let result = "";
  let lastIndex = 0;
  for (const match of text.matchAll(/ *\(([^()]*)\)/gu)) {
    result += text.slice(lastIndex, match.index);
    lastIndex = match.index + match[0].length;
    const variant = match[1];
    const preferred = preferredSpelling(variant);
    const start = result.length - preferred.length;
    // Match a complete adjacent word or phrase, not a suffix inside another word.
    // Explanatory lists and qualifiers must not be treated as spelling aliases.
    const redundant = /^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/u.test(variant) &&
      preferred !== variant && result.endsWith(preferred) &&
      (start === 0 || !/[\p{L}\p{M}\p{N}_'’-]/u.test(result[start - 1])) &&
      !/[\p{L}\p{M}\p{N}_]/u.test(text[lastIndex] ?? "");
    if (!redundant) {
      const items = variant.split(/,\s*/u);
      const redundantItems = redundantVariants(items);
      result += redundantItems.size === 0
        ? match[0]
        : match[0].replace(variant, () =>
          items.filter((item) => !redundantItems.has(item)).join(", "));
    }
  }
  return result + text.slice(lastIndex);
}

function redundantVariants(texts: string[]): Set<string> {
  const variants = new Set(texts);
  return new Set(texts.filter((text) => {
    const preferred = preferredSpelling(text);
    return preferred !== text && variants.has(preferred);
  }));
}
