/**
 * RABECCA Admin Dashboard — Client-side JavaScript.
 *
 * Handles authentication, session listing, state inspection,
 * turn history, and CRUD operations.
 */

(function () {
  "use strict";

  // ─── State ─────────────────────────────────────────────────────────────────

  let apiKey = localStorage.getItem("rabecca_api_key") ?? "";
  let activeSessionId = null;
  let sessions = [];

  // ─── DOM References ────────────────────────────────────────────────────────

  const $ = (sel) => document.querySelector(sel);
  const authGate = $("#auth-gate");
  const dashboard = $("#dashboard");
  const apiKeyInput = $("#api-key-input");
  const authBtn = $("#auth-btn");
  const authError = $("#auth-error");
  const statusIndicator = $("#status-indicator");
  const statusText = $("#status-text");
  const sandboxInfo = $("#sandbox-info");
  const sessionsList = $("#sessions-list");
  const sessionSearch = $("#session-search");
  const sessionDetail = $("#session-detail");
  const noSession = $("#no-session");
  const sessionTitle = $("#session-title");
  const sessionTurnCount = $("#session-turn-count");
  const stateViewer = $("#state-viewer");
  const summaryViewer = $("#summary-viewer");
  const planViewer = $("#plan-viewer");
  const turnHistory = $("#turn-history");
  const apiUrlEl = $("#api-url");
  const bearerTokenEl = $("#bearer-token");
  const toggleTokenBtn = $("#toggle-token");

  // ─── API Helpers ───────────────────────────────────────────────────────────

  function getBaseUrl() {
    return window.location.origin;
  }

  async function api(path, options = {}) {
    const url = `${getBaseUrl()}${path}`;
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...options.headers,
    };

    const response = await fetch(url, { ...options, headers });

    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: response.statusText }));
      throw new Error(err.error || `HTTP ${response.status}`);
    }

    return response.json();
  }

  // ─── Authentication ────────────────────────────────────────────────────────

  async function authenticate() {
    const key = apiKeyInput.value.trim();
    if (!key) {
      authError.textContent = "Please enter an API key.";
      authError.hidden = false;
      return;
    }

    apiKey = key;

    try {
      await api("/v1/status");
      localStorage.setItem("rabecca_api_key", apiKey);
      authError.hidden = true;
      showDashboard();
    } catch (err) {
      authError.textContent = `Authentication failed: ${err.message}`;
      authError.hidden = false;
      apiKey = "";
    }
  }

  function showDashboard() {
    authGate.hidden = true;
    dashboard.hidden = false;
    apiUrlEl.textContent = `${getBaseUrl()}/v1`;
    loadStatus();
    loadSessions();
    loadProviders().then(loadProfiles).catch(() => {});
  }

  // ─── Status ────────────────────────────────────────────────────────────────

  async function loadStatus() {
    try {
      const data = await api("/v1/status");
      statusIndicator.className = "status-dot status-ok";
      statusText.textContent = `Proxy Status: OK`;
      sandboxInfo.textContent = `Sandbox: ${data.sandbox_engine} | Storage: ${data.storage_engine}`;
    } catch {
      statusIndicator.className = "status-dot status-error";
      statusText.textContent = "Proxy Status: Error";
    }
  }

  // ─── Sessions ──────────────────────────────────────────────────────────────

  async function loadSessions() {
    try {
      const data = await api("/v1/sessions");
      sessions = data.sessions ?? [];
      renderSessions();
    } catch (err) {
      sessionsList.innerHTML = `<li class="error">Failed to load sessions: ${err.message}</li>`;
    }
  }

  function renderSessions(filter = "") {
    const filtered = filter
      ? sessions.filter((s) => s.toLowerCase().includes(filter.toLowerCase()))
      : sessions;

    sessionsList.innerHTML = filtered
      .map(
        (s) => `
        <li class="${s === activeSessionId ? "active" : ""}" data-session="${s}">
          <div class="session-name">${escapeHtml(s)}</div>
        </li>
      `,
      )
      .join("");

    // Attach click handlers
    sessionsList.querySelectorAll("li[data-session]").forEach((li) => {
      li.addEventListener("click", () => selectSession(li.dataset.session));
    });
  }

  async function selectSession(sessionId) {
    activeSessionId = sessionId;
    renderSessions(sessionSearch.value);

    try {
      const data = await api(`/v1/sessions/${sessionId}`);
      renderSessionDetail(data);
    } catch (err) {
      noSession.innerHTML = `<h2>Error loading session</h2><p>${err.message}</p>`;
      sessionDetail.hidden = true;
      noSession.hidden = false;
    }
  }

  // ─── Session Detail Rendering ──────────────────────────────────────────────

  function renderSessionDetail(data) {
    noSession.hidden = true;
    sessionDetail.hidden = false;

    sessionTitle.textContent = data.session_id;
    const turnCount = Object.keys(data.turns ?? {}).length;
    sessionTurnCount.textContent = `${turnCount} turns`;

    // State viewer
    stateViewer.textContent = JSON.stringify(
      data.current_state?.state ?? {},
      null,
      2,
    );

    // Summary viewer
    summaryViewer.textContent =
      data.current_state?.summary || "(No summary yet)";

    // Plan viewer
    const plan = data.current_state?.plan ?? [];
    planViewer.innerHTML =
      plan.length > 0
        ? plan
            .map((item) => {
              const icon =
                item.status === "completed"
                  ? "✅"
                  : item.status === "in-progress"
                    ? "🔄"
                    : "⬜";
              return `<li><span class="plan-status">${icon}</span> ${escapeHtml(item.description)}${item.remark ? ` <em>— ${escapeHtml(item.remark)}</em>` : ""}</li>`;
            })
            .join("")
        : "<li>No plan items</li>";

    // Turn history
    renderTurnHistory(data.turns ?? {});
  }

  function renderTurnHistory(turns) {
    const keys = Object.keys(turns);
    if (keys.length === 0) {
      turnHistory.innerHTML = "<p>No turns recorded.</p>";
      return;
    }

    turnHistory.innerHTML = keys
      .map(
        (key, i) => `
        <div class="turn-item">
          <div class="turn-header" data-turn="${key}">
            <span>Turn: ${key}</span>
            <span>${turns[key].accessed_at ?? ""}</span>
          </div>
          <div class="turn-diff" id="diff-${key}">
            <div class="diff-before">
              <h4>Before</h4>
              <pre>${JSON.stringify(turns[key].before?.state ?? {}, null, 2)}</pre>
            </div>
            <div class="diff-after">
              <h4>After</h4>
              <pre>${JSON.stringify(turns[key].after?.state ?? {}, null, 2)}</pre>
            </div>
          </div>
        </div>
      `,
      )
      .join("");

    // Toggle diff visibility
    turnHistory.querySelectorAll(".turn-header").forEach((header) => {
      header.addEventListener("click", () => {
        const diffEl = document.getElementById(`diff-${header.dataset.turn}`);
        diffEl.classList.toggle("visible");
      });
    });
  }

  // ─── CRUD Actions ──────────────────────────────────────────────────────────

  async function resetSession() {
    if (!activeSessionId) return;
    if (!confirm(`Reset all history for session "${activeSessionId}"?`)) return;

    try {
      await api(`/v1/sessions/${activeSessionId}/reset`, { method: "POST" });
      selectSession(activeSessionId);
    } catch (err) {
      alert(`Reset failed: ${err.message}`);
    }
  }

  async function deleteSession() {
    if (!activeSessionId) return;
    if (!confirm(`PERMANENTLY DELETE session "${activeSessionId}"?`)) return;

    try {
      await api(`/v1/sessions/${activeSessionId}`, { method: "DELETE" });
      activeSessionId = null;
      sessionDetail.hidden = true;
      noSession.hidden = false;
      loadSessions();
    } catch (err) {
      alert(`Delete failed: ${err.message}`);
    }
  }

  async function exportSession() {
    if (!activeSessionId) return;

    try {
      const data = await api(`/v1/sessions/${activeSessionId}/export`);
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${activeSessionId}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(`Export failed: ${err.message}`);
    }
  }

  async function importSession(file) {
    if (!activeSessionId) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);
      await api(`/v1/sessions/${activeSessionId}/import`, {
        method: "POST",
        body: JSON.stringify(data),
      });
      selectSession(activeSessionId);
    } catch (err) {
      alert(`Import failed: ${err.message}`);
    }
  }

  // ─── Event Listeners ───────────────────────────────────────────────────────

  authBtn.addEventListener("click", authenticate);
  apiKeyInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") authenticate();
  });

  sessionSearch.addEventListener("input", () => {
    renderSessions(sessionSearch.value);
  });

  // Tab switching
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document
        .querySelectorAll(".tab")
        .forEach((t) => t.classList.remove("active"));
      document
        .querySelectorAll(".tab-content")
        .forEach((c) => c.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add("active");
    });
  });

  // Copy buttons
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.copy);
      navigator.clipboard.writeText(target.textContent);
    });
  });

  // Token visibility toggle
  toggleTokenBtn.addEventListener("click", () => {
    if (bearerTokenEl.textContent === "*************") {
      bearerTokenEl.textContent = apiKey;
    } else {
      bearerTokenEl.textContent = "*************";
    }
  });

  // CRUD buttons
  $("#btn-reset").addEventListener("click", resetSession);
  $("#btn-delete").addEventListener("click", deleteSession);
  $("#btn-export").addEventListener("click", exportSession);
  $("#btn-import").addEventListener("change", (e) => {
    if (e.target.files[0]) importSession(e.target.files[0]);
  });

  // OAuth
  // ─── LLM Connection Profiles ────────────────────────────────────────────────

  let providerInfo = null;

  async function loadProviders() {
    providerInfo = await api("/v1/providers");
    const presetSel = $("#profile-preset");
    presetSel.innerHTML = "";
    for (const p of providerInfo.presets) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.label;
      presetSel.appendChild(opt);
    }
  }

  async function loadProfiles() {
    const data = await api("/v1/profiles");
    const list = $("#profiles-list");
    list.innerHTML = "";

    if (data.profiles.length === 0) {
      list.innerHTML = '<li class="profile-empty">No connections — env key fallback in use.</li>';
      return;
    }

    for (const p of data.profiles) {
      const li = document.createElement("li");
      li.className = "profile-item" + (p.id === data.active_profile_id ? " active" : "");

      const cred = p.settings.api_key_present || p.settings.access_token_present
        ? "🔑" : (p.kind === "openrouter-oauth" ? "⚠️ not authenticated" : "🔑");
      const audit = p.lastUsedAt ? `used ${new Date(p.lastUsedAt).toLocaleString()}` : "never used";

      li.innerHTML = `
        <div class="profile-info">
          <strong>${escapeHtml(p.name)}</strong>
          <span class="profile-kind">${escapeHtml(p.kind)}</span>
          <span class="profile-audit">${cred} ${escapeHtml(audit)}</span>
        </div>
        <div class="profile-actions"></div>
      `;

      const actions = li.querySelector(".profile-actions");

      if (p.kind === "openrouter-oauth" && !p.settings.access_token_present) {
        const authBtn = document.createElement("button");
        authBtn.className = "btn btn-secondary btn-sm";
        authBtn.textContent = "Login";
        authBtn.addEventListener("click", () => {
          window.location.href = `/oauth/${p.id}/login`;
        });
        actions.appendChild(authBtn);
      }

      if (p.id !== data.active_profile_id) {
        const actBtn = document.createElement("button");
        actBtn.className = "btn btn-secondary btn-sm";
        actBtn.textContent = "Activate";
        actBtn.addEventListener("click", async () => {
          await api(`/v1/profiles/${p.id}/activate`, { method: "POST" });
          loadProfiles();
        });
        actions.appendChild(actBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-danger btn-sm";
      delBtn.textContent = "✕";
      delBtn.addEventListener("click", async () => {
        if (!confirm(`Delete connection '${p.name}'?`)) return;
        await api(`/v1/profiles/${p.id}`, { method: "DELETE" });
        loadProfiles();
      });
      actions.appendChild(delBtn);

      list.appendChild(li);
    }
  }

  function updateProfileFormVisibility() {
    const kind = $("#profile-kind").value;
    $("#profile-preset").hidden = kind !== "preset";
    $("#profile-base-url").hidden = kind !== "custom";
    $("#profile-api-key").hidden = kind === "openrouter-oauth";
  }

  async function addProfile() {
    const kind = $("#profile-kind").value;
    const name = $("#profile-name").value.trim();
    const errEl = $("#profile-error");
    errEl.hidden = true;

    if (!name) {
      errEl.textContent = "Name is required.";
      errEl.hidden = false;
      return;
    }

    let settings = {};
    if (kind === "preset") {
      settings = { preset_id: $("#profile-preset").value, api_key: $("#profile-api-key").value };
    } else if (kind === "custom") {
      settings = { base_url: $("#profile-base-url").value.trim(), api_key: $("#profile-api-key").value };
    } // openrouter-oauth: settings filled by the OAuth callback

    try {
      await api("/v1/profiles", {
        method: "POST",
        body: JSON.stringify({ name, kind, settings }),
      });
      $("#profile-name").value = "";
      $("#profile-api-key").value = "";
      $("#profile-base-url").value = "";
      loadProfiles();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  }

  $("#profile-kind").addEventListener("change", updateProfileFormVisibility);
  $("#profile-add-btn").addEventListener("click", addProfile);

  // ─── Utilities ─────────────────────────────────────────────────────────────

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  // ─── Init ──────────────────────────────────────────────────────────────────

  if (apiKey) {
    // Try auto-authenticating with stored key
    api("/v1/status")
      .then(() => showDashboard())
      .catch(() => {
        // Key invalid — show auth gate
        localStorage.removeItem("rabecca_api_key");
        apiKey = "";
      });
  }
})();
