export const CATALOG_PATH = "resources/hackertube/catalog.json";

const ARCHIVE_AFTER = 5;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);

export function youtubeId(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }

  if (!["http:", "https:"].includes(url.protocol)) return null;
  let id;
  if (url.hostname === "youtu.be") {
    id = url.pathname.slice(1);
  } else if (YOUTUBE_HOSTS.has(url.hostname)) {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else id = url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)\/?$/)?.[1];
  }
  return /^[\w-]{11}$/.test(id) ? id : null;
}

export function parseCatalog(text) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error("Каталог должен быть массивом.");

  const videos = new Map();
  for (const row of rows) {
    const id = youtubeId(row?.url);
    if (!id || typeof row.title !== "string") {
      throw new Error("В каталоге есть ролик без корректной ссылки YouTube или названия.");
    }

    const url = `https://www.youtube.com/shorts/${id}`;
    const viewCount = row.viewCount ?? 0;
    const lastViewedAt = row.lastViewedAt ?? null;
    const archived = row.archived ?? (viewCount >= ARCHIVE_AFTER);
    if (!Number.isSafeInteger(viewCount) || viewCount < 0 ||
        (lastViewedAt !== null && (typeof lastViewedAt !== "string" || !Number.isFinite(Date.parse(lastViewedAt)))) ||
        typeof archived !== "boolean") {
      throw new Error(`Некорректная история просмотров для ${url}.`);
    }
    if (!videos.has(url)) videos.set(url, { ...row, url, viewCount, lastViewedAt, archived });
  }
  return [...videos.values()];
}

function findVideo(videos, url) {
  const video = videos.find((row) => row.url === url);
  if (!video) throw new Error("Ролик больше не найден в каталоге.");
  return video;
}

export function archiveVideo(videos, url) {
  const video = findVideo(videos, url);
  video.archived = true;
  return video;
}

export function recordView(videos, url, now = new Date()) {
  const video = findVideo(videos, url);
  if (video.archived) return video;

  video.viewCount += 1;
  video.lastViewedAt = now.toISOString();
  if (video.viewCount >= ARCHIVE_AFTER) video.archived = true;
  return video;
}
