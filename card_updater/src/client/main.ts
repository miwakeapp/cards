/** Client for the Miwake Cards updater review app. All data comes from the local server. */

import type { ChangeChip, SenseView, Verdict } from "../analyze.ts";
import type { DiffSegment } from "../entry_text.ts";
import type {
  ApplyResultPayload,
  DecisionDraft,
  DecisionUpdate,
  DuplicateEntryContext,
  DuplicateNoteContext,
  ReviewItem,
  ReviewMeta,
  ReviewPayload,
} from "../review_api.ts";
import type { Suggestion, SuggestionConfidence } from "../suggest.ts";
import { formatKey, parseKey } from "card_model/keys";
import { furiganaToRuby } from "../anki_furigana.ts";
import { applyRestrictionReason, reviewStatus, statusSummary } from "./apply_policy.ts";

/* ---------- state ---------- */

let meta: ReviewMeta;
let items: ReviewItem[] = [];
const itemsByNoteId = new Map<number, ReviewItem>();

let focusNoteId: number | null = null;
interface WorkingSelection {
  senses: Set<number>;
  hint: string;
}
const working = new Map<number, WorkingSelection>();
const expandedRows = new Set<number>();
const undoStack: Array<Array<{ noteId: number; previous: DecisionDraft | null }>> = [];

const REASON_LABELS: Record<string, { title: string; explain?: string }> = {
  "redundant-british-glosses": {
    title: "Redundant English spellings removed",
    explain:
      "Each removed spelling has a counterpart in the same sense, in the same parenthetical list, or immediately before the parentheses. Spellings shared by both dialects are preferred, then American spellings.",
  },
  "single-sense": {
    title: "Single-sense entries, wording updated",
    explain: "One sense before and after — the card can't point at the wrong sense.",
  },
  "only-applicable-sense": {
    title: "Only one sense fits the spelling",
    explain:
      "The spelling selects the sense. No other entry matches the front, so the Hint is cleared if present.",
  },
  "hint-only": { title: "Review hint only" },
  "targets-intact": {
    title: "Changes outside the targeted senses",
    explain: "The targeted senses are word-for-word unchanged at the same numbers.",
  },
  "target-metadata": {
    title: "Tag changes on the targeted senses",
    explain: "Targeted glosses unchanged; only tags or notes around them changed.",
  },
  "targets-renumbered": {
    title: "Same senses, new numbers",
    explain: "The targeted sense text is unchanged but moved; the Key is rewritten to follow it.",
  },
  "furigana-placement": {
    title: "Furigana boundaries updated",
    explain: "The pronunciation is unchanged; only which characters carry each reading changed.",
  },
  "supplemental-entry": {
    title: "Changes outside selected equivalent-entry senses",
    explain: "An additional entry changed, but the senses represented by this card are unchanged.",
  },
  "supplemental-targets-renumbered": {
    title: "Equivalent-entry senses moved to new numbers",
    explain: "Selected sense text is unchanged; the Key is rewritten to follow its new numbers.",
  },
  "target-changed": { title: "Targeted sense text changed" },
  "entry-migration": { title: "Spelling or reading moved to another entry" },
  "migration-conflict": { title: "Successor entry already has a card" },
  "target-gone": { title: "Targeted sense no longer exists" },
  "all-senses-reshaped": { title: "Card tests all senses; the entry changed shape" },
  "equivalent-target-changed": {
    title: "Equivalent entry usage needs renewed review",
    explain:
      "Selected content or shared metadata changed on the anchor entry of a multi-entry card. Review whether its JMDict entries still represent equivalent usages and adjust the Key in Anki.",
  },
  "supplemental-target-changed": {
    title: "Equivalent entry usage needs renewed review",
    explain:
      "Selected content or shared metadata changed on a supplemental entry of a multi-entry card. Review whether its JMDict entries still represent equivalent usages and adjust the Key in Anki.",
  },
  "entry-deleted": {
    title: "JMDict entry no longer exists",
    explain:
      "A JMDict entry named by the Key is absent from the latest dictionary. Choose a replacement entry or remove the obsolete card in Anki.",
  },
  "invalid-key": {
    title: "Key is not a valid Miwake Card key",
    explain:
      "The Key does not use the canonical spelling, JMDict entry, and optional sense-list syntax. Correct it directly in Anki.",
  },
  "spelling-removed": {
    title: "Spelling removed from the entry",
    explain:
      "The Key uses a spelling that was present on the stored entry but is no longer a form of the latest JMDict entry. Choose the intended current spelling or entry in Anki.",
  },
  "spelling-not-in-entry": {
    title: "Key spelling is not in its JMDict entry",
    explain:
      "The Key uses a spelling that belongs to neither the stored nor the latest JMDict entry. Correct the spelling or fix the entry pointer in Anki, or submit a correction to JMDict.",
  },
  "stored-entry-missing": {
    title: "Card has no stored dictionary entry",
    explain:
      "The Dictionary field is empty, so the updater has no previous JMDict snapshot to compare with the latest entry. Rebuild or repair the card in Anki.",
  },
  "stored-entry-unparseable": {
    title: "Stored dictionary entry is unparseable",
    explain:
      "The Dictionary field does not contain the expected rendered JMDict entry structure, so the updater cannot compare it safely. Rebuild or repair the card in Anki.",
  },
  "target-out-of-range": {
    title: "Key targets a sense the stored entry lacks",
    explain:
      "The Key names a sense number that is absent from the card's stored JMDict snapshot. Correct the Key or rebuild the card in Anki.",
  },
  "invalid-reading": {
    title: "Reading is incompatible with the Key",
    explain:
      "The Reading does not identify an exact JMDict reading compatible with the card's Key and Recognition target. Correct the Reading or Key + Recognition target in Anki, or submit a correction to JMDict.",
  },
  "duplicate-recognition-unit": {
    title: "Cards overlap the same recognition unit",
    explain:
      "Two or more scanned cards select overlapping JMDict senses. Blue cells belong to that note; green cells link to cards with a different Recognition target. Empty cells mean only that the row does not select that sense. Remove the duplicate or adjust each card's Key.",
  },
  "encoding-only": {
    title: "Dictionary encoding normalized",
    explain:
      "The stored Dictionary differs only in entity encoding or whitespace, so nothing visible changes.",
  },
  "key-format": {
    title: "Redundant all-senses list removed from Key",
    explain:
      "The Key explicitly lists every sense in an entry; the redundant list will be omitted without changing what the card represents.",
  },
};

const ROUTINE_GROUP_ORDER: string[] = [
  "redundant-british-glosses",
  "single-sense",
  "only-applicable-sense",
  "targets-intact",
  "supplemental-entry",
  "target-metadata",
  "targets-renumbered",
  "supplemental-targets-renumbered",
  "furigana-placement",
];

const EXCEPTION_GROUP_ORDER: string[] = [
  "invalid-key",
  "entry-deleted",
  "stored-entry-missing",
  "stored-entry-unparseable",
  "target-out-of-range",
  "spelling-removed",
  "spelling-not-in-entry",
  "invalid-reading",
  "equivalent-target-changed",
  "supplemental-target-changed",
  "duplicate-recognition-unit",
];

/* ---------- helpers ---------- */

function escapeHTML(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const MIWAKE_CARD_FIELD_NAMES = [
  "Recognition target",
  "Full context",
  "Dictionary",
  "Reading",
  "Hint",
  "Key",
] as const;

function fieldNameHTML(fieldName: typeof MIWAKE_CARD_FIELD_NAMES[number]): string {
  return `<span class="field-name">${escapeHTML(fieldName)}</span>`;
}

function descriptionHTML(description: string): string {
  let html = escapeHTML(description);
  for (const fieldName of MIWAKE_CARD_FIELD_NAMES) {
    html = html.replaceAll(fieldName, fieldNameHTML(fieldName));
  }
  return html;
}

function segmentsHTML(segments: DiffSegment[]): string {
  return segments.map(({ type, text }) => {
    const escaped = escapeHTML(text);
    if (type === "ins") return `<ins>${escaped}</ins>`;
    if (type === "del") return `<del>${escaped}</del>`;
    return escaped;
  }).join("");
}

/** Trims the unchanged stretches of a diff so it fits on one chip line. */
function segmentsSnippetHTML(segments: DiffSegment[], keep = 18): string {
  const trimmed = segments.map((segment, index) => {
    if (segment.type !== "same") return segment;
    let text = segment.text;
    const isFirst = index === 0;
    const isLast = index === segments.length - 1;
    if (text.length > keep * 2 + 2) {
      if (isFirst) text = "…" + text.slice(-keep);
      else if (isLast) text = text.slice(0, keep) + "…";
      else text = text.slice(0, keep) + "…" + text.slice(-keep);
    }
    return { ...segment, text };
  });
  return segmentsHTML(trimmed);
}

function truncate(text: string, length: number): string {
  return text.length > length ? text.slice(0, length - 1) + "…" : text;
}

function reasonTitle(reason: string): string {
  return REASON_LABELS[reason]?.title ?? reason;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function ankiTargetLabel(): string {
  return `${meta.ankiProfile} @ ${new URL(meta.ankiConnectURL).host}`;
}

function ankiHeaderLabel(): string {
  return `${meta.ankiProfile} @ ${new URL(meta.ankiConnectURL).hostname}`;
}

/** Renders a note-field's HTML safely: keeps simple inline tags, converts Anki furigana to ruby. */
function renderContextHTML(raw: string): string {
  const doc = new DOMParser().parseFromString(raw || "", "text/html");
  const keep = new Set(["MARK", "B", "I", "RUBY", "RT", "BR"]);
  const walk = (node: Node): string => {
    let html = "";
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        html += furiganaToRuby(escapeHTML(child.textContent));
      } else if (child instanceof Element) {
        const tag = child.tagName.toLowerCase();
        html += keep.has(child.tagName) ? `<${tag}>${walk(child)}</${tag}>` : walk(child);
      }
    }
    return html;
  };
  return walk(doc.body);
}

function readingListItems(raw: string): string[] | null {
  const doc = new DOMParser().parseFromString(raw || "", "text/html");
  const topLevelNodes = [...doc.body.childNodes].filter((node) =>
    node.nodeType !== Node.TEXT_NODE || (node.textContent ?? "").trim() !== ""
  );
  if (topLevelNodes.length !== 1 || !(topLevelNodes[0] instanceof Element)) return null;

  const list = topLevelNodes[0];
  if (list.tagName !== "UL") return null;
  const items = [...list.childNodes].filter((node) =>
    node.nodeType !== Node.TEXT_NODE || (node.textContent ?? "").trim() !== ""
  );
  if (
    items.length < 2 || items.some((node) => !(node instanceof Element && node.tagName === "LI"))
  ) {
    return null;
  }
  return items.map((item) => item.textContent ?? "");
}

function renderReadingHTML(raw: string, asList: boolean): string {
  const items = readingListItems(raw);
  if (items === null) return renderContextHTML(raw);

  const renderedItems = items.map((item) => furiganaToRuby(escapeHTML(item)));
  if (!asList) return renderedItems.join('<span class="reading-separator">・</span>');
  return `<ul>${renderedItems.map((item) => `<li>${item}</li>`).join("")}</ul>`;
}

function readingTransitionHTML(item: ReviewItem): string {
  if (item.proposedReading === null) return "";
  return `
    <div class="reading-transition">
      <span class="reading-label">Reading</span>
      <div class="reading-value" lang="ja">${renderReadingHTML(item.currentReading, true)}</div>
      <span class="key-arrow">→</span>
      <div class="reading-value reading-new" lang="ja">${
    renderReadingHTML(item.proposedReading, true)
  }</div>
    </div>`;
}

function computeKey(item: ReviewItem, senses: Iterable<number>): string {
  const parsedKey = parseKey(item.proposedKey ?? item.key);
  if (parsedKey === null || parsedKey.usages.length !== 1) {
    throw new Error("Only a valid single-entry Key can be retargeted.");
  }
  const sorted = [...senses].sort((a, b) => a - b);
  return formatKey(parsedKey.spelling, [{
    jmdictId: parsedKey.usages[0].jmdictId,
    senseNumbers: sorted,
    totalSenses: item.senseViews.length,
  }]);
}

/** Character-level diff used only for the key transition line. */
function keyDiffHTML(oldKey: string, newKey: string): string {
  if (oldKey === newKey) return escapeHTML(newKey);
  let prefix = 0;
  while (prefix < oldKey.length && prefix < newKey.length && oldKey[prefix] === newKey[prefix]) {
    ++prefix;
  }
  let suffix = 0;
  while (
    suffix < oldKey.length - prefix && suffix < newKey.length - prefix &&
    oldKey.at(-1 - suffix) === newKey.at(-1 - suffix)
  ) {
    ++suffix;
  }
  const same = escapeHTML(newKey.slice(0, prefix));
  const removed = oldKey.slice(prefix, oldKey.length - suffix);
  const added = newKey.slice(prefix, newKey.length - suffix);
  const tail = escapeHTML(newKey.slice(newKey.length - suffix));
  return same + (removed ? `<del>${escapeHTML(removed)}</del>` : "") +
    (added ? `<ins>${escapeHTML(added)}</ins>` : "") + tail;
}

async function api<T>(pathname: string, body?: unknown): Promise<T> {
  const response = await fetch(pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as T & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? `Request failed: ${response.status}`);
  }
  return payload;
}

async function openInAnki(link: HTMLAnchorElement): Promise<void> {
  const response = await fetch(link.href);
  if (!response.ok) {
    const payload = await response.json() as { error?: string };
    throw new Error(payload.error ?? `Request failed: ${response.status}`);
  }
}

function wireOpenInAnkiLink(link: HTMLAnchorElement): void {
  link.addEventListener("click", async (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try {
      await openInAnki(link);
      showToast("Opened in the Anki browser");
    } catch (error) {
      showToast(`Could not open: ${errorMessage(error)}`);
    }
  });
}

function sourceDate(value: string | undefined): string {
  if (value === undefined) return "date unknown";
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? value : new Date(timestamp).toISOString().slice(0, 10);
}

function jmdictEntryURL(jmdictId: string): string {
  return `https://www.edrdg.org/jmwsgi/entr.py?svc=jmdict&g=${encodeURIComponent(jmdictId)}`;
}

function jmdictActionLinksHTML(jmdictIds: readonly string[]): string {
  const uniqueIds = [...new Set(jmdictIds)];
  if (uniqueIds.length === 0) {
    return '<span class="exception-action-unavailable" aria-label="No JMDict entry available">&mdash;</span>';
  }
  return uniqueIds.map((jmdictId) =>
    `<a class="jmdict-action-link" href="${
      escapeHTML(jmdictEntryURL(jmdictId))
    }" target="_blank" rel="noopener" title="Open JMDict entry ${escapeHTML(jmdictId)}">${
      uniqueIds.length === 1 ? "Open in JMDict" : `Open ${escapeHTML(jmdictId)} in JMDict`
    }</a>`
  ).join("");
}

function exceptionDetailHTML(item: ReviewItem): string {
  const context = item.exceptionContext;
  if (context?.kind === "reading-no-match") {
    return `${fieldNameHTML("Reading")} is &ldquo;${
      escapeHTML(context.reading)
    }&rdquo;, but no JMDict reading matches &ldquo;${escapeHTML(context.kanaReading)}&rdquo;.`;
  }
  if (context?.kind === "reading-not-applicable") {
    return `&ldquo;${escapeHTML(context.kanaReading)}&rdquo; exists, but is not applicable to ${
      fieldNameHTML("Recognition target")
    } &ldquo;${escapeHTML(context.recognitionTarget)}&rdquo; according to the JMDict entry.`;
  }
  if (item.reason === "spelling-not-in-entry") return "";
  return escapeHTML(item.detail);
}

interface DuplicateGroup {
  recognitionTarget: string;
  notes: DuplicateNoteContext[];
  entries: DuplicateEntryContext[];
}

function duplicateGroups(groupItems: readonly ReviewItem[]): DuplicateGroup[] {
  const notesById = new Map<number, DuplicateNoteContext>();
  const neighborsById = new Map<number, Set<number>>();
  const entriesByJMDictId = new Map<string, DuplicateEntryContext>();
  const targetsById = new Map(groupItems.map((item) => [item.noteId, item.word]));

  for (const item of groupItems) {
    const context = item.exceptionContext;
    if (context?.kind !== "duplicate-recognition-unit") continue;
    for (const entry of context.entries) {
      const existing = entriesByJMDictId.get(entry.jmdictId);
      if (existing === undefined) {
        entriesByJMDictId.set(entry.jmdictId, entry);
        continue;
      }
      const otherCards = new Map(
        [...existing.otherCards, ...entry.otherCards].map((card) => [card.noteId, card]),
      );
      entriesByJMDictId.set(entry.jmdictId, {
        jmdictId: entry.jmdictId,
        senseCount: Math.max(existing.senseCount, entry.senseCount),
        otherCards: [...otherCards.values()].toSorted((left, right) => left.noteId - right.noteId),
      });
    }
    for (const note of context.notes) {
      notesById.set(note.noteId, note);
      const neighbors = neighborsById.get(note.noteId) ?? new Set<number>();
      neighborsById.set(note.noteId, neighbors);
      for (const other of context.notes) {
        if (other.noteId !== note.noteId) neighbors.add(other.noteId);
      }
    }
  }

  const result: DuplicateGroup[] = [];
  const visited = new Set<number>();
  for (const startingId of [...notesById.keys()].toSorted((left, right) => left - right)) {
    if (visited.has(startingId)) continue;
    const componentIds: number[] = [];
    const pending = [startingId];
    while (pending.length > 0) {
      const noteId = pending.pop()!;
      if (visited.has(noteId)) continue;
      visited.add(noteId);
      componentIds.push(noteId);
      pending.push(...neighborsById.get(noteId) ?? []);
    }
    componentIds.sort((left, right) => left - right);
    const representativeId = componentIds.find((noteId) => targetsById.has(noteId));
    const notes = componentIds.map((noteId) => notesById.get(noteId)!);
    const jmdictIds = [
      ...new Set(notes.flatMap((note) => note.usages.map(({ jmdictId }) => jmdictId))),
    ].toSorted((left, right) => Number(left) - Number(right));
    result.push({
      recognitionTarget: representativeId === undefined ? "" : targetsById.get(representativeId)!,
      notes,
      entries: jmdictIds.map((jmdictId) => entriesByJMDictId.get(jmdictId)!),
    });
  }
  return result;
}

function duplicateSenseGridsHTML(
  note: DuplicateNoteContext,
  entries: readonly DuplicateEntryContext[],
): string {
  return entries.map(({ jmdictId, senseCount }) => {
    const selectedSenses = new Set(
      note.usages.find((usage) => usage.jmdictId === jmdictId)?.senseNumbers ?? [],
    );
    const entryLabel = entries.length === 1
      ? ""
      : `<span class="duplicate-entry-id">${escapeHTML(jmdictId)}</span>`;
    const cells = Array.from({ length: senseCount }, (_, index) => {
      const senseNumber = index + 1;
      const selected = selectedSenses.has(senseNumber);
      const stateLabel = selected ? "selected" : "not selected";
      return `<span class="duplicate-sense-cell${selected ? " selected" : ""}"
        role="listitem" aria-label="Sense ${senseNumber}, ${stateLabel}"
        title="Sense ${senseNumber}: ${stateLabel}"><span aria-hidden="true">${
        selected ? senseNumber : ""
      }</span></span>`;
    }).join("");
    return `<div class="duplicate-usage-grid">${entryLabel}
      <span class="duplicate-sense-grid" role="list"
        aria-label="Sense selections for JMDict entry ${escapeHTML(jmdictId)}"
        style="--sense-count: ${senseCount}">${cells}</span>
    </div>`;
  }).join("");
}

interface DuplicateOtherCard {
  noteId: number;
  recognitionTarget: string;
  usages: DuplicateNoteContext["usages"];
}

function duplicateOtherCards(entries: readonly DuplicateEntryContext[]): DuplicateOtherCard[] {
  const cardsByNoteId = new Map<number, DuplicateOtherCard>();
  for (const entry of entries) {
    for (const card of entry.otherCards) {
      const existing = cardsByNoteId.get(card.noteId);
      if (existing === undefined) {
        cardsByNoteId.set(card.noteId, {
          noteId: card.noteId,
          recognitionTarget: card.recognitionTarget,
          usages: [{ jmdictId: entry.jmdictId, senseNumbers: card.senseNumbers }],
        });
      } else {
        existing.usages.push({ jmdictId: entry.jmdictId, senseNumbers: card.senseNumbers });
      }
    }
  }
  return [...cardsByNoteId.values()].toSorted((left, right) => left.noteId - right.noteId);
}

function duplicateOtherTargetGridsHTML(
  card: DuplicateOtherCard,
  entries: readonly DuplicateEntryContext[],
): string {
  return entries.map(({ jmdictId, senseCount }) => {
    const entryLabel = entries.length === 1
      ? ""
      : `<span class="duplicate-entry-id">${escapeHTML(jmdictId)}</span>`;
    const selectedSenses = new Set(
      card.usages.find((usage) => usage.jmdictId === jmdictId)?.senseNumbers ?? [],
    );
    const cells = Array.from({ length: senseCount }, (_, index) => {
      const senseNumber = index + 1;
      if (!selectedSenses.has(senseNumber)) {
        return '<span class="duplicate-sense-cell" aria-hidden="true"></span>';
      }
      return `<span class="duplicate-sense-cell other-covered"
        role="listitem" aria-label="Sense ${senseNumber}, covered by recognition target ${
        escapeHTML(card.recognitionTarget)
      }"
        title="Sense ${senseNumber}: covered by ${escapeHTML(card.recognitionTarget)}">
        <span class="duplicate-other-target" aria-hidden="true">${
        escapeHTML(card.recognitionTarget)
      }</span>
      </span>`;
    }).join("");
    return `<div class="duplicate-usage-grid">${entryLabel}
      <span class="duplicate-sense-grid" role="list"
        aria-label="Other recognition targets for JMDict entry ${escapeHTML(jmdictId)}"
        style="--sense-count: ${senseCount}">${cells}</span>
    </div>`;
  }).join("");
}

function renderDuplicateGroup(group: DuplicateGroup): HTMLElement {
  const table = document.createElement("table");
  table.className = "duplicate-table";
  const allJMDictIds = group.entries.map(({ jmdictId }) => jmdictId);
  const otherCards = duplicateOtherCards(group.entries);
  const totalRowCount = group.notes.length + otherCards.length;
  const openAllURL = new URL("/api/open-notes", location.href);
  for (const note of group.notes) openAllURL.searchParams.append("noteId", String(note.noteId));

  table.innerHTML = `<tbody>${
    group.notes.map((note, index) => `
    <tr>
      ${
      index === 0
        ? `<th class="duplicate-target" scope="rowgroup" rowspan="${group.notes.length}" lang="ja">${
          escapeHTML(group.recognitionTarget)
        }</th>`
        : ""
    }
      <td class="duplicate-senses">${duplicateSenseGridsHTML(note, group.entries)}</td>
      <td class="duplicate-note-action">
        <a class="open-anki-link" data-open href="/api/open-notes?noteId=${note.noteId}"
          title="Open note ${note.noteId} in the Anki card browser">Open in Anki</a>
      </td>
      ${
      index === 0
        ? `<td class="duplicate-jmdict-action" rowspan="${totalRowCount}">
          <span class="exception-action-links">${jmdictActionLinksHTML(allJMDictIds)}</span>
        </td>
        <td class="duplicate-all-action" rowspan="${group.notes.length}">
          <a class="open-anki-link" data-open href="${
          escapeHTML(openAllURL.pathname + openAllURL.search)
        }"
            title="Open all ${group.notes.length} notes in the Anki card browser">Open all in Anki</a>
        </td>`
        : ""
    }
    </tr>`).join("")
  }${
    otherCards.map((card, index) =>
      `<tr class="duplicate-other-row">
      ${
        index === 0
          ? `<th class="duplicate-other-label" scope="rowgroup" rowspan="${otherCards.length}">Other targets</th>`
          : ""
      }
      <td class="duplicate-senses">${duplicateOtherTargetGridsHTML(card, group.entries)}</td>
      <td class="duplicate-note-action">
        <a class="open-anki-link" data-open href="/api/open-notes?noteId=${card.noteId}"
          title="Open note ${card.noteId} in the Anki card browser">Open in Anki</a>
      </td>
      <td class="duplicate-other-spacer"></td>
    </tr>`
    ).join("")
  }</tbody>`;
  for (const link of table.querySelectorAll<HTMLAnchorElement>("[data-open]")) {
    wireOpenInAnkiLink(link);
  }
  return table;
}

/* ---------- buckets ---------- */

function bucket(verdict: Verdict): ReviewItem[] {
  return items.filter((item) => item.verdict === verdict);
}

const retargetItems = () => bucket("retarget");
const routineItems = () => bucket("routine");
const normalizeItems = () => bucket("normalize");
const exceptionItems = () => bucket("exception");

function statusChip(item: ReviewItem): string {
  const status = reviewStatus(item);
  const color = {
    Applied: "ok",
    Failed: "bad",
    Staged: "accent",
    Held: "warn",
    Rejected: "bad",
    "To review": "",
  }[status];
  return `<span class="chip chip-${color}">${status}</span>`;
}

/* ---------- decisions ---------- */

async function postDecisions(
  entries: DecisionUpdate[],
  { toast: message }: { toast?: string } = {},
): Promise<void> {
  if (entries.length === 0) return;
  undoStack.push(entries.map(({ noteId }) => ({
    noteId,
    previous: itemsByNoteId.get(noteId)!.decision,
  })));
  for (const { noteId, record } of entries) {
    const item = itemsByNoteId.get(noteId)!;
    item.decision = record;
    delete item.applyError;
  }
  renderAll();
  if (message) showToast(message, { undoable: true });
  try {
    await api<unknown>("/api/decisions", { entries });
  } catch (error) {
    showToast(`Saving failed: ${errorMessage(error)}`);
  }
}

function decide(
  item: ReviewItem,
  record: DecisionDraft | null,
  { advance = true }: { advance?: boolean } = {},
): void {
  const verb = record === null
    ? "Cleared"
    : { accept: "Accepted", hold: "Held", reject: "Rejected" }[record.decision];
  if (advance && item.verdict === "retarget") {
    focusNoteId = nextUndecidedRetarget(item.noteId)?.noteId ?? null;
  }
  postDecisions([{ noteId: item.noteId, record }], { toast: `${verb} ${item.word}` });
}

async function undo() {
  const batch = undoStack.pop();
  if (!batch) {
    showToast("Nothing to undo");
    return;
  }
  for (const { noteId, previous } of [...batch].reverse()) {
    const item = itemsByNoteId.get(noteId)!;
    item.decision = previous;
    delete item.applyError;
    working.delete(noteId);
  }
  const firstItem = itemsByNoteId.get(batch[0].noteId);
  if (firstItem?.verdict === "retarget") {
    focusNoteId = firstItem.noteId;
  }
  renderAll();
  showToast(
    batch.length === 1 ? `Undid ${firstItem?.word ?? ""}` : `Undid ${batch.length} decisions`,
  );
  try {
    await api<unknown>("/api/decisions", {
      entries: batch.map(({ noteId }) => ({
        noteId,
        record: itemsByNoteId.get(noteId)!.decision,
      })),
    });
  } catch (error) {
    showToast(`Saving failed: ${errorMessage(error)}`);
  }
}

function nextUndecidedRetarget(afterNoteId: number | null): ReviewItem | undefined {
  const list = retargetItems();
  const startIndex = list.findIndex((item) => item.noteId === afterNoteId);
  const rotated = [...list.slice(startIndex + 1), ...list.slice(0, startIndex + 1)];
  return rotated.find((item) => item.noteId !== afterNoteId && !item.decision && !item.applied);
}

function getWorking(item: ReviewItem): WorkingSelection {
  if (!working.has(item.noteId)) {
    const initial = item.fixedSense !== undefined
      ? [item.fixedSense]
      : item.decision?.senses ?? item.suggestion?.senses ?? item.mappedTargetSenses;
    const hint = item.decision?.decision === "accept"
      ? item.decision.hint
      : item.suggestion?.defaultHint ?? item.hint;
    working.set(item.noteId, { senses: new Set(initial), hint: hint ?? "" });
  }
  return working.get(item.noteId)!;
}

/** Compare and save the same canonical selection, including the all-senses shorthand. */
function reviewedSelection(item: ReviewItem, work: WorkingSelection) {
  const senses = work.senses.size === item.senseViews.length
    ? []
    : [...work.senses].sort((a, b) => a - b);
  const hint = work.hint.trim() || null;
  const matchesAI = item.suggestion !== null &&
    JSON.stringify(senses) === JSON.stringify(item.suggestion.senses.toSorted((a, b) => a - b)) &&
    hint === item.suggestion.defaultHint;
  return { senses, hint, matchesAI };
}

function resetToSuggestion(item: ReviewItem): void {
  if (!item.suggestion || item.applied) return;
  const work = getWorking(item);
  if (item.fixedSense === undefined) work.senses = new Set(item.suggestion.senses);
  work.hint = item.suggestion.defaultHint ?? "";
  renderAll();
}

/* ---------- header ---------- */

function renderHeader(): void {
  const actionable = items.filter((item) => item.verdict !== "exception");
  const total = actionable.length;
  const groups = Object.groupBy(actionable, reviewStatus);

  const jmdictDate = meta.jmdict.current.dictDate;
  const furiganaResource = meta.furigana.current;
  const furiganaDate = furiganaResource.jmdictDate ??
    sourceDate(furiganaResource.lastModified ?? furiganaResource.fetchedAt);
  const brandSub = element("brandSub");
  brandSub.textContent =
    `${ankiHeaderLabel()} · ${meta.counts.unchanged.toLocaleString()} no updates needed · ` +
    `JMDict ${jmdictDate} · furigana ${furiganaDate}` +
    (meta.dryRun ? " · dry run" : "") +
    (meta.limit === undefined ? "" : " · limited scan");
  brandSub.title =
    `AnkiConnect: ${meta.ankiConnectURL}\nProfile: ${meta.ankiProfile}\nQuery: ${meta.query}\n` +
    `Cards scanned: ${meta.scannedCount.toLocaleString()}\n` +
    `JMDict date: ${jmdictDate} (${meta.jmdict.action})\n` +
    `Furigana date: ${furiganaDate}; ${furiganaResource.entryCount.toLocaleString()} records, ` +
    `format ${furiganaResource.formatVersion} (${meta.furigana.action})` +
    (furiganaResource.version ? `\nPrecise Furigana release: ${furiganaResource.version}` : "") +
    (furiganaResource.lastModified
      ? `\nFurigana source modified: ${furiganaResource.lastModified}`
      : "");

  const bar = element("progressBar");
  bar.innerHTML = "";
  for (
    const [key, cls] of [
      ["Applied", "p-applied"],
      ["Staged", "p-staged"],
      ["Held", "p-hold"],
      ["Rejected", "p-reject"],
      ["Failed", "p-failed"],
    ] as const
  ) {
    const div = document.createElement("div");
    div.className = cls;
    div.style.width = (total === 0 ? 0 : (groups[key]?.length ?? 0) / total * 100) + "%";
    bar.append(div);
  }

  document.querySelector<HTMLElement>(".progress-cluster")!.hidden = total === 0;

  element("progressCaption").textContent = groups.Applied?.length === total
    ? `All ${total} applied 🎉`
    : statusSummary(actionable);
  renderApplyFailures(groups.Failed ?? []);

  const undoButton = element<HTMLButtonElement>("undoButton");
  undoButton.disabled = undoStack.length === 0;
  undoButton.title = undoStack.length === 0
    ? "No review decisions to undo"
    : "Undo last review decision (z)";

  const applyButton = element<HTMLButtonElement>("applyButton");
  const applicable = applyableItems().length;
  const disabledReason = applyRestrictionReason(meta);
  applyButton.textContent = disabledReason === undefined
    ? `Apply ${applicable} update${applicable === 1 ? "" : "s"}…`
    : "Apply disabled";
  applyButton.disabled = disabledReason !== undefined || applicable === 0;
  applyButton.title = disabledReason ?? "Write the staged updates to Anki";

  element("sectionNav").innerHTML = [
    ["#retarget", "✨ Re-target", retargetItems().length],
    ["#routine", "Routine", routineItems().length],
    ["#normalize", "Normalize", normalizeItems().length],
    ["#exceptions", "Exceptions", exceptionItems().length],
  ].map(([href, label, count]) =>
    `<a href="${href}">${label}<span class="count">${count}</span></a>`
  ).join("");
}

function renderApplyFailures(failures: ReviewItem[]): void {
  const container = element("applyFailures");
  container.hidden = failures.length === 0;
  container.innerHTML = `<strong>Not applied — Apply will retry these updates.</strong>`;
  for (const item of failures) {
    const line = document.createElement("div");
    const target = document.createElement("button");
    target.lang = "ja";
    target.textContent = item.word;
    target.addEventListener("click", () => {
      if (item.verdict === "retarget") {
        focusNoteId = item.noteId;
        renderAll();
        element("focusCard").scrollIntoView({ block: "center" });
      } else if (item.verdict === "routine") {
        expandedRows.add(item.noteId);
        renderRoutine();
        document.querySelector(`.row[data-note-id="${item.noteId}"]`)?.scrollIntoView({
          block: "center",
        });
      } else {
        element("normalize").scrollIntoView();
      }
    });
    line.append(target, ` ${item.applyError}`);
    container.append(line);
  }
}

/* ---------- re-target section ---------- */

function renderRetargetBanner(): void {
  const container = element("retargetBanner");
  const list = retargetItems();
  if (list.length === 0) {
    container.innerHTML =
      '<div class="empty-state"><div class="empty-title">Nothing to re-target</div><p>No card\'s targeted senses were affected by this dictionary update.</p></div>';
    return;
  }

  const byConfidence: Record<SuggestionConfidence | "none", ReviewItem[]> = {
    high: [],
    medium: [],
    none: [],
  };
  for (const item of list) {
    byConfidence[item.suggestion?.confidence ?? "none"].push(item);
  }
  const undecidedHigh = byConfidence.high.filter((item) => !item.decision && !item.applied);
  const parts: string[] = [];
  if (byConfidence.high.length) {
    parts.push(`<span class="conf-dot high"></span> ${byConfidence.high.length} high`);
  }
  if (byConfidence.medium.length) {
    parts.push(`<span class="conf-dot medium"></span> ${byConfidence.medium.length} medium`);
  }
  if (byConfidence.none.length) parts.push(`${byConfidence.none.length} without AI`);

  const suggested = list.filter((item) => item.suggestion).length;
  container.innerHTML = `
    <div class="banner banner-ai">
      <div class="banner-text">
        <strong>✨ ${
    escapeHTML(meta.modelConfigurationIds.join(", ") || "evaluated operation defaults")
  }</strong> pre-worked ${suggested} of ${list.length}
        · ${parts.join(" · ")}
      </div>
      <button class="btn-ai" id="acceptHighButton" ${undecidedHigh.length === 0 ? "disabled" : ""}>
        ✓ Accept ${undecidedHigh.length} high-confidence
      </button>
    </div>`;
  element("acceptHighButton")?.addEventListener("click", () => {
    const targets = byConfidence.high.filter((item) => !item.decision && !item.applied);
    const entries: DecisionUpdate[] = targets.map((item) => {
      const suggestion = item.suggestion!;
      return {
        noteId: item.noteId,
        record: {
          decision: "accept",
          senses: suggestion.senses,
          hint: suggestion.defaultHint,
          resolvedBy: "ai",
          decidedAt: new Date().toISOString(),
        },
      };
    });
    focusNoteId = null;
    postDecisions(entries, { toast: `Accepted ${targets.length} high-confidence suggestions` });
  });
}

function senseTags(view: SenseView): string {
  const tags: string[] = [];
  if (view.wasTargeted) {
    tags.push(
      '<span class="chip chip-warn" title="This card was testing this sense"><span class="was-dot"></span>was testing</span>',
    );
  }
  if (view.isNew) tags.push('<span class="chip chip-ok">new</span>');
  else if (view.fromOldSense !== undefined) {
    tags.push(`<span class="chip chip-accent">was S${view.fromOldSense}</span>`);
  }
  if (view.segments) tags.push('<span class="chip">reworded</span>');
  return tags.join("");
}

function renderFocusCard(): void {
  const container = element("focusWrap");
  const list = retargetItems();
  if (list.length === 0) {
    container.innerHTML = "";
    return;
  }
  if (focusNoteId === null || !list.some((item) => item.noteId === focusNoteId)) {
    focusNoteId = list.find((item) => !item.decision && !item.applied)?.noteId ??
      list.find((item) => item.applyError)?.noteId ?? null;
  }
  if (focusNoteId === null) {
    container.innerHTML = `<div class="section-clear">Re-target: ${statusSummary(list)}</div>`;
    return;
  }

  const item = itemsByNoteId.get(focusNoteId)!;
  const work = getWorking(item);
  const { senses, matchesAI } = reviewedSelection(item, work);
  const newKey = computeKey(item, senses);
  const suggestion = item.suggestion;
  const index = list.indexOf(item);
  const decidedCount = list.filter((entry) => entry.decision || entry.applied).length;

  const senseRows = item.senseViews.map((view) => {
    const selected = work.senses.has(view.number);
    const textHTML = view.segments ? segmentsHTML(view.segments) : escapeHTML(view.text);
    return `
      <label class="sense-option ${selected ? "selected" : ""}" data-sense="${view.number}">
        <input type="checkbox" ${selected ? "checked" : ""} ${
      item.fixedSense !== undefined || item.applied ? "disabled" : ""
    } tabindex="-1">
        <span class="sense-num">${view.number}.</span>
        <span class="sense-text">${textHTML}</span>
        <span class="sense-tags">${senseTags(view)}</span>
      </label>`;
  }).join("");

  const removedRows = item.removedSenses.map((sense) => `
    <div class="sense-option ghost">
      <span></span>
      <span class="sense-num">✕</span>
      <span class="sense-text">${escapeHTML(sense.text)}</span>
      <span class="sense-tags"><span class="chip chip-bad">removed${
    sense.wasTargeted ? " — was testing" : ""
  }</span></span>
    </div>`).join("");

  const aiPanel = suggestion !== null
    ? `
      <div class="ai-panel ${matchesAI ? "" : "ai-overridden"}">
        <div class="ai-head">
          ✨ AI suggestion ${matchesAI ? "" : '(edited — <a href="#" id="resetToAI">reset</a>)'}
          <span class="chip chip-ai" style="border:0;background:none;padding:0"><span class="conf-dot ${suggestion.confidence}"></span>${suggestion.confidence}</span>
          <span class="ai-model">${escapeHTML(suggestion.modelConfigurationIds.join(", "))}</span>
        </div>
        <div class="ai-reason">${escapeHTML(suggestion.explanation)}</div>
      </div>`
    : `
      <div class="ai-panel">
        <div class="ai-head">No AI suggestion <a href="#" id="runAI" style="margin-left:auto">✨ run now</a></div>
        <div class="ai-reason">${
      item.fixedSense !== undefined
        ? escapeHTML(item.detail)
        : "Select the senses for this card manually, or run the AI for this card."
    }</div>
      </div>`;

  const hintValue = work.hint;
  const hintChips = [];
  if (suggestion?.aiHint && suggestion.aiHint !== hintValue) {
    hintChips.push(
      `<button type="button" class="chip chip-ai chip-button" id="useAIHint" title="Use the AI-generated hint">✨ <span lang="ja">${
        escapeHTML(suggestion.aiHint)
      }</span></button>`,
    );
  }
  if (item.hint && item.hint !== hintValue) {
    hintChips.push(
      `<button type="button" class="chip chip-button" id="useCardHint" title="Restore the hint currently on the card"><span lang="ja">${
        escapeHTML(item.hint)
      }</span></button>`,
    );
  }

  container.innerHTML = `
    <article class="focus-card" id="focusCard">
      <div class="focus-head">
        <h3 class="focus-word" lang="ja">${escapeHTML(item.word)}</h3>
        <div class="focus-chips">
          <span class="chip">${escapeHTML(reasonTitle(item.reason))}</span>
          <span class="chip">${item.oldSenseCount} → ${item.senseViews.length} senses</span>
          ${
    suggestion
      ? `<span class="chip chip-ai"><span class="conf-dot ${suggestion.confidence}"></span>✨ ${suggestion.confidence} confidence</span>`
      : ""
  }
          ${statusChip(item)}
        </div>
        <span class="focus-counter">${index + 1} of ${list.length} · ${decidedCount} decided</span>
      </div>
      <div class="key-transition">
        <span class="key-old">${escapeHTML(item.key)}</span>
        <span class="key-arrow">→</span>
        <span class="key-new">${
    newKey === item.key
      ? escapeHTML(newKey) + '<span style="color:var(--faint)"> (unchanged)</span>'
      : keyDiffHTML(item.key, newKey)
  }</span>
      </div>
      ${readingTransitionHTML(item)}
      <div class="evidence">
        <div class="evidence-label">Mined context</div>
        <div class="evidence-context" lang="ja">${
    item.fullContext
      ? renderContextHTML(item.fullContext)
      : '<span style="color:var(--faint);font-size:13px">(no context stored on this card)</span>'
  }</div>
        <div class="evidence-meta">Hint on card: ${
    item.hint ? `<span lang="ja">${escapeHTML(item.hint)}</span>` : "none"
  }</div>
      </div>
      <div class="focus-body">
        <div>
          <div class="panel-label">${
    item.fixedSense !== undefined
      ? `Sense ${item.fixedSense} selected by spelling`
      : 'Senses this card should test <span class="label-extra">(press <kbd>1</kbd>–<kbd>9</kbd>)</span>'
  }</div>
          <div class="sense-picker">${senseRows}${removedRows}</div>
          <div class="all-senses-note">${
    senses.length === 0 ? "<strong>All senses apply</strong> — key gets no sense list." : "&nbsp;"
  }</div>
        </div>
        ${aiPanel}
        <div class="hint-row">
          <label for="hintInput">Hint</label>
          <input id="hintInput" lang="ja" value="${escapeHTML(hintValue)}"
                 placeholder="e.g. 変化に富む">
          ${hintChips.join("")}
        </div>
      </div>
      <div class="focus-actions">
        <button class="btn-primary" id="acceptButton" ${
    item.applied ? "disabled" : ""
  }>✓ Accept <kbd style="background:rgb(255 255 255 / .2);border-color:rgb(255 255 255 / .35);color:#fff">⏎</kbd></button>
        <button id="holdButton" ${item.applied ? "disabled" : ""}>Hold <kbd>x</kbd></button>
        <button id="skipButton">Skip <kbd>s</kbd></button>
        <div class="spacer"></div>
        <a class="open-anki-link" id="openAnkiLink" href="/api/open-notes?noteId=${item.noteId}"
          title="Open this note in the Anki card browser">Open in Anki</a>
        <button id="rejectButton" ${
    item.applied ? "disabled" : ""
  } title="Leave this card untouched by this update">Reject</button>
      </div>
    </article>`;

  wireFocusCard(item, work);
}

function wireFocusCard(item: ReviewItem, work: WorkingSelection): void {
  const container = element("focusWrap");
  for (const option of container.querySelectorAll<HTMLElement>(".sense-option[data-sense]")) {
    option.addEventListener("click", (event) => {
      event.preventDefault();
      toggleSense(item, Number(option.dataset.sense));
    });
  }
  container.querySelector("#resetToAI")?.addEventListener("click", (event) => {
    event.preventDefault();
    resetToSuggestion(item);
  });
  container.querySelector("#runAI")?.addEventListener("click", async (event) => {
    event.preventDefault();
    (event.currentTarget as HTMLElement).textContent = "✨ running…";
    try {
      const { suggestion } = await api<{ suggestion: Suggestion }>("/api/suggest", {
        noteId: item.noteId,
      });
      item.suggestion = suggestion;
      working.delete(item.noteId);
      renderAll();
      showToast(`AI suggestion ready for ${item.word}`);
    } catch (error) {
      showToast(`AI failed: ${errorMessage(error)}`);
      renderAll();
    }
  });
  container.querySelector("#useAIHint")?.addEventListener("click", () => {
    work.hint = item.suggestion!.aiHint!;
    renderAll();
  });
  container.querySelector("#useCardHint")?.addEventListener("click", () => {
    work.hint = item.hint;
    renderAll();
  });
  const hintInput = container.querySelector<HTMLInputElement>("#hintInput")!;
  hintInput.addEventListener("input", () => {
    work.hint = hintInput.value;
  });
  hintInput.addEventListener("change", () => renderFocusCard());
  hintInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      acceptFocus();
    }
    event.stopPropagation();
  });
  container.querySelector("#acceptButton")!.addEventListener("click", acceptFocus);
  container.querySelector("#holdButton")!.addEventListener("click", () =>
    decide(item, {
      decision: "hold",
      senses: null,
      hint: null,
      resolvedBy: "human",
      decidedAt: new Date().toISOString(),
    }));
  container.querySelector("#skipButton")!.addEventListener("click", () => {
    focusNoteId = nextUndecidedRetarget(item.noteId)?.noteId ?? focusNoteId;
    renderAll();
  });
  container.querySelector("#rejectButton")!.addEventListener("click", () =>
    decide(item, {
      decision: "reject",
      senses: null,
      hint: null,
      resolvedBy: "human",
      decidedAt: new Date().toISOString(),
    }));
  wireOpenInAnkiLink(container.querySelector<HTMLAnchorElement>("#openAnkiLink")!);
}

function toggleSense(item: ReviewItem, senseNumber: number): void {
  if (item.applied || item.fixedSense !== undefined) return;
  const work = getWorking(item);
  if (work.senses.has(senseNumber)) work.senses.delete(senseNumber);
  else work.senses.add(senseNumber);
  renderAll();
}

function acceptFocus(): void {
  if (focusNoteId === null) return;
  const item = itemsByNoteId.get(focusNoteId);
  if (!item || item.applied) return;
  const { senses, hint, matchesAI } = reviewedSelection(item, getWorking(item));
  decide(item, {
    decision: "accept",
    senses,
    hint,
    resolvedBy: item.suggestion === null ? "human" : (matchesAI ? "ai" : "ai-edited"),
    decidedAt: new Date().toISOString(),
  });
}

function renderRetargetQueue(): void {
  const container = element("retargetQueue");
  container.innerHTML = "";
  for (const item of retargetItems()) {
    let summary: string;
    if (item.decision?.decision === "accept") {
      const finalKey = computeKey(item, item.decision.senses ?? []);
      summary = `→ ${finalKey}${item.decision.hint ? ` · hint 「${item.decision.hint}」` : ""}`;
    } else if (item.suggestion) {
      const senses = item.suggestion.senses;
      const senseText = senses.length === 0 ? "all senses" : "senses " + senses.join(",");
      const hintText = item.suggestion.defaultHint
        ? (item.suggestion.defaultHint === item.hint
          ? "keep hint"
          : `hint 「${item.suggestion.defaultHint}」`)
        : (item.hint ? "drop hint" : "no hint");
      summary = `✨ suggests ${senseText} · ${hintText}`;
    } else {
      summary = item.detail;
    }

    const row = document.createElement("button");
    row.className = `queue-row ${item.noteId === focusNoteId ? "current" : ""} ${
      item.applied ? "decided" : ""
    }`;
    row.innerHTML = `
      ${statusChip(item)}
      <span class="q-word" lang="ja">${escapeHTML(item.word)}</span>
      <span class="q-summary">${escapeHTML(item.applyError ?? summary)}</span>
      <span class="q-side">${
      item.suggestion ? `<span class="conf-dot ${item.suggestion.confidence}"></span>` : ""
    }<span class="senses-pill">${item.oldSenseCount}→${item.senseViews.length}</span></span>`;
    row.addEventListener("click", () => {
      focusNoteId = item.noteId;
      renderAll();
      element("focusCard")?.scrollIntoView({ block: "nearest" });
    });
    container.append(row);
  }
}

/* ---------- routine section ---------- */

function renderRoutine(): void {
  const banner = element("routineBanner");
  const container = element("routineGroups");
  const list = routineItems();
  container.innerHTML = "";
  if (list.length === 0) {
    banner.innerHTML =
      '<div class="empty-state"><div class="empty-title">No routine updates</div><p>Every changed entry needed either nothing or a closer look.</p></div>';
    return;
  }

  const held = list.filter((item) => reviewStatus(item) === "Held");
  banner.innerHTML = `
    <div class="banner">
      <div class="banner-text"><strong>${statusSummary(list)}</strong>
        Skim the changes and hold anything that looks off.</div>
      <button id="stageAllButton" ${held.length === 0 ? "disabled" : ""}>Stage all</button>
    </div>`;
  element("stageAllButton")?.addEventListener("click", () => {
    const entries = held.map((item) => ({ noteId: item.noteId, record: null }));
    postDecisions(entries, { toast: "All routine updates staged" });
  });

  const byReason = new Map<string, ReviewItem[]>();
  for (const item of list) {
    const group = byReason.get(item.reason) ?? [];
    group.push(item);
    byReason.set(item.reason, group);
  }
  const order = [
    ...ROUTINE_GROUP_ORDER,
    ...[...byReason.keys()].filter((reason) => !ROUTINE_GROUP_ORDER.includes(reason)),
  ];

  for (const reason of order) {
    const groupItems = byReason.get(reason);
    if (!groupItems) continue;
    const labels = REASON_LABELS[reason] ?? {};
    const groupElement = document.createElement("div");
    groupElement.className = "group";
    const groupHeld = groupItems.filter((item) => reviewStatus(item) === "Held");
    const toHold = groupItems.filter((item) => !item.applied && reviewStatus(item) !== "Held");
    groupElement.innerHTML = `
      <div class="group-head">
        <h3>${escapeHTML(labels.title ?? reason)}</h3>
        <span class="chip">${groupItems.length}</span>
        <div class="group-actions">
          <button data-action="hold" ${toHold.length ? "" : "disabled"}>Hold all</button>
          <button data-action="stage" ${groupHeld.length === 0 ? "disabled" : ""}>Stage all</button>
        </div>
      </div>
      <p class="group-explain">${descriptionHTML(labels.explain ?? "")}</p>
      <div class="rows"></div>`;
    const rows = groupElement.querySelector<HTMLElement>(".rows")!;
    for (const item of groupItems) rows.append(routineRow(item));
    groupElement.querySelector('[data-action="hold"]')!.addEventListener(
      "click",
      () =>
        postDecisions(
          toHold.map((item) => ({
            noteId: item.noteId,
            record: {
              decision: "hold",
              senses: null,
              hint: null,
              resolvedBy: "human",
              decidedAt: new Date().toISOString(),
            },
          })),
          { toast: `Held ${toHold.length}` },
        ),
    );
    groupElement.querySelector('[data-action="stage"]')!.addEventListener(
      "click",
      () =>
        postDecisions(
          groupHeld.map((item) => ({ noteId: item.noteId, record: null })),
          { toast: "Staged" },
        ),
    );
    container.append(groupElement);
  }
}

function chipHTML(chip: ChangeChip): string {
  const kindClass = chip.kind.includes("added")
    ? "add"
    : chip.kind.includes("removed")
    ? "remove"
    : "";
  let body: string;
  if (chip.segments) {
    body = `<b>${escapeHTML(chip.label)}</b> ${segmentsSnippetHTML(chip.segments)}`;
  } else if (chip.kind === "form-metadata") {
    body = `<b>${escapeHTML(chip.label)}</b> <span lang="ja">${
      escapeHTML(chip.form ?? "")
    }</span> ${escapeHTML(chip.text ?? "")}`;
  } else if (chip.kind === "form-added" || chip.kind === "form-removed") {
    body = `${chip.label} <span lang="ja">${escapeHTML(chip.text)}</span>`;
  } else if (chip.kind === "reading") {
    body = `<b>reading</b> <span lang="ja">${renderReadingHTML(chip.text ?? "", false)}</span>`;
  } else if (chip.label) {
    body = `<b>${escapeHTML(chip.label)}</b> ${escapeHTML(truncate(chip.text ?? "", 42))}`;
  } else {
    body = escapeHTML(chip.text ?? "");
  }
  return `<span class="change-chip ${kindClass}">${body}</span>`;
}

function routineRow(item: ReviewItem): HTMLDivElement {
  const held = reviewStatus(item) === "Held";
  const row = document.createElement("div");
  row.className = `row ${held ? "held" : ""}`;
  row.dataset.noteId = String(item.noteId);

  const anchorUsage = item.key.split("|")[1]?.trim().split(";")[0];
  const senseSuffix = anchorUsage?.split(":")[1];
  const keySuffix = item.proposedKey
    ? "key updated"
    : (senseSuffix === undefined ? "" : `#${senseSuffix}`);
  const chips = item.changeChips.slice(0, 2).map(chipHTML).join("");
  const more = item.changeChips.length > 2
    ? `<span class="more-chip">+${item.changeChips.length - 2} more</span>`
    : "";
  const expanded = expandedRows.has(item.noteId);

  row.innerHTML = `
    <div class="row-main">
      <button class="state-toggle" title="${
    item.applied
      ? "Applied"
      : held
      ? "Held — click to stage the update"
      : "Staged to update — click to hold"
  }" ${item.applied ? "disabled" : ""}>${statusChip(item)}</button>
      <span class="row-word" lang="ja">${escapeHTML(item.word)}<span class="row-key-suffix">${
    escapeHTML(keySuffix)
  }</span></span>
      <span class="row-changes">${chips}${more}</span>
      <span class="senses-pill">${item.oldSenseCount}→${item.senseViews.length}</span>
      <button class="disclose">${expanded ? "▲ close" : "▼ diff"}</button>
    </div>
    ${expanded ? routineDetail(item) : ""}`;

  addHiddenReadingExpandos(row);
  row.querySelector(".state-toggle")!.addEventListener("click", (event) => {
    event.stopPropagation();
    if (item.applied) return;
    if (held) {
      decide(item, null, { advance: false });
    } else {
      decide(item, {
        decision: "hold",
        senses: null,
        hint: null,
        resolvedBy: "human",
        decidedAt: new Date().toISOString(),
      }, { advance: false });
    }
  });
  row.querySelector(".row-main")!.addEventListener("click", () => {
    if (expandedRows.has(item.noteId)) expandedRows.delete(item.noteId);
    else expandedRows.add(item.noteId);
    renderAll();
  });
  return row;
}

/** Adds the same search-only reading control as the Miwake Card back template. */
function addHiddenReadingExpandos(parent: ParentNode): void {
  for (const entry of parent.querySelectorAll(".miwake-dictionary-entry")) {
    entry.classList.remove("show-hidden-readings");

    const button = document.createElement("button");
    button.className = "expando toggle-hidden-readings";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "Show hidden readings");
    button.setAttribute("title", "Show hidden readings");
    button.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>';
    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") === "false";
      button.setAttribute("aria-expanded", String(expanded));
      entry.classList.toggle("show-hidden-readings", expanded);
    });
    entry.append(button);
  }
}

function routineDetail(item: ReviewItem): string {
  const lines = item.changeChips.filter((chip) => chip.kind !== "reading").map((chip) => `
    <div class="detail-change-line">
      <span class="line-label">${escapeHTML(chip.label)}</span>
      <span>${changeChipDetailHTML(chip)}</span>
    </div>`).join("");
  const proposedKeyLine = item.proposedKey
    ? `<div class="detail-change-line"><span class="line-label">key</span><span>${
      keyDiffHTML(item.key, item.proposedKey)
    }</span></div>`
    : "";
  return `
    <div class="row-detail">
      <div class="detail-changes">${proposedKeyLine}${readingTransitionHTML(item)}${lines}</div>
      <details>
        <summary>Show full entries (untargeted senses dimmed as on cards)</summary>
        <div class="entries-compare">
          <div class="entry-pane"><div class="pane-title">On card now</div>${
    markTargets(item.currentEntryHTML, item.key)
  }</div>
          <div class="entry-pane"><div class="pane-title">New JMDict</div>${
    markTargets(item.latestEntryHTML, item.proposedKey ?? item.key)
  }</div>
        </div>
      </details>
    </div>`;
}

function changeChipDetailHTML(chip: ChangeChip): string {
  if (chip.segments) return segmentsHTML(chip.segments);
  if (chip.kind === "form-metadata") {
    return `<span lang="ja">${escapeHTML(chip.form ?? "")}</span> ${escapeHTML(chip.text ?? "")}`;
  }
  return escapeHTML(chip.text ?? "");
}

function markTargets(entryHTML: string | null, key: string): string {
  const doc = new DOMParser().parseFromString(entryHTML || "", "text/html");
  const parsedKey = parseKey(key);
  if (parsedKey === null) return doc.body.innerHTML;

  const entries = [...doc.querySelectorAll(".miwake-dictionary-entry")];
  if (entries.length !== parsedKey.usages.length) return doc.body.innerHTML;
  for (const [entryIndex, entry] of entries.entries()) {
    const senseNumbers = parsedKey.usages[entryIndex].senseNumbers;
    for (
      const [senseIndex, sense] of [...entry.querySelectorAll(":scope > .senses > li")].entries()
    ) {
      if (senseNumbers === null || senseNumbers.includes(senseIndex + 1)) {
        sense.classList.add("relevant");
      }
    }
  }
  return doc.body.innerHTML;
}

/* ---------- normalize & exceptions ---------- */

function renderNormalize(): void {
  const container = element("normalizeBody");
  const list = normalizeItems();
  if (list.length === 0) {
    container.innerHTML =
      '<div class="empty-state"><div class="empty-title">No normalization updates</div><p>No representation-only cleanup is needed this run.</p></div>';
    return;
  }
  const byReason = new Map<string, ReviewItem[]>();
  for (const item of list) {
    const group = byReason.get(item.reason) ?? [];
    group.push(item);
    byReason.set(item.reason, group);
  }
  const orderedReasons = [
    "encoding-only",
    "key-format",
    ...[...byReason.keys()].filter((reason) =>
      reason !== "encoding-only" && reason !== "key-format"
    ),
  ];
  container.innerHTML = orderedReasons.flatMap((reason) => {
    const group = byReason.get(reason);
    if (group === undefined) return [];
    const applied = group.filter((item) => item.applied).length;
    const explanation = REASON_LABELS[reason]?.explain ?? group[0].detail;
    return [`
      <div class="normalize-strip">
        <strong>${escapeHTML(reasonTitle(reason))}: ${group.length} card${
      group.length === 1 ? "" : "s"
    }</strong>
        ${descriptionHTML(explanation)}${applied ? ` (${applied} already applied.)` : ""}
        <details>
          <summary>Show the ${group.length} word${group.length === 1 ? "" : "s"}</summary>
          <div class="normalize-words">${
      group.map((item) => `<span lang="ja">${escapeHTML(item.word)}</span>`).join("")
    }</div>
        </details>
      </div>`];
  }).join("");
}

function renderExceptions(): void {
  const container = element("exceptionsBody");
  const list = exceptionItems();
  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">No exceptions</div>
        <p>Deleted entries, removed spellings, and unparseable cards land here,</p>
        <p>with the note opened in Anki for manual handling.</p>
      </div>`;
    return;
  }
  container.innerHTML = "";
  const byReason = new Map<string, ReviewItem[]>();
  for (const item of list) {
    const group = byReason.get(item.reason) ?? [];
    group.push(item);
    byReason.set(item.reason, group);
  }
  const order = [
    ...EXCEPTION_GROUP_ORDER,
    ...[...byReason.keys()].filter((reason) => !EXCEPTION_GROUP_ORDER.includes(reason)),
  ];
  for (const reason of order) {
    const groupItems = byReason.get(reason);
    if (groupItems === undefined) continue;
    const labels = REASON_LABELS[reason];
    const groupElement = document.createElement("div");
    groupElement.className = "group exception-group";
    groupElement.innerHTML = `
      <div class="group-head">
        <h3>${escapeHTML(labels?.title ?? reason)}</h3>
        <span class="chip chip-bad">${groupItems.length}</span>
      </div>
      <p class="group-explain">${descriptionHTML(labels?.explain ?? groupItems[0].detail)}</p>
      <div class="rows"></div>`;
    const rows = groupElement.querySelector<HTMLElement>(".rows")!;
    if (reason === "duplicate-recognition-unit") {
      for (const group of duplicateGroups(groupItems)) rows.append(renderDuplicateGroup(group));
      container.append(groupElement);
      continue;
    }
    for (const item of groupItems) {
      const row = document.createElement("div");
      const parsedKey = parseKey(item.key);
      row.className = "row exception-row";
      row.innerHTML = `
        <div class="row-main">
          <span class="row-word" lang="ja">${escapeHTML(item.word)}</span>
          <span class="exception-detail">${exceptionDetailHTML(item)}</span>
          <span class="exception-action-links">${
        jmdictActionLinksHTML(parsedKey?.usages.map(({ jmdictId }) => jmdictId) ?? [])
      }</span>
          <a class="open-anki-link" data-open href="/api/open-notes?noteId=${item.noteId}"
            title="Open this note in the Anki card browser">Open in Anki</a>
        </div>`;
      for (const link of row.querySelectorAll<HTMLAnchorElement>("[data-open]")) {
        wireOpenInAnkiLink(link);
      }
      rows.append(row);
    }
    container.append(groupElement);
  }
}

/* ---------- apply ---------- */

function applyableItems(): ReviewItem[] {
  return items.filter((item) => {
    const status = reviewStatus(item);
    return item.verdict !== "exception" && (status === "Staged" || status === "Failed");
  });
}

function openApplyDialog(): void {
  const dialog = element<HTMLDialogElement>("applyDialog");
  const summary = element("applySummary");
  const results = element("applyResults");
  const confirm = element<HTMLButtonElement>("applyConfirm");
  const targets = applyableItems();
  const counts: Record<Verdict, number> = {
    unchanged: 0,
    normalize: 0,
    routine: 0,
    retarget: 0,
    exception: 0,
  };
  for (const item of targets) ++counts[item.verdict];
  const readingUpdates = targets.filter((item) => item.proposedReading !== null).length;
  const hintRemovals =
    targets.filter((item) =>
      item.verdict === "routine" && item.changeChips.some((chip) => chip.kind === "hint-removed")
    ).length;

  summary.innerHTML = `
    This writes to <strong>${escapeHTML(ankiTargetLabel())}</strong> via
    <code>${escapeHTML(meta.ankiConnectURL)}</code>:
    <div class="apply-target-query">Query: <code>${escapeHTML(meta.query)}</code> ·
      ${meta.scannedCount.toLocaleString()} notes scanned</div>
    <ul>
      ${
    counts.retarget
      ? `<li><strong>${counts.retarget}</strong> re-targeted (key/hint/entry)</li>`
      : ""
  }
      ${
    counts.routine
      ? `<li><strong>${counts.routine}</strong> routine managed-field refreshes</li>`
      : ""
  }
      ${
    counts.normalize ? `<li><strong>${counts.normalize}</strong> encoding normalizations</li>` : ""
  }
      ${hintRemovals ? `<li><strong>${hintRemovals}</strong> redundant hints to remove</li>` : ""}
      ${
    readingUpdates
      ? `<li><strong>${readingUpdates}</strong> ${
        readingUpdates === 1
          ? "includes a reviewed Reading boundary update"
          : "include reviewed Reading boundary updates"
      }</li>`
      : ""
  }
    </ul>
    Each note is re-checked against its analysis snapshot right before writing; anything that
    changed in Anki meanwhile is skipped.`;
  results.hidden = true;
  results.innerHTML = "";
  confirm.disabled = targets.length === 0;
  confirm.textContent = `Apply ${targets.length}`;
  confirm.onclick = () => runApply(targets);
  dialog.showModal();
}

async function runApply(targets: ReviewItem[]): Promise<void> {
  const confirm = element<HTMLButtonElement>("applyConfirm");
  const results = element("applyResults");
  confirm.disabled = true;
  confirm.textContent = "Applying…";
  try {
    const { results: applyResults } = await api<{ results: ApplyResultPayload[] }>("/api/apply", {
      noteIds: targets.map((item) => item.noteId),
    });
    let succeeded = 0;
    results.hidden = false;
    results.innerHTML = "";
    for (const result of applyResults) {
      const item = itemsByNoteId.get(result.noteId)!;
      if (result.ok) {
        ++succeeded;
        delete item.applyError;
        item.applied = { wroteFields: result.wroteFields ?? [] };
        const line = document.createElement("div");
        line.className = "apply-result";
        line.innerHTML = `✅ <span lang="ja">${
          escapeHTML(item?.word ?? result.noteId)
        }</span> <span style="color:var(--faint)">${
          (result.wroteFields ?? []).join(", ") || "no change needed"
        }</span>`;
        results.append(line);
      } else {
        item.applyError = result.error ?? "Apply failed.";
        const line = document.createElement("div");
        line.className = "apply-result failed";
        line.innerHTML = `❌ <span lang="ja">${escapeHTML(item?.word ?? result.noteId)}</span> ${
          escapeHTML(result.error ?? "failed")
        }`;
        results.append(line);
      }
    }
    confirm.textContent = `${succeeded}/${applyResults.length} applied`;
    if (succeeded < applyResults.length) {
      results.querySelector(".failed")?.scrollIntoView({ block: "nearest" });
      focusNoteId = retargetItems().find((item) => item.applyError)?.noteId ?? focusNoteId;
    }
    renderAll();
  } catch (error) {
    results.hidden = false;
    results.innerHTML = `<div class="apply-result failed">❌ ${
      escapeHTML(errorMessage(error))
    }</div>`;
    confirm.textContent = "Apply failed";
  }
}

/* ---------- toast ---------- */

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(
  message: string,
  { undoable = false }: { undoable?: boolean } = {},
): void {
  const toast = element("toast");
  element("toastMessage").textContent = message;
  element<HTMLButtonElement>("toastUndo").hidden = !undoable;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
}

/* ---------- keyboard ---------- */

document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (document.querySelector("dialog[open]")) return;

  switch (event.key) {
    case "?":
      element<HTMLDialogElement>("helpDialog").showModal();
      return;
    case "z":
      undo();
      return;
  }

  const focusItem = focusNoteId === null ? undefined : itemsByNoteId.get(focusNoteId);
  if (!focusItem || !isInViewport(element("focusCard"))) return;

  switch (event.key) {
    case "Enter":
      event.preventDefault();
      acceptFocus();
      return;
    case "x":
      decide(focusItem, {
        decision: "hold",
        senses: null,
        hint: null,
        resolvedBy: "human",
        decidedAt: new Date().toISOString(),
      });
      return;
    case "s":
      focusNoteId = nextUndecidedRetarget(focusNoteId)?.noteId ?? focusNoteId;
      renderAll();
      return;
    case "a":
      resetToSuggestion(focusItem);
      return;
    case "h":
      element("hintInput")?.focus();
      event.preventDefault();
      return;
    case "j":
    case "ArrowRight":
      moveFocus(1);
      event.preventDefault();
      return;
    case "k":
    case "ArrowLeft":
      moveFocus(-1);
      event.preventDefault();
      return;
  }
  if (/^[1-9]$/.test(event.key)) {
    const senseNumber = Number(event.key);
    if (senseNumber <= focusItem.senseViews.length) toggleSense(focusItem, senseNumber);
  }
});

function moveFocus(delta: number): void {
  const list = retargetItems();
  if (list.length === 0) return;
  const index = list.findIndex((item) => item.noteId === focusNoteId);
  focusNoteId = list[(index + delta + list.length) % list.length].noteId;
  renderAll();
}

function isInViewport(element: Element | null): boolean {
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  return rect.bottom > 90 && rect.top < globalThis.innerHeight * 0.8;
}

/* ---------- boot ---------- */

function renderAll(): void {
  renderHeader();
  renderRetargetBanner();
  renderFocusCard();
  renderRetargetQueue();
  renderRoutine();
  renderNormalize();
  renderExceptions();
}

async function boot(): Promise<void> {
  try {
    const state = await api<ReviewPayload>("/api/state");
    meta = state.meta;
    items = state.items;
    itemsByNoteId.clear();
    for (const item of state.items) itemsByNoteId.set(item.noteId, item);
  } catch (error) {
    const errorBox = element("loadError");
    errorBox.hidden = false;
    errorBox.textContent = `Could not load the review data: ${errorMessage(error)}`;
    return;
  }

  element("main").hidden = false;
  element("footer").hidden = false;
  element("sectionNav").hidden = false;
  document.querySelector<HTMLElement>(".progress-cluster")!.hidden = false;
  document.querySelector<HTMLElement>(".topbar-actions")!.hidden = false;

  element("undoButton").addEventListener("click", undo);
  element("helpButton").addEventListener(
    "click",
    () => element<HTMLDialogElement>("helpDialog").showModal(),
  );
  element("applyButton").addEventListener("click", openApplyDialog);
  element("applyCancel").addEventListener(
    "click",
    () => element<HTMLDialogElement>("applyDialog").close(),
  );
  element("toastUndo").addEventListener("click", () => {
    element("toast").classList.remove("show");
    undo();
  });
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  renderAll();
}

await boot();
