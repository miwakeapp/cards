# Data

Data access and generation package for Miwake Cards. Checked resources live under `resources/`; large downloads, derived databases, and test scratch data live under the ignored `generated/` directory.

## Checked-in JMDict data

The full JMDict and furigana datasets are large, frequently updated runtime resources, so they remain local under `generated/`. Tests, few-shot examples, evals, and the dictionary preview need only a small, stable subset under `resources/jmdict/`. Checking in that subset makes a clean checkout and CI self-contained, deterministic, and independent of whatever full datasets a developer happens to have locally.

Download the latest JMDict and furigana data and rebuild the checked-in subset with:

```sh
deno task --cwd data update:jmdict
```

`update:jmdict` refreshes the independent JMDict and furigana sources, then runs `build:jmdict`. The build refreshes the selected entries and tag descriptions, records the source revision in `resources/jmdict/snapshot.json`, builds the compact runtime spelling-to-readings index, and reduces the full furigana data to the relevant test records. Run `build:jmdict` directly to rebuild from existing local inputs. Commit the resulting checked-in resource changes together.

The JMDict snapshot is derived from [jmdict-simplified](https://github.com/scriptin/jmdict-simplified), which packages the Electronic Dictionary Research and Development Group's JMDict data under the [Creative Commons Attribution-ShareAlike 4.0 license](https://github.com/scriptin/jmdict-simplified/blob/master/LICENSE.txt). The checked-in furigana fixture is a subset of [Precise Furigana](https://github.com/miwakeapp/precise-furigana) converted to Anki bracket notation. It is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) with the [upstream attributions](./test/fixtures/precise-furigana-NOTICE.md).

## Rarity resources

Download the corpus inputs and build the resources used by `rarity_score`:

```sh
deno task --cwd data update:rarity
```

Run `build:rarity` directly to rebuild from existing local inputs. The `download:*`, `build:*`, and `update:*` task families can also be run as quoted wildcard patterns.

The primary source is the National Institute for Japanese Language and Linguistics (2020) [NWJC surface 1-gram data](https://github.com/masayu-a/NWJC/blob/master/NWJC-n-gram/00README.md), using the 2014-Q4 corpus data and licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Frequencies are normalized against the sum of counts in the downloaded file.

The generated resources also include the National Institute for Japanese Language and Linguistics, Center for Corpus Development, [BCCWJ LUW2 frequency list](https://repository.ninjal.ac.jp/records/3231), Version 1.1, licensed under [CC BY-NC-ND 3.0](https://creativecommons.org/licenses/by-nc-nd/3.0/). The local SQLite artifact indexes both aggregate lemma frequencies and lemma/`lForm` pairs. `lForm` is the corpus analyzer's morphological reading assignment, not source ruby; some rows omit it and the analyzer can normalize accepted variants under one form, so consumers must treat missing pairs as unavailable evidence rather than zero frequency.

Like the JMDict updater, the NWJC download task follows the current upstream file instead of pinning a source revision. The BCCWJ download uses the checksummed Version 1.1 artifact above. The resource builder validates both downloaded schemas before replacing the existing database. Downloaded source data and generated lookup resources remain local and are not committed.

## Bunpro examples

Download Bunpro's public grammar-point example corpus with:

```sh
deno task --cwd data download:bunpro
```

The downloader discovers grammar points through Bunpro's sitemap and reads their logged-out Next.js page-data payloads. It first verifies that the `てごらん` reference page still exposes all 12 formal grammar-point examples; if Bunpro begins requiring authentication, the task fails instead of silently installing the five-example public preview. The corpus also includes cloze-bearing examples embedded in each grammar writeup, while omitting comparison prose that contains no cloze. Successful page downloads are cached by Next.js build ID so an interrupted run can resume. The generated JSON preserves complete sentences made from both Bunpro's ordinary `answer` and its optional `kanji_answer`, including `漢字（かんじ）` readings and plain-text forms. Acquisition pipelines can therefore match the spelling that appeared in the mined text and use Bunpro's readings for dictionary selection without displaying them in card context. Consumers should prefer the variant matching their input; when neither variant is closer, `answerSentence` is the default.

## Runtime resource manifest

The installed furigana resource is recorded in `generated/manifest.json`, including its Precise Furigana release version, source JMDict date, retrieval time, HTTP validators, entry count, and conversion format. JMDict carries its own version header, while `resources/jmdict/snapshot.json` records the provenance of the small checked-in test subset.

The furigana updater requests the [latest release ZIP](https://github.com/miwakeapp/precise-furigana/releases/latest/download/precise-furigana.zip) using the installed ETag and Last-Modified value. It validates `precise-furigana.json` and converts its segments to Anki text keyed by the exact JMDict ID, spelling, and reading before replacing `generated/precise_furigana_anki.json`. It rejects oversized input, unsafe markup or control characters, malformed data, conflicting duplicate records, and unexpectedly large semantic changes.

Run `deno task --cwd data download:furigana` once to migrate an existing checkout. After the initial download, `--offline` uses the installed Precise Furigana data.

Use `--accept-large-change` only after inspecting an upstream delta that intentionally exceeds the guardrail. Changes to existing cards still pass through `card_updater` review before Anki is modified.

## ZIP extraction

All project ZIP downloads use [`fflate`](https://github.com/101arrowz/fflate). We originally used [`@quentinadam/zip` 0.1.17](https://jsr.io/@quentinadam/zip/0.1.17/src/zip.ts), but it rejected the valid NWJC surface 1-gram archive before decompression. Its reader asserts that the ZIP local-header and central-directory extra fields are byte-for-byte identical; the ZIP format permits them to differ, and the NWJC archive stores different timestamp metadata in the two locations. Standard ZIP tooling and `fflate` both validate and extract the archive successfully.

Using one extractor for NWJC, BCCWJ, JMDict, and Precise Furigana avoids retaining a second ZIP implementation with this known compatibility limitation.
