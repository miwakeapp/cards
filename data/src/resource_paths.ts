import { join, resolve } from "@std/path";

const packageDirectory = resolve(import.meta.dirname!, "..");
const generatedDirectory = join(packageDirectory, "generated");
const jmdictResourcesDirectory = join(packageDirectory, "resources", "jmdict");

// Tests may temporarily substitute compact resources; production always uses these defaults.
/** Canonical paths to downloaded, generated, and checked-in data resources. */
export const resourcePaths = {
  runtimeManifest: join(generatedDirectory, "manifest.json"),
  jmdict: join(generatedDirectory, "jmdict_eng.json"),
  jmdictReadings: join(generatedDirectory, "jmdict_readings.json"),
  jmdictFurigana: join(generatedDirectory, "precise_furigana_anki.json"),
  rarityDatabase: join(generatedDirectory, "rarity.sqlite3"),
  bunproExamples: join(generatedDirectory, "bunpro_examples.json"),
  nwjcSurface1Gram: join(generatedDirectory, "nwjc", "NWJC-surface-1gram.txt"),
  bccwjLUW2: join(
    generatedDirectory,
    "bccwj",
    "BCCWJ_frequencylist_luw2_ver1_1.tsv",
  ),
  jmdictTags: join(jmdictResourcesDirectory, "tags.json"),
  jmdictSnapshot: join(jmdictResourcesDirectory, "snapshot.json"),
  preextractedJMDictEntries: join(jmdictResourcesDirectory, "entries"),
};
