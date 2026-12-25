// Only the plain root may speculate. Never delay a returning reader.
(() => {
  try {
    const nav = performance.getEntriesByType("navigation")[0];
    const percent = Number(
      nav?.serverTiming?.find((t) => t.name === "home")?.description,
    );
    if (
      !(percent > 0 && percent <= 100) ||
      location.href !== location.origin + "/" ||
      !navigator.onLine ||
      navigator.serviceWorker?.controller ||
      navigator.connection?.saveData ||
      matchMedia("(prefers-reduced-data: reduce)").matches ||
      !crypto.subtle ||
      localStorage.getItem("flutter.reader.session.v1") !== null ||
      sessionStorage.getItem("tpr.trail") !== null ||
      history.state?.tpr
    )
      return;
    const key = "tpr.home.bucket";
    if (sessionStorage.getItem(key) === null)
      sessionStorage.setItem(key, String(Math.floor(Math.random() * 100)));
    const bucket = Number(sessionStorage.getItem(key));
    if (!(bucket >= 0 && bucket < percent)) return;
    window.tprEarlyHome = fetch("/content/__TITLE_HASH__.json")
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null);
  } catch (_) {
    /* Ordinary Flutter startup when storage is unavailable. */
  }
})();
