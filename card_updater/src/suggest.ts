/**
 * AI re-targeting suggestions for cards whose targeted senses may have changed.
 *
 * Sense selection and source-grounded hint generation use the shared focused operations.
 * Confidence is derived deterministically by comparing the generated selection against the
 * structural sense alignment.
 */

import { DOMParser, Node, type Text } from "@b-fuze/deno-dom";
import {
  generateSourceGroundedHint,
  type GenerationCache,
  type GenerationResult,
  type ModelId,
  selectSensesForCard,
} from "card_field_generation";
import {
  compatibleSenseNumbersForJMDictUsage,
  jmdictAlternativesForCardFront,
  jmdictUsagesForSpelling,
} from "card_creator/jmdict";
import { formatKey } from "card_model/keys";
import { ankiFuriganaToSurface, resolveMarkedContextTarget } from "card_resolution";
import type { JMDictWord } from "data";
import type { AnalyzedCard } from "./analyze.ts";
import { splitAffixNotation } from "./affix_notation.ts";

export type SuggestionConfidence = "high" | "medium";

export interface Suggestion {
  /** 1-indexed senses selected for the card in the new entry; empty means all senses belong. */
  senses: number[];
  /** The canonical AI-generated hint (may differ from the card's current hint). */
  aiHint: string | null;
  /**
   * The hint the review UI should default to. Existing hints are never overwritten by
   * default; the AI hint is offered as an alternative.
   */
  defaultHint: string | null;
  confidence: SuggestionConfidence;
  /** Deterministic explanation of how the suggestion relates to the entry changes. */
  explanation: string;
  /** Actual model-and-effort identities used by the focused operation(s). */
  modelConfigurationIds: string[];
  fromCache: boolean;
}

/** Preserves stored HTML and target marks while removing front-side Anki furigana. */
export function contextForPrompt(fullContext: string): string {
  const document = new DOMParser().parseFromString(fullContext.trim(), "text/html");
  const visit = (node: Node): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        (child as Text).data = ankiFuriganaToSurface(child.textContent);
      } else {
        visit(child);
      }
    }
  };
  visit(document.body);
  return document.body.innerHTML;
}

export async function suggestForCard(
  card: AnalyzedCard,
  {
    sameSpellingEntries,
    modelId,
    generationCache,
    force = false,
    selectSenses = selectSensesForCard,
    generateHint = generateSourceGroundedHint,
    resolveContext = resolveMarkedContextTarget,
  }: {
    /** Every JMDict entry containing the card's exact undecorated front-side spelling. */
    sameSpellingEntries: readonly JMDictWord[];
    modelId?: ModelId;
    generationCache?: GenerationCache;
    force?: boolean;
    selectSenses?: typeof selectSensesForCard;
    generateHint?: typeof generateSourceGroundedHint;
    /** Resolves the lexical target anchored by the stored context marks for focused generation. */
    resolveContext?: typeof resolveMarkedContextTarget;
  },
): Promise<Suggestion> {
  if (card.latestWord === null || card.newParsed === null || card.parsedKey === null) {
    throw new Error(`Card ${card.note.noteId} has no latest entry to suggest against.`);
  }
  const parsedKey = card.parsedKey;
  if (card.note.fields.fullContext.trim() === "") {
    throw new Error(
      `Card ${card.note.noteId} has no Full context, so a source-grounded suggestion cannot be generated.`,
    );
  }

  let aiHint: string | null;
  const focusedResults: GenerationResult<unknown>[] = [];
  const kanaReadings = card.acceptedKanaReadings;
  const compatibleSenseNumbers = [
    ...new Set(kanaReadings.flatMap((kanaReading) => {
      try {
        return compatibleSenseNumbersForJMDictUsage(
          card.latestWord!,
          parsedKey.spelling,
          card.latestWord!.kanji.some(({ text }) => text === parsedKey.spelling)
            ? kanaReading
            : undefined,
        );
      } catch {
        return [];
      }
    })),
  ].toSorted((left, right) => left - right);
  if (compatibleSenseNumbers.length === 0) {
    throw new Error(
      `No accepted Reading alternative supports anchor JMDict entry ${card.latestWord.id}.`,
    );
  }
  const spellingUsages = jmdictUsagesForSpelling(sameSpellingEntries, parsedKey.spelling);
  const selectedEntryUsage = spellingUsages.find(({ entry }) => entry.id === card.latestWord!.id);
  if (selectedEntryUsage === undefined) {
    throw new Error(
      `sameSpellingEntries must include latest JMDict entry ${
        JSON.stringify(card.latestWord.id)
      } ` +
        `with exact spelling ${JSON.stringify(parsedKey.spelling)} for card ${card.note.noteId}.`,
    );
  }
  const storedContext = contextForPrompt(card.note.fields.fullContext);
  const partOfSpeech = [
    ...new Set(
      compatibleSenseNumbers.flatMap((senseNumber) =>
        card.latestWord!.sense[senseNumber - 1]?.partOfSpeech ?? []
      ),
    ),
  ];
  let context: string;
  try {
    const resolvedContext = await resolveContext(storedContext, parsedKey.spelling, {
      partOfSpeech,
    });
    if (resolvedContext === null) {
      throw new Error("No stored target mark anchors a supported occurrence");
    }
    context = resolvedContext.markedHTML;
  } catch (error) {
    throw new Error(
      `Card ${card.note.noteId} Full context does not mark a supported occurrence of key spelling ${
        JSON.stringify(parsedKey.spelling)
      } in latest JMDict entry ${JSON.stringify(card.latestWord.id)}.`,
      { cause: error },
    );
  }
  const generationOptions = {
    ...(modelId === undefined ? {} : { modelId }),
    cache: generationCache,
    cacheMode: force ? "refresh" as const : "use" as const,
    maxAttempts: 3,
  };
  let selectedSenseNumbers: readonly number[];
  if (card.fixedSense !== undefined) {
    selectedSenseNumbers = [card.fixedSense];
  } else {
    const senseResult = await selectSenses({
      context,
      recognitionTarget: parsedKey.spelling,
      jmdictEntry: card.latestWord,
      compatibleSenseNumbers,
    }, generationOptions);
    focusedResults.push(senseResult);
    const senseOutcome = senseResult.value;
    if (senseOutcome.outcome === "no-match") {
      throw new Error(
        `Focused sense selection found no sense in latest JMDict entry ${
          JSON.stringify(card.latestWord.id)
        } that matches recognition target ${
          JSON.stringify(parsedKey.spelling)
        } in the stored context.`,
      );
    }
    if (senseOutcome.outcome === "ambiguous") {
      throw new Error(
        `Focused sense selection could not distinguish between possible senses ${
          JSON.stringify(senseOutcome.possibleSenseNumbers)
        } in latest JMDict entry ${JSON.stringify(card.latestWord.id)} for recognition target ${
          JSON.stringify(parsedKey.spelling)
        } in the stored context.`,
      );
    }
    selectedSenseNumbers = senseOutcome.senseNumbers;
  }
  const applicableSenses = senseNumbersForKey(
    selectedSenseNumbers,
    card.newParsed.senses.length,
  );
  aiHint = null;
  const supplementalUsageByEntryId = new Map(
    parsedKey.usages.slice(1).map((usage) => [usage.jmdictId, usage]),
  );
  const unselectedSpellingUsages = spellingUsages.flatMap((usage) => {
    const selected = supplementalUsageByEntryId.get(usage.entry.id);
    if (selected === undefined) return [usage];
    const selectedSenses = new Set(
      selected.senseNumbers ?? usage.entry.sense.map((_, index) => index + 1),
    );
    const senseNumbers = usage.senseNumbers.filter((senseNumber) =>
      !selectedSenses.has(senseNumber)
    );
    return senseNumbers.length === 0 ? [] : [{ ...usage, senseNumbers }];
  });
  const contrastingUsages = jmdictAlternativesForCardFront(
    { entry: card.latestWord, senseNumbers: selectedSenseNumbers },
    unselectedSpellingUsages,
    {
      // Recognition target is user-editable and the updater never rewrites it. Hint generation
      // must therefore use the notation actually displayed, not what a newly created card would
      // derive from the latest JMDict tags.
      displayedAffixNotation: displayedAffixNotation(card.note.fields.recognitionTarget),
    },
  );
  if (contrastingUsages.length > 0) {
    const hintResult = await generateHint({
      context,
      recognitionTarget: parsedKey.spelling,
      selectedUsage: {
        entry: card.latestWord,
        senseNumbers: selectedSenseNumbers,
      },
      contrastingUsages,
    }, generationOptions);
    focusedResults.push(hintResult);
    if (hintResult.value.outcome === "generated") {
      aiHint = hintResult.value.hint;
    }
  }

  const generationWasCached = focusedResults.length > 0 &&
    focusedResults.every(({ metadata }) => metadata.cacheStatus !== "miss");
  return buildSuggestion(
    card,
    applicableSenses,
    aiHint,
    [
      ...new Set(focusedResults.map(({ metadata }) => metadata.modelConfigurationId)),
    ],
    generationWasCached,
  );
}

function displayedAffixNotation(
  recognitionTarget: string,
): "leading" | "none" | "trailing" {
  return splitAffixNotation(recognitionTarget).notation;
}

/**
 * Adapts the generator's explicit selection to the key's “all entry senses” shorthand, retaining
 * explicit numbers when JMDict form restrictions exclude a sense.
 */
function senseNumbersForKey(
  generatedSenseNumbers: readonly number[],
  totalSenseCount: number,
): number[] {
  return generatedSenseNumbers.length === totalSenseCount ? [] : [...generatedSenseNumbers];
}

function buildSuggestion(
  card: AnalyzedCard,
  senses: number[],
  aiHint: string | null,
  modelConfigurationIds: string[],
  fromCache: boolean,
): Suggestion {
  const allApply = senses.length === 0;
  const currentHint = card.note.fields.hint;

  // Existing hints may be hand-edited and can distinguish this entry from another JMDict entry
  // with the same spelling, even when every sense in the selected entry applies. Preserve them by
  // default for every selection; reviewers can still clear a hint that became redundant.
  const defaultHint = currentHint || aiHint;

  const expected = card.mappedTargetSenses;
  const selected = allApply ? card.newParsed!.senses.map((sense) => sense.number) : senses;
  const sensesMatchExpectation = expected.length > 0 &&
    JSON.stringify(selected) === JSON.stringify(expected);
  let confidence: SuggestionConfidence;
  if (card.fixedSense !== undefined) {
    // Structural certainty about the sense says nothing about the quality of a generated hint.
    confidence = "medium";
  } else if (sensesMatchExpectation) {
    confidence = "high";
  } else if (allApply && card.parsedKey!.usages[0].senseNumbers === null) {
    // The card targeted all senses and the AI still puts them on one recognition card.
    confidence = "high";
  } else {
    confidence = "medium";
  }

  return {
    senses,
    aiHint,
    defaultHint,
    confidence,
    explanation: buildExplanation(card, senses, sensesMatchExpectation),
    modelConfigurationIds,
    fromCache,
  };
}

function buildExplanation(
  card: AnalyzedCard,
  senses: number[],
  sensesMatchExpectation: boolean,
): string {
  if (card.fixedSense !== undefined) return card.detail;
  const parts: string[] = [];
  if (card.reason === "entry-migration") {
    parts.push(
      `Move from JMDict entry ${card.parsedKey!.usages[0].jmdictId} to ${card.latestWord!.id}.`,
    );
  }
  const oldCount = card.oldParsed!.senses.length;
  const newCount = card.newParsed!.senses.length;

  if (card.reason === "entry-migration") {
    parts.push(`The old entry has ${oldCount} senses; the successor has ${newCount}.`);
  } else if (oldCount !== newCount) {
    parts.push(`The entry went from ${oldCount} to ${newCount} senses.`);
  } else {
    parts.push("The sense list changed.");
  }

  if (senses.length === 0) {
    parts.push("The AI judges all senses apply to the mined context.");
  } else {
    parts.push(
      `The AI picks sense${senses.length > 1 ? "s" : ""} ${
        senses.join(", ")
      } for the mined context.`,
    );
  }

  if (sensesMatchExpectation) {
    parts.push("This matches where the previously targeted sense text moved.");
  } else if (card.mappedTargetSenses.length > 0) {
    parts.push(
      `Structural alignment alone would have suggested ${card.mappedTargetSenses.join(", ")}.`,
    );
  } else if (card.removedTargetedSenses.length > 0) {
    parts.push("The previously targeted sense has no counterpart in the new entry.");
  }

  return parts.join(" ");
}

export function suggestedKey(card: AnalyzedCard, senses: number[]): string {
  const parsedKey = card.parsedKey!;
  if (parsedKey.usages.length !== 1) {
    throw new Error("Multi-entry recognition cards require manual semantic review.");
  }
  return formatKey(parsedKey.spelling, [{
    jmdictId: card.latestWord!.id,
    senseNumbers: senses,
    totalSenses: card.newParsed!.senses.length,
  }]);
}
