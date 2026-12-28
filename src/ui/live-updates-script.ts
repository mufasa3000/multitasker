/**
 * Served from `/static/live-updates.js` (CSP `script-src 'self'`). Polls `GET /changes` and, once
 * the data version differs from the one seen first, shows an "out of date" banner with a Refresh
 * button. It never reloads or swaps anything by itself, so unsaved input is never lost.
 */
export const LIVE_UPDATES_SCRIPT = `(() => {
  const POLL_MS = 3000;
  let baseline = null;
  let timer = null;

  const showBanner = () => {
    if (document.getElementById("stale-banner")) return;
    const banner = document.createElement("div");
    banner.id = "stale-banner";
    banner.className = "stale-banner";
    banner.setAttribute("role", "status");
    const text = document.createElement("span");
    text.textContent = "This page is out of date. Save anything you're typing, then refresh.";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Refresh";
    button.addEventListener("click", () => location.reload());
    banner.append(text, button);
    (document.querySelector("main") ?? document.body).prepend(banner);
  };

  const poll = async () => {
    try {
      const response = await fetch("/changes", { cache: "no-store" });
      if (!response.ok) return;
      const { version } = await response.json();
      if (baseline === null) {
        baseline = version;
      } else if (version !== baseline) {
        clearInterval(timer);
        showBanner();
      }
    } catch {
      // The server may be restarting; try again on the next round.
    }
  };

  timer = setInterval(poll, POLL_MS);
  void poll();
})();
`;
