import { assertEquals, assertThrows } from "@std/assert";
import { importFurigana } from "../src/furigana_import.ts";

const header = { schemaVersion: 1, version: "1.20261123.1", jmdictDate: "2026-11-23" };

function source(entries: unknown): string {
  return JSON.stringify({ ...header, entries });
}

Deno.test("importFurigana renders ruby pairs and keeps literal text and exact reading keys", () => {
  const { data, version, jmdictDate } = importFurigana(source({
    "2252350": [{
      spelling: "大人買い",
      reading: "おとながい",
      segments: [["大人", "おとな"], ["買", "が"], "い"],
    }],
    "2195830": [{
      spelling: "ドン引き",
      reading: "どんびき",
      segments: ["ドン", ["引", "び"], "き"],
    }],
    "2055480": [
      {
        spelling: "宣ふ",
        reading: "のたまう",
        segments: [["宣", "のたま"], ["ふ", "う"]],
        pairing: "phonetic",
      },
      {
        spelling: "宣ふ",
        reading: "のたまふ",
        segments: [["宣", "のたま"], "ふ"],
        pairing: "synthesized",
      },
    ],
  }));
  assertEquals(version, header.version);
  assertEquals(jmdictDate, header.jmdictDate);
  assertEquals(data, {
    "2252350|大人買い|おとながい": "大人[おとな] 買[が]い",
    "2195830|ドン引き|どんびき": "ドン 引[び]き",
    "2055480|宣ふ|のたまう": "宣[のたま] ふ[う]",
    "2055480|宣ふ|のたまふ": "宣[のたま]ふ",
  });
});

Deno.test("importFurigana rejects malformed releases and unsafe Anki text", () => {
  const record = { spelling: "食べる", reading: "たべる", segments: [["食", "た"], "べる"] };
  for (
    const entries of [
      null,
      { "id": [record] },
      { "1": [] },
      { "1": [{ ...record, spelling: "縦|線" }] },
      { "1": [{ ...record, reading: "たべる\t" }] },
      { "1": [{ ...record, segments: [["食", "<b>た</b>"], "べる"] }] },
      { "1": [{ ...record, segments: [["食", "た[べ]"], "べる"] }] },
      { "1": [{ ...record, segments: [["食", ""], "べる"] }] },
      { "1": [{ ...record, segments: [["食"], "べる"] }] },
      { "1": [{ ...record, segments: ["べる"] }] },
      { "1": [{ ...record, segments: [["食", "の"], "べる"] }] },
      { "1": [record, { ...record, segments: [["食べる", "たべる"]] }] },
    ]
  ) {
    assertThrows(() => importFurigana(source(entries)));
  }
  assertThrows(() => importFurigana(JSON.stringify({ ...header, schemaVersion: 2, entries: {} })));
});
