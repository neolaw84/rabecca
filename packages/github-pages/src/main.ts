import { resolveSessionId } from "rabecca-core";

document.addEventListener("DOMContentLoaded", () => {
  const queryParams = new URLSearchParams(window.location.search);
  const qObj: Record<string, string> = {};
  queryParams.forEach((value, key) => {
    qObj[key] = value;
  });

  const resolved = resolveSessionId({
    queryParams: qObj,
    urlPath: window.location.pathname
  });

  const outputEl = document.getElementById("session-output");
  if (outputEl) {
    outputEl.textContent = `Resolved Session ID: "${resolved}" (try adding ?session_id=my-session to the URL)`;
  }
});
