import "../../data/test/use_jmdict_fixtures.ts";

import { assertEquals } from "@std/assert";
import { preextractedJMDictEntry } from "data";

import { formatReadingForAnki } from "../src/format_reading_for_anki.ts";

const furiganaTestCases: [string, string, string, string][] = [
  ["2252350", "大人買い", "おとながい", "大人[おとな] 買[が]い"],
  ["1217700", "頑張る", "がんばる", "頑[がん] 張[ば]る"],
  ["1358280", "食べる", "たべる", "食[た]べる"],
  ["1402540", "走る", "はしる", "走[はし]る"],
  ["1464530", "日本語", "にほんご", "日[に] 本[ほん] 語[ご]"],
  ["1447690", "東京", "とうきょう", "東[とう] 京[きょう]"],
  ["1485470", "飛行機", "ひこうき", "飛[ひ] 行[こう] 機[き]"],
  ["1361590", "新幹線", "しんかんせん", "新[しん] 幹[かん] 線[せん]"],
  ["1370420", "図書館", "としょかん", "図[と] 書[しょ] 館[かん]"],
  ["1413260", "大学生", "だいがくせい", "大[だい] 学[がく] 生[せい]"],
  ["1032910", "ＯＢ", "オー・ビー", "Ｏ[オー・] Ｂ[ビー]"],
  ["1000200", "あ・うんの呼吸", "あうんのこきゅう", "あ・うんの 呼[こ] 吸[きゅう]"],
  ["1427810", "張子のトラ", "はりこのとら", "張[はり] 子[こ]のトラ"],
  ["2195830", "ドン引き", "どんびき", "ドン 引[び]き"],
  ["2238240", "アクの強い", "あくのつよい", "アクの 強[つよ]い"],
];

for (const [id, word, reading, expected] of furiganaTestCases) {
  Deno.test(`formatReadingForAnki: ${word}`, async () => {
    assertEquals(
      await formatReadingForAnki(await preextractedJMDictEntry(id), word, reading),
      expected,
    );
  });
}

const kanaOnlyTestCases: [string, string][] = [
  ["1591900", "きれい"],
  ["1374550", "すごい"],
  ["1049180", "コーヒー"],
  ["1080510", "テレビ"],
];

for (const [id, kana] of kanaOnlyTestCases) {
  Deno.test(`formatReadingForAnki (kana-only): ${kana}`, async () => {
    const result = await formatReadingForAnki(await preextractedJMDictEntry(id), kana, kana);
    assertEquals(result, kana);
  });
}

const nonKanjiTestCases: [string, string, string, string][] = [
  ["1000100", "ＡＢＣ順", "エービーシーじゅん", "Ａ[エー] Ｂ[ビー] Ｃ[シー] 順[じゅん]"],
  ["1000110", "ＣＤプレーヤー", "シーディープレーヤー", "Ｃ[シー] Ｄ[ディー]プレーヤー"],
];

for (const [id, word, reading, expected] of nonKanjiTestCases) {
  Deno.test(`formatReadingForAnki (non-kanji): ${word}`, async () => {
    assertEquals(
      await formatReadingForAnki(await preextractedJMDictEntry(id), word, reading),
      expected,
    );
  });
}

Deno.test("formatReadingForAnki requires an exact spelling and reading", async () => {
  const entry = await preextractedJMDictEntry("1217700");
  assertEquals(
    await formatReadingForAnki(entry, "頑張る", "がんばる"),
    "頑[がん] 張[ば]る",
  );
  assertEquals(
    await formatReadingForAnki(entry, "頑張ル", "がんばる"),
    null,
  );
  assertEquals(
    await formatReadingForAnki(entry, "頑張る", "ガンバル"),
    null,
  );
  assertEquals(
    await formatReadingForAnki(entry, "頑張ル", "ガンバル"),
    null,
  );
});

Deno.test("formatReadingForAnki: uses an imported search-only kanji spelling", async () => {
  const entry = await preextractedJMDictEntry("1686540");
  assertEquals(
    await formatReadingForAnki(entry, "種つけ", "たねつけ"),
    "種[たね]つけ",
  );
  assertEquals(
    await formatReadingForAnki(
      await preextractedJMDictEntry("1217700"),
      "種つけ",
      "たねつけ",
    ),
    null,
  );
});

Deno.test("formatReadingForAnki: directly annotates a single kanji", async () => {
  assertEquals(
    await formatReadingForAnki(await preextractedJMDictEntry("1632080"), "炬", "たいまつ"),
    "炬[たいまつ]",
  );
});
