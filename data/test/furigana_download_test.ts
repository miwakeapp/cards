import { assertEquals, assertRejects } from "@std/assert";
import * as path from "@std/path";
import { strToU8, zipSync } from "fflate";
import { ensureLatestFurigana } from "../src/furigana_download.ts";
import { readRuntimeResourceManifest } from "../src/resource_manifest.ts";
import { resourcePaths } from "../src/resource_paths.ts";

function releaseArchive(entries: unknown): Uint8Array<ArrayBuffer> {
  const database = { schemaVersion: 1, version: "1.20261123.1", jmdictDate: "2026-11-23", entries };
  return new Uint8Array(zipSync({
    "precise-furigana.json": strToU8(JSON.stringify(database)),
    "schema.json": strToU8("{}"),
  }));
}

async function withTemporaryResources(
  run: (furiganaPath: string, manifestPath: string) => Promise<void>,
): Promise<void> {
  const directory = path.join(
    import.meta.dirname!,
    "..",
    "generated",
    "test",
    `furigana-${crypto.randomUUID()}`,
  );
  const furiganaPath = path.join(directory, "precise_furigana_anki.json");
  const manifestPath = path.join(directory, "manifest.json");
  const originalFuriganaPath = resourcePaths.jmdictFurigana;
  const originalManifestPath = resourcePaths.runtimeManifest;
  const originalFetch = globalThis.fetch;
  resourcePaths.jmdictFurigana = furiganaPath;
  resourcePaths.runtimeManifest = manifestPath;

  try {
    await run(furiganaPath, manifestPath);
  } finally {
    globalThis.fetch = originalFetch;
    resourcePaths.jmdictFurigana = originalFuriganaPath;
    resourcePaths.runtimeManifest = originalManifestPath;
    await Deno.remove(directory, { recursive: true }).catch(() => {});
  }
}

Deno.test("ensureLatestFurigana manages the downloaded artifact end to end", async () => {
  await withTemporaryResources(async (furiganaPath, manifestPath) => {
    const entries = {
      "1": [{ spelling: "食べる", reading: "たべる", segments: [["食", "た"], "べる"] }],
      "2": [{
        spelling: "大人買い",
        reading: "おとながい",
        segments: [["大人", "おとな"], ["買", "が"], "い"],
      }],
    };
    globalThis.fetch = () => Promise.resolve(new Response(releaseArchive({})));
    await assertRejects(() => ensureLatestFurigana(), Error, "contains no records");

    globalThis.fetch = () =>
      Promise.resolve(
        new Response(releaseArchive(entries), {
          headers: { etag: 'W/"first"', "last-modified": "Wed, 15 Jul 2026 00:00:00 GMT" },
        }),
      );

    const first = await ensureLatestFurigana();
    assertEquals(first.action, "downloaded");
    assertEquals(first.current.entryCount, 2);
    assertEquals(JSON.parse(await Deno.readTextFile(furiganaPath)), {
      "1|食べる|たべる": "食[た]べる",
      "2|大人買い|おとながい": "大人[おとな] 買[が]い",
    });
    const manifest = await readRuntimeResourceManifest(manifestPath);
    assertEquals(manifest.resources.furigana?.etag, 'W/"first"');
    assertEquals(manifest.resources.furigana?.entryCount, 2);
    assertEquals(manifest.resources.furigana?.formatVersion, 6);
    assertEquals(manifest.resources.furigana?.version, "1.20261123.1");
    assertEquals(manifest.resources.furigana?.jmdictDate, "2026-11-23");

    let conditionalHeaders: Headers | undefined;
    globalThis.fetch = (_input, init) => {
      conditionalHeaders = new Headers(init?.headers);
      return Promise.resolve(new Response(null, { status: 304 }));
    };
    const current = await ensureLatestFurigana();
    assertEquals(current.action, "already-current");
    assertEquals(conditionalHeaders?.get("if-none-match"), 'W/"first"');

    const expanded = releaseArchive({
      ...entries,
      "3": [{ spelling: "走る", reading: "はしる", segments: [["走", "はし"], "る"] }],
    });
    globalThis.fetch = () => Promise.resolve(new Response(expanded));
    await assertRejects(
      () => ensureLatestFurigana({ force: true }),
      Error,
      "add, remove, or change 50.0%",
    );
    assertEquals(Object.keys(JSON.parse(await Deno.readTextFile(furiganaPath))).length, 2);

    const accepted = await ensureLatestFurigana({ force: true, acceptLargeChange: true });
    assertEquals(accepted.action, "downloaded");
    assertEquals(accepted.current.entryCount, 3);

    globalThis.fetch = () => Promise.resolve(new Response("malformed\n"));
    await assertRejects(() => ensureLatestFurigana({ force: true }));
    assertEquals(Object.keys(JSON.parse(await Deno.readTextFile(furiganaPath))).length, 3);

    globalThis.fetch = () => {
      throw new Error("offline mode unexpectedly fetched");
    };
    const offline = await ensureLatestFurigana({ offline: true });
    assertEquals(offline.action, "offline");
    assertEquals(offline.current.entryCount, 3);
  });
});

Deno.test("ensureLatestFurigana inventories an existing artifact in offline mode", async () => {
  await withTemporaryResources(async (furiganaPath, manifestPath) => {
    await Deno.mkdir(path.dirname(furiganaPath), { recursive: true });
    await Deno.writeTextFile(
      furiganaPath,
      JSON.stringify({ "1|食べる|たべる": "食[た]べる" }),
    );

    const result = await ensureLatestFurigana({ offline: true });
    assertEquals(result.action, "offline");
    assertEquals(result.current.entryCount, 1);
    assertEquals(result.current.formatVersion, 0);
    assertEquals(result.current.artifact, "precise_furigana_anki.json");
    assertEquals(
      (await readRuntimeResourceManifest(manifestPath)).resources.furigana,
      result.current,
    );
  });
});

Deno.test("ensureLatestFurigana installs the new source alongside a Lorenzi download", async () => {
  await withTemporaryResources(async (furiganaPath, manifestPath) => {
    const directory = path.dirname(furiganaPath);
    await Deno.mkdir(directory, { recursive: true });
    const legacy = {
      sourceURL: "https://jisho.hlorenzi.com/furigana.txt",
      artifact: "jmdict_furigana.json",
      formatVersion: 5,
      entryCount: 1,
      fetchedAt: "2026-07-15T00:00:00Z",
      etag: '"legacy"',
    };
    await Deno.writeTextFile(path.join(directory, legacy.artifact), '{"1|犬|いぬ":"犬[いぬ]"}');
    await Deno.writeTextFile(
      manifestPath,
      JSON.stringify({ schemaVersion: 1, resources: { furigana: legacy } }),
    );
    await assertRejects(() => ensureLatestFurigana({ offline: true }), Error, "download:furigana");
    globalThis.fetch = (input, init) => {
      assertEquals(
        String(input),
        "https://github.com/miwakeapp/precise-furigana/releases/latest/download/precise-furigana.zip",
      );
      assertEquals([...new Headers(init?.headers)], []);
      return Promise.resolve(
        new Response(releaseArchive({
          "2": [{ spelling: "猫", reading: "ねこ", segments: [["猫", "ねこ"]] }],
        })),
      );
    };
    assertEquals((await ensureLatestFurigana()).action, "downloaded");
    assertEquals(JSON.parse(await Deno.readTextFile(furiganaPath)), { "2|猫|ねこ": "猫[ねこ]" });
  });
});
