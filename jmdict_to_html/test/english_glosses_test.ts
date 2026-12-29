import { assertEquals, assertStringIncludes } from "@std/assert";
import type { JMdictGloss } from "@scriptin/jmdict-simplified-types";
import { preextractedJMDictEntry } from "data";

import { normalizeEnglishGlosses } from "../src/english_glosses.ts";
import { renderEntry } from "../src/mod.ts";

const SPELLING_PAIRS = [
  ["favourite colour", "favorite color"],
  ["accessorised", "accessorized"],
  ["behaviour", "behavior"],
  ["TV programme", "TV program"],
  ["centre", "center"],
  ["unskilful", "unskillful"],
  ["to organise", "to organize"],
  ["analysed", "analyzed"],
  ["travelling", "traveling"],
  ["manoeuvring", "maneuvering"],
  ["paediatric anaesthesia", "pediatric anesthesia"],
  ["driving licence", "driving license"],
  ["three storeys", "three stories"],
  ["spirit of enquiry", "spirit of inquiry"],
  ["acknowledgement", "acknowledgment"],
  ["gaol", "jail"],
] as const;

Deno.test("normalizeEnglishGlosses prefers American spelling", () => {
  const glosses = SPELLING_PAIRS.flatMap((
    [british, american],
  ) => [gloss(british), gloss(american)]);

  assertEquals(
    normalizeEnglishGlosses(glosses).map(({ text }) => text),
    SPELLING_PAIRS.map(([, american]) => american),
  );
});

Deno.test("normalizeEnglishGlosses converts standalone English words but leaves names alone", () => {
  const input = [
    gloss("before one realises"),
    gloss("the colour of Earl Grey tea"),
    gloss("Louvre (museum)"),
    gloss("axe"),
    gloss("aesthetics"),
  ];
  assertEquals(normalizeEnglishGlosses(input), [
    gloss("before one realizes"),
    gloss("the color of Earl Grey tea"),
    ...input.slice(2),
  ]);
});

Deno.test("normalizeEnglishGlosses only removes same-language counterparts", () => {
  const glosses = [
    gloss("color"),
    gloss("a color"),
    gloss("behaviour", "ger"),
    gloss("behavior"),
    gloss("ax"),
    gloss("axe", "ger"),
    gloss("esthetics"),
    gloss("dialogue"),
    gloss("dialog"),
  ];

  assertEquals(normalizeEnglishGlosses(glosses), glosses);
});

Deno.test("normalizeEnglishGlosses prefers the more distinctly American spelling", () => {
  const glosses = ["axe", "ax", "hatchet", "esthetics", "aesthetics"].map((text) => gloss(text));
  assertEquals(normalizeEnglishGlosses(glosses), [
    gloss("ax"),
    gloss("hatchet"),
    gloss("esthetics"),
  ]);
});

Deno.test("normalizeEnglishGlosses removes adjacent parenthetical spelling aliases", () => {
  const cases = [
    ["laborer (labourer)", "laborer"],
    ["casual laborer (labourer)", "casual laborer"],
    ["to make out a check (cheque)", "to make out a check"],
    ["stone axe (ax)", "stone ax"],
    ["stone ax (axe)", "stone ax"],
    ["colour (color)", "color"],
    ["to write a cheque (check)", "to write a check"],
    ["inner center (centre)", "inner center"],
    ["imprisonment with hard labor (hard labour)", "imprisonment with hard labor"],
    ["to grow dull in color (colour)", "to grow dull in color"],
    ["to apologize (apologise) to someone", "to apologize to someone"],
    ["color (colour), flavor (flavour)", "color, flavor"],
    ["color (colour) (colour)", "color"],
    ["paint (a bright color (colour))", "paint (a bright color)"],
  ];
  const input = cases.map(([before]) => gloss(before));
  const snapshot = structuredClone(input);
  const result = normalizeEnglishGlosses(input);
  assertEquals(result.map(({ text }) => text), cases.map(([, after]) => after));
  assertEquals(input, snapshot);
  assertEquals(normalizeEnglishGlosses(result), result);
});

Deno.test("normalizeEnglishGlosses preserves explanations and nonadjacent variants", () => {
  const cases = [
    ["bright (colour)", "bright (color)"],
    ["to harbor (suspicion, doubt, etc.)", "to harbor (suspicion, doubt, etc.)"],
    ["color (colour of the sea)", "color (color of the sea)"],
    ["orange (colour, color of the peel)", "orange (color, color of the peel)"],
    ["to lower one's center of gravity (centre)", "to lower one's center of gravity (center)"],
    ["discolor (colour)", "discolor (color)"],
    ["watercolor (colour)", "watercolor (color)"],
    ["color (colour)ful", "color (color)ful"],
    ["color (color)", "color (color)"],
  ];
  for (const [before, after] of cases) {
    assertEquals(normalizeEnglishGlosses([gloss(before)]), [gloss(after)]);
  }
  const nonEnglish: JMdictGloss = { ...gloss("laborer (labourer)", "ger"), type: "literal" };
  assertEquals(normalizeEnglishGlosses([nonEnglish]), [nonEnglish]);
});

Deno.test("normalizeEnglishGlosses removes exact duplicates in parenthetical lists", () => {
  const cases = [
    ["orange (color, colour)", "orange (color)"],
    ["tool (ax, axe, hatchet)", "tool (ax, hatchet)"],
    ["orange (colour, color)", "orange (color)"],
    ["orange (color,colour)", "orange (color)"],
    ["orange(color,colour)", "orange(color)"],
    ["(color, colour) gradation", "(color) gradation"],
    [
      "to become confused (disconcerted, disorganized, disorganised)",
      "to become confused (disconcerted, disorganized)",
    ],
    ["paint (color, colour, flavor, flavour)", "paint (color, flavor)"],
    ["paint (color, colour, etc.)", "paint (color, etc.)"],
    ["paint (bright colour, bright color)", "paint (bright color)"],
    ["shade (of colour, color)", "shade (of color, color)"],
    ["program (e.g. theatre, theater)", "program (e.g. theater, theater)"],
    ["colour (color, color)", "color (color, color)"],
  ];
  for (const [before, after] of cases) {
    const input = [gloss(before)];
    const output = normalizeEnglishGlosses(input);
    assertEquals(output, [gloss(after)]);
    assertEquals(normalizeEnglishGlosses(output), output);
    assertEquals(input, [gloss(before)]);
    const nonEnglish = [gloss(before, "ger")];
    assertEquals(normalizeEnglishGlosses(nonEnglish), nonEnglish);
  }
});

Deno.test("normalizeEnglishGlosses compares separate glosses after parentheses", () => {
  const input: JMdictGloss[] = [
    gloss("casual labourer"),
    { ...gloss("casual laborer (labourer)"), type: "literal" },
  ];
  assertEquals(normalizeEnglishGlosses(input), [{
    ...input[1],
    text: "casual laborer",
  }]);
});

Deno.test("renderEntry compares British and American spellings within each sense", () => {
  const word = {
    id: "9999999",
    kanji: [],
    kana: [],
    sense: [sense(["color", "colour"]), sense(["behavior"]), sense(["behaviour"])],
  } as Parameters<typeof renderEntry>[0];

  const html = renderEntry(word);
  assertEquals(html.match(/<li>color<\/li>/gu)?.length, 1);
  assertEquals(html.match(/<li>colour<\/li>/gu), null);
  assertEquals(html.match(/<li>behavior<\/li>/gu)?.length, 2);
  assertEquals(html.match(/<li>behaviour<\/li>/gu), null);
});

const CORPUS_CASES = [
  ["1080510", "TV programme", "TV program"],
  ["1375040", "vigour", "vigor"],
  ["1424660", "centre", "center"],
  ["1485470", "aeroplane", "airplane"],
  ["1495000", "unsavoury", "unsavory"],
  ["1495000", "unskilful", "unskillful"],
  ["1495000", "unfavourable", "unfavorable"],
  ["1496680", "gynaecology", "gynecology"],
  ["1533460", "honour", "honor"],
] as const;

Deno.test("renderEntry removes redundant British spellings found in the checked-in corpus", async () => {
  const renderedEntries = new Map<string, string>();
  for (const [id] of CORPUS_CASES) {
    if (!renderedEntries.has(id)) {
      renderedEntries.set(id, renderEntry(await preextractedJMDictEntry(id)));
    }
  }

  for (const [id, british, american] of CORPUS_CASES) {
    const html = renderedEntries.get(id)!;
    assertEquals(html.includes(`<li>${british}</li>`), false);
    assertStringIncludes(html, `<li>${american}</li>`);
  }
});

Deno.test("renderEntry keeps corpus glosses that differ beyond British spelling", async () => {
  const html = renderEntry(await preextractedJMDictEntry("1584090"));

  assertStringIncludes(html, "<li>to harbor (suspicion, doubt, etc.)</li>");
  assertStringIncludes(html, "<li>to harbor</li>");
});

function gloss(text: string, lang = "eng"): JMdictGloss {
  return { lang, gender: null, type: null, text };
}

function sense(glosses: string[]) {
  return {
    partOfSpeech: [],
    appliesToKanji: ["*"],
    appliesToKana: ["*"],
    related: [],
    antonym: [],
    field: [],
    dialect: [],
    misc: [],
    info: [],
    languageSource: [],
    gloss: glosses.map((text) => gloss(text)),
  };
}
