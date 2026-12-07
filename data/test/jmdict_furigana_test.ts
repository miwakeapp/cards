import "./use_jmdict_fixtures.ts";

import { assertEquals } from "@std/assert";
import { jmdictFuriganaFor } from "../src/mod.ts";

Deno.test("jmdictFuriganaFor distinguishes readings by their exact punctuation and script", async () => {
  assertEquals(await jmdictFuriganaFor("1032910", "ＯＢ", "オー・ビー"), "Ｏ[オー・] Ｂ[ビー]");
  assertEquals(await jmdictFuriganaFor("1032910", "ＯＢ", "オービー"), "Ｏ[オー] Ｂ[ビー]");
  assertEquals(await jmdictFuriganaFor("1032910", "ＯＢ", "おーびー"), undefined);
});
