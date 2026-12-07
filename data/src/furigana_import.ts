import { toHiragana } from "japanese_text";
import { furiganaKey } from "./furigana_key.ts";

/** Generated lookup whose values contain precisely placed Anki furigana. */
export type FuriganaData = Record<string, string>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeText(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !/[\p{Cc}\s<>\[\]|]/u.test(value);
}

// Precise Furigana leaves equivalent kana scripts and silent punctuation in literal segments.
function pronouncedKana(text: string): string {
  return toHiragana(text.normalize("NFKC")).replace(/[^\p{Script=Hiragana}ー]/gu, "");
}

function toAnkiFormat(spelling: string, reading: string, segments: unknown): string {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new Error(`Missing furigana segments for ${spelling}`);
  }

  let surface = "";
  let pronunciation = "";
  let formatted = "";
  for (const segment of segments) {
    if (isSafeText(segment)) {
      surface += segment;
      pronunciation += segment;
      formatted += segment;
    } else if (
      Array.isArray(segment) && segment.length === 2 &&
      isSafeText(segment[0]) && isSafeText(segment[1])
    ) {
      const [base, ruby] = segment;
      surface += base;
      pronunciation += ruby;
      formatted += `${formatted === "" ? "" : " "}${base}[${ruby}]`;
    } else {
      throw new Error(`Invalid furigana segment for ${spelling}`);
    }
  }
  if (surface !== spelling) {
    throw new Error(`Furigana segments spell ${surface}, expected ${spelling}`);
  }
  if (pronunciation !== reading && pronouncedKana(pronunciation) !== pronouncedKana(reading)) {
    throw new Error(`Furigana segments read ${pronunciation}, expected ${reading}`);
  }
  return formatted;
}

/** Builds the exact Anki lookup from a Precise Furigana release database. */
export function importFurigana(source: string): {
  data: FuriganaData;
  version: string;
  jmdictDate: string;
} {
  const database: unknown = JSON.parse(source);
  if (!isObject(database) || database.schemaVersion !== 1) {
    throw new Error("Unsupported Precise Furigana schema version.");
  }
  const { version, jmdictDate, entries } = database;
  if (
    typeof version !== "string" || !/^1\.\d{8}\.\d+$/u.test(version) ||
    typeof jmdictDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(jmdictDate) ||
    !isObject(entries)
  ) {
    throw new Error("Invalid Precise Furigana database.");
  }

  const data: FuriganaData = {};
  for (const [id, records] of Object.entries(entries)) {
    if (!/^\d+$/u.test(id) || !Array.isArray(records) || records.length === 0) {
      throw new Error(`Invalid furigana entry ${id}`);
    }
    for (const record of records) {
      if (!isObject(record) || !isSafeText(record.spelling) || !isSafeText(record.reading)) {
        throw new Error(`Invalid furigana record in entry ${id}`);
      }
      // Literal segments preserve the spelling's script and punctuation, which can differ from
      // the reading. Use the release's exact reading as the key.
      const key = furiganaKey(id, record.spelling, record.reading);
      const formatted = toAnkiFormat(record.spelling, record.reading, record.segments);
      if (data[key] !== undefined && data[key] !== formatted) {
        throw new Error(`Conflicting furigana records for ${key}`);
      }
      data[key] = formatted;
    }
  }
  return { data, version, jmdictDate };
}
