// Events invalidate only the recording panel. Keep one read in flight and
// coalesce bursts from simultaneous provider calls into one trailing read.
export function watchRecordings(
  read: (signal: AbortSignal) => Promise<void>,
  connected: (value: boolean) => void,
) {
  let socket: WebSocket | undefined;
  let request: AbortController | undefined;
  let refreshTimer: number, retryTimer: number, heartbeat: number;
  let delay = 1000,
    dirty = false,
    awaitingPong = false;
  let scheduled = false;
  function schedule(ms: number) {
    clearTimeout(refreshTimer);
    scheduled = true;
    refreshTimer = window.setTimeout(refresh, ms);
  }
  async function refresh() {
    scheduled = false;
    if (request || document.hidden) return;
    dirty = false;
    const ctrl = (request = new AbortController());
    const timeout = window.setTimeout(() => ctrl.abort("timeout"), 30000);
    try {
      await read(ctrl.signal);
    } finally {
      clearTimeout(timeout);
      if (request === ctrl) {
        request = undefined;
        if (dirty) schedule(1200);
        else {
          scheduled = false;
          refreshTimer = window.setTimeout(
            refresh,
            socket?.readyState === WebSocket.OPEN ? 60000 : 30000,
          );
        }
      }
    }
  }
  function invalidate() {
    dirty = true;
    if (!request && !scheduled) schedule(700);
  }
  function disconnect() {
    clearTimeout(retryTimer);
    clearInterval(heartbeat);
    const old = socket;
    socket = undefined;
    old?.close();
    connected(false);
  }
  function refreshTimerFallback() {
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(refresh, 30000);
  }
  function retry() {
    const lost = socket?.readyState !== undefined && delay === 1000;
    disconnect();
    retryTimer = window.setTimeout(connect, delay);
    delay = Math.min(delay * 2, 30000);
    if (lost && !request && !scheduled) refreshTimerFallback();
  }
  function connect() {
    if (document.hidden || socket) return;
    const url = new URL("/api/recordings/live", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let ws: WebSocket;
    try {
      ws = socket = new WebSocket(url);
    } catch {
      retry();
      return;
    }
    ws.onclose = ws.onerror = () => {
      if (socket === ws) retry();
    };
    ws.onopen = () => {
      if (socket !== ws) return;
      delay = 1000;
      awaitingPong = false;
      connected(true);
      invalidate(); // Catch changes between the initial read and handshake.
    };
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      if (data === "pong") awaitingPong = false;
      if (data === "change") invalidate();
    };
    heartbeat = window.setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN || awaitingPong) return retry();
      awaitingPong = true;
      ws.send("ping");
    }, 20000);
  }
  function stop() {
    disconnect();
    clearTimeout(refreshTimer);
    scheduled = false;
    request?.abort();
    request = undefined;
  }
  function resume() {
    if (document.hidden) return stop();
    connect();
    if (!request) schedule(0);
  }
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", resume);
  resume();
  return () => {
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("pagehide", stop);
    window.removeEventListener("pageshow", resume);
    stop();
  };
}
