const SLOT_ORDER = ["due", "due", "fresh", "due", "rotation"];
const LOOKAHEAD = 8;

function wordKey(video) {
  return (typeof video.word === "string"
    ? video.word.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").trim().replace(/\s+/g, " ")
    : "") || video.url;
}

function dueDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return value;
}

function localDay(now) {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function indexRound(videos, today) {
  const schedule = new Map();
  const viewedWords = new Set();
  for (const video of videos.values()) {
    const word = wordKey(video);
    const due = dueDate(video.srDue);
    if (!video.archived && due && (!schedule.has(word) || due < schedule.get(word))) schedule.set(word, due);
    if (video.viewCount) viewedWords.add(word);
  }

  const candidates = [];
  for (const video of videos.values()) {
    if (video.archived) continue;
    const word = wordKey(video);
    candidates.push({
      video, word, due: schedule.get(word),
      lastViewed: Date.parse(video.lastViewedAt) || 0,
      wordViewed: viewedWords.has(word),
    });
  }

  const tie = (a, b) => a.video.viewCount - b.video.viewCount || a.video.url.localeCompare(b.video.url);
  const byLastView = (a, b) => a.lastViewed - b.lastViewed || tie(a, b);
  const due = candidates.filter((row) => row.due && row.due <= today)
    .sort((a, b) => a.due.localeCompare(b.due) || byLastView(a, b));
  const fresh = candidates.filter((row) => !row.video.viewCount)
    .sort((a, b) => Number(a.wordViewed) - Number(b.wordViewed) || byLastView(a, b));
  // Unseen clips have their own lane. Reserve the rotation slot for the oldest previous views.
  const rotation = candidates.sort((a, b) =>
    Number(!a.lastViewed) - Number(!b.lastViewed) || byLastView(a, b));
  return Object.fromEntries(Object.entries({ due, fresh, rotation })
    .map(([name, rows]) => [name, { rows, cursor: 0 }]));
}

export function createRotation(initialVideos, getNow = () => new Date()) {
  const played = new Set();
  let videos = new Map(initialVideos.map((video) => [video.url, video]));
  let buckets;
  let day;
  let last;
  let slot = 0;

  function choose(bucket, avoid) {
    const { rows } = bucket;
    while (bucket.cursor < rows.length) {
      const { video } = rows[bucket.cursor];
      if (!video.archived && !played.has(video.url)) break;
      bucket.cursor++;
    }

    let first;
    let inspected = 0;
    for (let i = bucket.cursor; i < rows.length && inspected < LOOKAHEAD; i++) {
      const candidate = rows[i];
      const { video } = candidate;
      if (video.archived || played.has(video.url) || video.url === avoid) continue;
      if (candidate.word !== last?.word) return candidate;
      first ??= candidate;
      inspected++;
    }
    return first;
  }

  function nextCandidate(avoid) {
    const preferred = SLOT_ORDER[slot];
    const order = new Set([preferred, "due", "fresh", "rotation"]);
    for (const name of order) {
      const candidate = choose(buckets[name], avoid);
      if (candidate) return candidate.video;
    }
    return undefined;
  }

  return {
    peek() {
      const today = localDay(getNow());
      if (!buckets || today !== day) {
        day = today;
        buckets = indexRound(videos, day);
      }
      let video = nextCandidate(last?.url) ?? nextCandidate();
      if (!video && played.size) {
        played.clear();
        slot = 0;
        buckets = indexRound(videos, day);
        video = nextCandidate(last?.url) ?? nextCandidate();
      }
      return video;
    },

    consume(video) {
      played.add(video.url);
      last = { url: video.url, word: wordKey(video) };
      slot = (slot + 1) % SLOT_ORDER.length;
    },

    isAvailable(video) {
      const current = videos.get(video.url);
      return !!current && !current.archived;
    },

    replace(latest) {
      videos = new Map(latest.map((video) => {
        const existing = videos.get(video.url);
        if (!existing) return [video.url, video];
        for (const field of Object.keys(existing)) {
          if (!Object.hasOwn(video, field)) delete existing[field];
        }
        return [video.url, Object.assign(existing, video)];
      }));
      buckets = undefined;
    },
  };
}
