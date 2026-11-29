import { Component, ItemView, MarkdownRenderer, Platform, Plugin, TFile } from "obsidian";
import { archiveVideo, CATALOG_PATH, parseCatalog, recordView } from "./catalog.js";
import { mountFeed } from "./feed.js";
import { createRotation } from "./rotation.js";

const VIEW_TYPE = "hackertube-feed";

class HackertubeView extends ItemView {
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Hackertube"; }
  getIcon() { return "film"; }

  async onOpen() {
    this.contentEl.addClass("ht-root");
    if (Platform.isIosApp) this.contentEl.addClass("ht-ios");
    const root = this.contentEl.createDiv({ cls: "ht-mount" });
    const vault = this.app.vault;

    try {
      const catalog = vault.getAbstractFileByPath(CATALOG_PATH);
      if (!(catalog instanceof TFile)) throw new Error(`Нужен файл ${CATALOG_PATH}.`);
      let catalogText = await vault.read(catalog);
      const rotation = createRotation(parseCatalog(catalogText));
      if (!root.isConnected) return;
      async function saveProgress(video, update) {
        const file = vault.getAbstractFileByPath(CATALOG_PATH);
        if (!(file instanceof TFile)) throw new Error(`Нужен файл ${CATALOG_PATH}.`);
        let entry;
        let updatedCatalog;
        const written = await vault.process(file, (contents) => {
          const latest = parseCatalog(contents);
          entry = update(latest, video.url);
          if (contents !== catalogText || update === archiveVideo) updatedCatalog = latest;
          return JSON.stringify(latest, null, 2) + "\n";
        });
        if (updatedCatalog) rotation.replace(updatedCatalog);
        catalogText = written;
        return entry;
      }

      const feed = mountFeed(root, rotation, {
        createPlayer: Platform.isIosApp ? this.mountObsidianPlayer.bind(this) : undefined,
        onWatched: (video) => saveProgress(video, recordView),
        onArchive: (video) => saveProgress(video, archiveVideo),
      });

      const error = root.ownerDocument.createElement("p");
      error.className = "ht-empty";
      let readVersion = 0;
      const watcher = vault.on("modify", async (file) => {
        if (file.path !== CATALOG_PATH) return;
        const version = ++readVersion;
        try {
          const latest = await vault.read(file);
          if (version !== readVersion || !root.isConnected || latest === catalogText) return;
          rotation.replace(parseCatalog(latest));
          catalogText = latest;
          error.remove();
          feed.refresh();
        } catch (issue) {
          if (version !== readVersion || !root.isConnected) return;
          error.textContent = issue.message;
          root.append(error);
        }
      });
      this.unmount = () => {
        readVersion++;
        vault.offref(watcher);
        feed.dispose();
      };
    } catch (error) {
      root.createEl("p", { text: error.message, cls: "ht-empty" });
    }
  }

  mountObsidianPlayer(container, video, { onError }) {
    const component = this.addChild(new Component());
    const embed = container.ownerDocument.createElement("div");
    embed.className = "ht-obsidian-player";
    const url = `https://www.youtube.com/watch?v=${video.id}`;
    let disposed = false;

    MarkdownRenderer.render(this.app, `![](${url})`, embed, "", component).then(() => {
      if (disposed) return;

      const frame = embed.querySelector("iframe.external-embed");
      if (frame) {
        const source = new URL(frame.src);
        if (source.origin === "https://releases.obsidian.md" &&
            source.pathname === "/youtube" && source.searchParams.get("v") === video.id) {
          // Obsidian's embed page forwards these parameters to YouTube's player.
          source.searchParams.set("autoplay", "1");
          source.searchParams.set("playsinline", "1");
          frame.allow = frame.allow ? `${frame.allow}; autoplay *` : "autoplay *";
          frame.src = source.href;
        }
      }

      container.append(embed);
    }).catch(() => {
      if (!disposed) onError("Не удалось открыть встроенный плеер Obsidian.");
    });

    return () => {
      disposed = true;
      embed.remove();
      this.removeChild(component);
    };
  }

  async onClose() {
    this.unmount?.();
    this.unmount = undefined;
    this.contentEl.empty();
  }
}

export default class HackertubePlugin extends Plugin {
  onload() {
    this.registerView(VIEW_TYPE, (leaf) => new HackertubeView(leaf));
    this.addRibbonIcon("film", "HackerTube", () => this.openFeed());
    this.addCommand({ id: "open-feed", name: "Открыть ленту", callback: () => this.openFeed() });
  }

  async openFeed() {
    const workspace = this.app.workspace;
    const existing = workspace.getLeavesOfType(VIEW_TYPE)[0];
    const leaf = existing ?? workspace.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await workspace.revealLeaf(leaf);
    if (Platform.isDesktopApp) {
      leaf.view.contentEl.querySelector(".ht-feed")?.focus({ preventScroll: true });
    }
  }
}
