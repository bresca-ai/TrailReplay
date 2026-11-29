export const LIVE_REFRESH_INTERVAL_MS = 200;

/** Refresh building geometry after a rendered camera move, with a timer fallback. */
export function createBuildingRefreshScheduler(rebuild: () => void, now: () => number = () => performance.now()) {
  let dirty = true;
  let disposed = false;
  let lastRefresh = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const refresh = () => {
    if (disposed || !dirty) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    dirty = false;
    lastRefresh = now();
    rebuild();
  };

  return {
    schedule() {
      if (disposed) return;
      dirty = true;
      if (timer === undefined) timer = setTimeout(refresh, 200);
    },
    // Live playback may never pause long enough for an idle event. Refresh
    // after a rendered pose, capped at 5 Hz: roofs are placed in world space,
    // so between rebuilds only newly revealed buildings wait to be textured.
    onRender() {
      if (dirty && now() - lastRefresh >= LIVE_REFRESH_INTERVAL_MS) refresh();
    },
    // Studio export freezes each output pose and needs it immediately, even
    // when it follows the previous encoded frame by less than 100 ms.
    prepare: refresh,
    isDirty: () => dirty,
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
