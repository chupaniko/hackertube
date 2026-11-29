import assert from "node:assert/strict";
import test from "node:test";
import { archiveVideo, parseCatalog, recordView } from "../src/catalog.js";
import { createRotation } from "../src/rotation.js";

function video(n, fields = {}) {
  return {
    url: "https://www.youtube.com/shorts/" + n.toString(36).padStart(11, "0"),
    title: "Test " + n, word: "word " + n, viewCount: 0,
    lastViewedAt: null, archived: false, ...fields,
  };
}

const today = () => new Date(2026, 10, 29, 12);
const seenToday = { viewCount: 1, lastViewedAt: "2026-11-29T10:00:00Z" };
const seenLongAgo = { viewCount: 1, lastViewedAt: "2026-10-01T10:00:00Z" };

function pick(rotation, count) {
  return Array.from({ length: count }, () => {
    const result = rotation.peek();
    assert(result);
    rotation.consume(result);
    return result.url;
  });
}

test("mixes due, new and previously viewed clips, then starts a new round", () => {
  const rows = [
    video(1, { ...seenToday, srDue: "2026-11-27" }),
    video(2, { ...seenToday, srDue: "2026-11-29" }),
    video(3, { srDue: "2026-12-01" }),
    video(4, { ...seenToday, srDue: "2026-11-29" }),
    video(5, seenLongAgo),
    video(6, { ...seenToday, archived: true, srDue: "2026-11-01" }),
  ];
  const rotation = createRotation(rows, today);
  assert.deepEqual(pick(rotation, 5), rows.slice(0, 5).map(row => row.url));
  assert.equal(pick(rotation, 1)[0], rows[0].url);
});

test("deprioritizes a second clip for the same normalized word", () => {
  const rows = [
    video(1, { word: " Don’t   mind ", srDue: "2026-11-20" }),
    video(2, { word: "DON'T MIND", srDue: "2026-12-20" }),
    video(3, { word: "today", srDue: "2026-11-29" }),
  ];
  assert.deepEqual(pick(createRotation(rows, today), 3), [rows[0].url, rows[2].url, rows[1].url]);
});

test("skips archived clips and preserves an unresolved or invalid date", () => {
  const rows = [video(1, seenToday), video(2, { ...seenToday, srDue: "2026-02-30" })];
  const rotation = createRotation(rows, today);
  assert.equal(pick(rotation, 1)[0], rows[0].url);
  rows[1].archived = true;
  assert.equal(pick(rotation, 1)[0], rows[0].url);
  rows[0].archived = true;
  assert.equal(rotation.peek(), undefined);
});

test("repicks the next preview after the JSON or local calendar day changes", () => {
  let now = today();
  const rows = [video(1, { ...seenToday, srDue: "2026-12-01" }), video(2)];
  const rotation = createRotation(rows, () => now);
  assert.equal(rotation.peek().url, rows[1].url);
  now = new Date(2026, 11, 1, 12);
  assert.equal(rotation.peek().url, rows[0].url);
  rotation.replace([video(1, seenToday), video(2, { srDue: "2026-11-01" })]);
  assert.equal(rotation.peek().url, rows[1].url);
});

test("recording a fifth watch preserves the due date and archives that URL", () => {
  const source = video(1, { srDue: "2026-11-29", viewCount: 4 });
  const rows = parseCatalog(JSON.stringify([source, video(2)]));
  assert.equal(recordView(rows, source.url, today()).viewCount, 5);
  assert.equal(rows[0].srDue, "2026-11-29");
  assert.equal(rows[0].archived, true);
  assert.equal(rows[1].viewCount, 0);
  assert.equal(createRotation(rows, today).peek().url, rows[1].url);
});

test("manual archive changes only the archive flag and skips the clip in rotation", () => {
  const source = video(1, { ...seenToday, srDue: "2026-11-29" });
  const other = video(2, seenLongAgo);
  const rows = parseCatalog(JSON.stringify([source, other]));
  const rotation = createRotation(rows, today);
  assert.equal(rotation.peek().url, source.url);

  archiveVideo(rows, source.url);

  assert.deepEqual(rows, [{ ...source, archived: true }, other]);
  assert.equal(rotation.peek().url, other.url);
});

test("visits 100000 available URLs once per round", () => {
  const total = 100000;
  const rows = Array.from({ length: total }, (_, i) => video(i, {
    word: "word " + (i % 900),
    srDue: i % 3 ? null : "2026-11-27",
    ...(i % 5 ? seenToday : {}),
  }));
  const rotation = createRotation(rows, today);
  const start = performance.now();
  const urls = pick(rotation, total);
  assert.equal(new Set(urls).size, total);
  assert.notEqual(rotation.peek().url, urls.at(-1));
  console.log(`100000 picks and the next round in ${Math.round(performance.now() - start)} ms`);
});
