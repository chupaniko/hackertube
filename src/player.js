const apiPromises = new WeakMap();
const audioByWindow = new WeakMap();
const AUDIO_KEY = "hackertube.playerAudio";

function getAudio(window) {
  if (audioByWindow.has(window)) return audioByWindow.get(window);

  const audio = { volume: undefined, muted: false };
  try {
    const saved = JSON.parse(window.localStorage.getItem(AUDIO_KEY));
    if (Number.isInteger(saved?.volume) && saved.volume >= 0 && saved.volume <= 100 &&
        typeof saved.muted === "boolean") {
      Object.assign(audio, saved);
    }
  } catch {
    // Some WebViews disable local storage. The in-memory preference still works.
  }
  audioByWindow.set(window, audio);
  return audio;
}

function getYouTubeAPI(window) {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromises.has(window)) return apiPromises.get(window);

  const promise = new Promise((resolve, reject) => {
    const script = window.document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;

    const poll = window.setInterval(() => {
      if (window.YT?.Player) {
        finish();
        resolve(window.YT);
      }
    }, 100);
    const timeout = window.setTimeout(fail, 8000);

    function finish() {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
    }

    function fail() {
      finish();
      script.remove();
      reject(new Error("YouTube не загрузился."));
    }

    script.addEventListener("error", fail, { once: true });
    window.document.head.append(script);
  });
  apiPromises.set(window, promise);
  promise.catch(() => apiPromises.delete(window));
  return promise;
}

export function mountPlayer(container, video, { onWatched, onError }) {
  const window = container.ownerDocument.defaultView;
  const audio = getAudio(window);
  let player;
  let ready = false;
  let disposed = false;
  let timer;
  let readyTimeout;
  let previousTime;
  let previousSample;
  let counted = false;
  const played = [];

  function sample() {
    const duration = player.getDuration();
    const time = player.getCurrentTime();
    const now = window.performance.now();
    const elapsed = (now - previousSample) / 1000;

    // Ignore seeks and intervals when the WebView suspended the timer.
    if (duration > 0 && elapsed < 2.5 && time > previousTime &&
        time - previousTime <= elapsed + 0.3) {
      const last = played.at(-1);
      if (last && Math.abs(last[1] - previousTime) < 0.05) {
        last[1] = time;
      } else {
        played.push([previousTime, time]);
      }

      const ranges = played.slice().sort((a, b) => a[0] - b[0]);
      let covered = 0;
      let end = 0;
      for (const [start, stop] of ranges) {
        covered += Math.max(0, stop - Math.max(start, end));
        end = Math.max(end, stop);
      }

      if (!counted && covered >= duration * 0.8) {
        counted = true;
        onWatched();
        stopSampling();
      }
    }
    previousTime = time;
    previousSample = now;
  }

  function stopSampling() {
    window.clearInterval(timer);
    timer = undefined;
  }

  getYouTubeAPI(window).then((YT) => {
    if (disposed) return;
    const frame = container.ownerDocument.createElement("iframe");
    frame.title = video.title;
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    const url = new URL(`https://www.youtube.com/embed/${video.id}`);
    url.search = new URLSearchParams({
      enablejsapi: "1",
      playsinline: "1",
      rel: "0",
    }).toString();
    if (["http:", "https:"].includes(window.location.protocol)) {
      url.searchParams.set("origin", window.location.origin);
    }
    frame.src = url.href;
    container.replaceChildren(frame);

    readyTimeout = window.setTimeout(() => {
      if (!disposed) onError("Плеер не ответил.");
    }, 10000);
    player = new YT.Player(frame, {
      events: {
        onReady: ({ target }) => {
          if (disposed) return;
          window.clearTimeout(readyTimeout);
          if (audio.volume !== undefined) target.setVolume(audio.volume);
          if (audio.muted) target.mute();
          else target.unMute();
          ready = true;
          target.playVideo();
        },
        onStateChange: ({ data }) => {
          if (disposed) return;
          stopSampling();
          if (data === YT.PlayerState.PLAYING && !counted) {
            previousTime = player.getCurrentTime();
            previousSample = window.performance.now();
            timer = window.setInterval(sample, 250);
          }
        },
        onError: ({ data }) => {
          if (disposed) return;
          ready = false;
          window.clearTimeout(readyTimeout);
          stopSampling();
          onError(`YouTube не запустил ролик (${data}).`);
        },
      },
    });
  }).catch(() => {
    if (!disposed) onError("Плеер недоступен.");
  });

  return () => {
    disposed = true;
    stopSampling();
    window.clearTimeout(readyTimeout);
    if (ready) {
      const volume = player.getVolume();
      const muted = player.isMuted();
      if (Number.isInteger(volume) && volume >= 0 && volume <= 100 &&
          typeof muted === "boolean" && (volume !== audio.volume || muted !== audio.muted)) {
        Object.assign(audio, { volume, muted });
        try {
          window.localStorage.setItem(AUDIO_KEY, JSON.stringify(audio));
        } catch {
          // The next card can still use the in-memory preference.
        }
      }
    }
    player?.destroy();
    container.replaceChildren();
  };
}
