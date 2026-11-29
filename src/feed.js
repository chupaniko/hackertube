import { mountPlayer } from "./player.js";
import { youtubeId } from "./catalog.js";

const HISTORY_LIMIT = 100;
let feedId = 0;
const viewedDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export function mountFeed(root, rotation, { onWatched, onArchive, createPlayer = mountPlayer }) {
  const document = root.ownerDocument;
  const window = document.defaultView;
  const create = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };

  const feed = create("div", "ht-feed");
  feed.tabIndex = 0;
  const label = create("span", "", "Лента Hackertube");
  label.id = `ht-feed-label-${++feedId}`;
  label.hidden = true;
  feed.setAttribute("role", "region");
  feed.setAttribute("aria-labelledby", label.id);
  feed.append(label);
  const empty = create("p", "ht-empty", "В каталоге нет активных роликов.");
  const cards = new Map();
  const history = [];
  let cursor = -1;
  let preview;
  let windowEntries = [];
  let settleTimer;
  let unmountPlayer;
  let playing;
  let viewportHeight;
  let disposed = false;
  let cardId = 0;

  function buildCard(entry) {
    const { video } = entry;
    const videoId = youtubeId(video.url);
    const slide = create("section", "ht-slide");
    const gutterLeft = create("div", "ht-gutter");
    const gutterRight = create("div", "ht-gutter");
    const stage = create("div", "ht-stage");
    const poster = create("img", "ht-poster");
    poster.alt = "";
    poster.loading = "lazy";
    poster.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const playerHost = create("div", "ht-player");
    stage.append(poster, playerHost);
    const message = create("p", "ht-message", "Загрузка YouTube…");
    message.hidden = true;
    const footer = create("footer", "ht-footer");

    const actions = create("div", "ht-actions");
    const count = create("button", "ht-record", "Done");
    const archive = create("button", "ht-archive", "Archive");
    const stats = create("div", "ht-stats");
    const views = create("span", "ht-view-count");
    const lastViewed = create("span", "ht-last-viewed");
    stats.append(views, lastViewed);

    function updateStats({ viewCount, lastViewedAt }) {
      const date = lastViewedAt ? viewedDate.format(new Date(lastViewedAt)).replaceAll("/", "-") : "—";
      views.textContent = `viewed times ${viewCount}`;
      lastViewed.textContent = `last viewed ${date}`;
    }

    updateStats(video);
    const status = create("span", "ht-status");
    status.setAttribute("aria-live", "polite");
    if (entry.marked) status.textContent = "Marked as viewed";

    async function save(button, update, failureMessage) {
      if (entry.pending || !rotation.isAvailable(video)) return;
      entry.pending = true;
      if (document.activeElement === button) feed.focus({ preventScroll: true });
      updateMark();
      try {
        const progress = await update(video);
        Object.assign(video, progress);
        if (button === count) entry.marked = true;
        status.textContent = entry.marked ? "Marked as viewed" : "";
        if (!disposed) {
          const next = button === archive && history[cursor] === entry
            ? neighbor(1) ?? nextPreview() ?? neighbor(-1)
            : undefined;
          if (next) showEntry(next);
          else layout();
        }
      } catch (error) {
        status.textContent = error.message || failureMessage;
      } finally {
        entry.pending = false;
        cards.get(entry)?.updateMark();
      }
    }

    function record() {
      if (!entry.marked) return save(count, onWatched, "Не удалось сохранить просмотр.");
    }

    function updateMark() {
      archive.hidden = !rotation.isAvailable(video);
      count.hidden = entry.marked || archive.hidden;
      count.disabled = archive.disabled = entry.pending;
    }

    updateMark();
    count.addEventListener("click", record);
    archive.addEventListener("click", () => save(archive, onArchive, "Не удалось архивировать ролик."));
    actions.append(count, archive, status);
    const word = typeof video.word === "string" ? video.word.trim() : "";
    if (word) {
      const hint = create("span", "ht-word-hint");
      const button = create("button", "ht-word-button", "?");
      const tooltip = create("span", "ht-word-tooltip", word);
      tooltip.id = `${label.id}-word-${++cardId}`;
      tooltip.setAttribute("role", "tooltip");
      button.setAttribute("aria-labelledby", tooltip.id);
      button.addEventListener("click", () => hint.classList.toggle("is-open"));
      button.addEventListener("blur", () => hint.classList.remove("is-open"));
      button.addEventListener("keydown", (event) => {
        if (event.key === "Escape") button.blur();
      });
      hint.append(button, tooltip);
      actions.append(hint);
    }
    footer.append(message, actions, stats);
    slide.append(gutterLeft, stage, gutterRight, footer);
    return { slide, playerHost, message, record, updateStats, updateMark };
  }

  function neighbor(direction) {
    for (let i = cursor + direction; i >= 0 && i < history.length; i += direction) {
      if (rotation.isAvailable(history[i].video)) return history[i];
    }
    return undefined;
  }

  function nextPreview() {
    const video = rotation.peek();
    if (!video) return undefined;
    if (preview?.video !== video) preview = { video, marked: false, pending: false };
    return preview;
  }

  function addToHistory(entry) {
    rotation.consume(entry.video);
    history.push(entry);
    if (history.length > HISTORY_LIMIT + 1) history.shift();
    cursor = history.length - 1;
    preview = undefined;
  }

  function stopPlayer() {
    unmountPlayer?.();
    unmountPlayer = undefined;
    playing = undefined;
  }

  function playCurrent() {
    const current = history[cursor];
    if (!current || playing === current || document.hidden || !feed.clientHeight) return;
    stopPlayer();
    const { playerHost, message, record } = cards.get(current);
    message.hidden = true;
    playing = current;
    const video = { ...current.video, id: youtubeId(current.video.url) };
    unmountPlayer = createPlayer(playerHost, video, {
      onWatched: record,
      onError: (text) => {
        message.textContent = text;
        message.hidden = false;
      },
    });
  }

  function layout() {
    if (disposed) return;
    if (cursor === -1) {
      const first = nextPreview();
      if (first) addToHistory(first);
    }

    let current = history[cursor];
    const previous = neighbor(-1);
    const next = current && (neighbor(1) ?? nextPreview());
    if (current && !rotation.isAvailable(current.video) && !previous && !next) {
      history.length = 0;
      cursor = -1;
      current = undefined;
      stopPlayer();
    }

    windowEntries = [previous, current, next].filter(Boolean);
    for (const [entry, card] of cards) {
      if (!windowEntries.includes(entry)) {
        card.slide.remove();
        cards.delete(entry);
      }
    }

    let before = null;
    for (const entry of windowEntries.slice().reverse()) {
      let card = cards.get(entry);
      if (!card) {
        card = buildCard(entry);
        cards.set(entry, card);
        feed.insertBefore(card.slide, before);
      }
      card.updateStats(entry.video);
      card.updateMark();
      before = card.slide;
    }

    feed.hidden = !current;
    empty.hidden = !!current;
    viewportHeight = feed.clientHeight;
    if (current && feed.clientHeight) {
      feed.scrollTop = cards.get(current).slide.offsetTop;
      playCurrent();
    } else {
      stopPlayer();
    }
  }

  function showEntry(entry) {
    stopPlayer();
    const index = history.indexOf(entry);
    if (index >= 0) cursor = index;
    else addToHistory(entry);
    layout();
  }

  function settle() {
    if (disposed || feed.hidden || !feed.clientHeight) return;
    const next = windowEntries[Math.round(feed.scrollTop / feed.clientHeight)];
    const current = history[cursor];
    if (next && next !== current && rotation.isAvailable(next.video)) {
      showEntry(next);
    } else if (next && !rotation.isAvailable(next.video) && next !== current) {
      layout();
    } else {
      playCurrent();
    }
  }

  function onScroll() {
    const current = history[cursor];
    if (playing && current &&
        Math.abs(feed.scrollTop - cards.get(current).slide.offsetTop) > feed.clientHeight / 2) {
      stopPlayer();
    }
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, 110);
  }

  function onVisibilityChange() {
    if (document.hidden) stopPlayer();
    else layout();
  }

  function onKeyDown(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (event.repeat) return;
    const index = windowEntries.indexOf(history[cursor]);
    const target = windowEntries[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!target) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    feed.scrollTo({ top: cards.get(target).slide.offsetTop, behavior: reducedMotion ? "instant" : "smooth" });
  }

  root.replaceChildren(feed, empty);
  feed.addEventListener("scroll", onScroll, { passive: true });
  feed.addEventListener("scrollend", settle);
  feed.addEventListener("keydown", onKeyDown);
  document.addEventListener("visibilitychange", onVisibilityChange);
  const sizeWatcher = new window.ResizeObserver(() => {
    if (feed.clientHeight !== viewportHeight) layout();
  });
  sizeWatcher.observe(feed);
  layout();

  return {
    refresh: layout,
    dispose() {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      sizeWatcher.disconnect();
      window.clearTimeout(settleTimer);
      stopPlayer();
      root.replaceChildren();
    },
  };
}
