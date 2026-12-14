(() => {
  const TOKEN_KEY = "cast_scanner_token";
  const DEVICE_KEY = "cast_scanner_device_name";
  const API_BASE_URL = String(window.CAST_API_BASE_URL || "").trim().replace(/\/+$/, "");

  const mainEl = document.getElementById("passMainContainer");
  const badgeWrap = document.getElementById("scannerBadgeWrap");
  const footerEl = document.getElementById("passPageFooter");
  const toastContainer = document.getElementById("toastContainer");

  const params = new URLSearchParams(window.location.search);
  const passToken = params.get("t") || "";
  const pairCode = params.get("pair") || "";

  function apiUrl(path) {
    return API_BASE_URL ? `${API_BASE_URL}${path}` : path;
  }

  function pageUrl(path) {
    return new URL(`./${path}`, window.location.href).toString();
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getInitials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function roleChipClass(roleName) {
    const lower = String(roleName || "").toLowerCase();
    if (lower.includes("actor") || lower.includes("extra") || lower.includes("performer")) return "role-chip is-cast";
    if (lower.includes("camera") || lower.includes("director of photography") || lower.includes("drone") || lower.includes("gaffer")) return "role-chip is-camera";
    return "role-chip";
  }

  function sanitizeHttpUrl(raw) {
    if (!raw) return null;
    try {
      const candidate = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
      const u = new URL(candidate);
      if (u.protocol === "http:" || u.protocol === "https:") return u.href;
    } catch {
      return null;
    }
    return null;
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity 200ms ease";
      setTimeout(() => toast.remove(), 220);
    }, 3000);
  }

  function getScannerToken() {
    return localStorage.getItem(TOKEN_KEY) || "";
  }

  function setScannerSession(token, deviceName) {
    localStorage.setItem(TOKEN_KEY, token);
    if (deviceName) localStorage.setItem(DEVICE_KEY, deviceName);
  }

  function clearScannerSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(DEVICE_KEY);
    document.cookie = "cast_scanner_token=; Max-Age=0; path=/";
  }

  async function apiJson(url, options = {}) {
    const headers = new Headers(options.headers || {});
    const token = getScannerToken();
    if (token) headers.set("X-Scanner-Token", token);

    const res = await fetch(apiUrl(url), { ...options, headers });
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json() : null;
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function formatLocalDateTime(iso) {
    if (!iso) return { date: "—", time: "—" };
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return { date: "—", time: "—" };
    return {
      date: d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
      time: d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    };
  }

  function renderPortrait(person) {
    if (person.imageUrl) {
      return `<img src="${escapeHtml(person.imageUrl)}" alt="${escapeHtml(person.name)}" />`;
    }
    return `<div class="monogram-portrait"><span class="monogram-initials">${escapeHtml(getInitials(person.name))}</span></div>`;
  }

  function renderScannerBadge(authorized, deviceName) {
    if (authorized) {
      badgeWrap.innerHTML = `<span class="scanner-auth-badge is-authorized">Authorized: ${escapeHtml(deviceName || "Crew Phone")}</span>`;
    } else {
      badgeWrap.innerHTML = `<span class="scanner-auth-badge">Public View</span>`;
    }
  }

  function renderPairingFlow() {
    renderScannerBadge(false, "");
    mainEl.innerHTML = `
      <article class="pass-verify-card">
        <div class="pass-status-banner is-pair">
          <div class="pass-status-title">AUTHORIZE CHECK-IN PHONE</div>
          <div class="pass-status-sub">Pair this device to automatically record Cast &amp; Crew presence on set.</div>
        </div>
        <div class="pass-verify-body">
          <div class="field-group">
            <label for="pairDeviceNameInput" class="field-label">Phone / Gatekeeper Name</label>
            <input id="pairDeviceNameInput" type="text" class="text-input" placeholder="e.g. AD Phone, Set Gate, Director iPhone" maxlength="60" />
          </div>
          <div id="pairError" class="form-error hidden"></div>
          <button id="confirmPairBtn" type="button" class="btn btn-primary" style="width:100%;">Authorize This Phone</button>
        </div>
      </article>
    `;

    const btn = document.getElementById("confirmPairBtn");
    const nameInput = document.getElementById("pairDeviceNameInput");
    const errBox = document.getElementById("pairError");

    btn.addEventListener("click", async () => {
      errBox.classList.add("hidden");
      btn.disabled = true;
      try {
        const res = await apiJson("/api/scanner/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pairCode,
            deviceName: nameInput.value.trim() || undefined
          })
        });
        setScannerSession(res.deviceToken, res.deviceName);
        renderScannerBadge(true, res.deviceName);
        mainEl.innerHTML = `
          <article class="pass-verify-card">
            <div class="pass-status-banner is-valid">
              <div class="pass-status-title">PHONE AUTHORIZED</div>
              <div class="pass-status-sub">Registered as <strong>${escapeHtml(res.deviceName)}</strong> &bull; Active Scene: ${escapeHtml(res.activeScene)}</div>
            </div>
            <div class="pass-verify-body">
              <p style="margin:0;color:var(--text-secondary);">
                From now on, whenever you scan any cast or crew QR pass with this phone&rsquo;s camera, their date, time, and <strong>Present at Scene</strong> status will be logged automatically.
              </p>
              <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;">
                <a href="${escapeHtml(pageUrl("scanner.html"))}" class="btn btn-primary" style="flex:1;">Open Live Camera Scanner</a>
              </div>
            </div>
          </article>
        `;
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      } finally {
        btn.disabled = false;
      }
    });
  }

  function renderInvalidPass(data) {
    renderScannerBadge(data.authorized, data.deviceName);
    const revokedDt = data.revokedAt ? formatLocalDateTime(data.revokedAt) : null;
    const extraInfo = data.authorized && data.revokedName
      ? `<div class="pass-invalid-detail">Revoked credential: <strong>${escapeHtml(data.revokedName)}</strong> (${escapeHtml(data.revokedSerial || "")})${revokedDt ? ` on ${escapeHtml(revokedDt.date)} at ${escapeHtml(revokedDt.time)}` : ""}</div>`
      : "";

    mainEl.innerHTML = `
      <article class="pass-verify-card is-invalid-card">
        <div class="pass-status-banner is-invalid">
          <div class="pass-status-title">INVALID PASS &bull; ACCESS DENIED</div>
          <div class="pass-status-sub">This QR credential is revoked, invalid, or the member has been removed from production.</div>
        </div>
        <div class="pass-verify-body" style="text-align:center;">
          <p style="margin:0;color:var(--text-secondary);">
            Do not admit using this pass. Verify directly with Director Balak Albadi or Production Office.
          </p>
          ${extraInfo}
          ${data.authorized ? `<div style="margin-top:14px;"><a href="${escapeHtml(pageUrl("scanner.html"))}" class="btn btn-ghost">Back to Live Scanner</a></div>` : ""}
        </div>
      </article>
    `;
    renderFooterAuthControls(data.authorized, data.deviceName);
  }

  function renderActivePass(data, checkInResult = null) {
    const p = data.person;
    renderScannerBadge(data.authorized, data.deviceName);

    const rolesHtml = (p.roles || []).map(r => `<span class="${roleChipClass(r)}">${escapeHtml(r)}</span>`).join("");
    const safePortfolio = sanitizeHttpUrl(p.portfolioUrl);

    const links = [];
    if (p.instagramHandle) {
      links.push(`<span class="setpass-link-pill">${escapeHtml(p.instagramHandle)}</span>`);
    }
    if (safePortfolio) {
      const label = safePortfolio.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0];
      links.push(`<a class="setpass-link-pill" href="${escapeHtml(safePortfolio)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} &nearr;</a>`);
    }

    let statusBannerHtml = `
      <div class="pass-status-banner is-public">
        <div class="pass-status-title">VERIFIED ACTIVE CREDENTIAL</div>
        <div class="pass-status-sub">Balak Albadi&rsquo;s Horror Series &bull; Pass ${escapeHtml(p.serial)}</div>
      </div>
    `;

    if (data.authorized && checkInResult?.log) {
      const dt = formatLocalDateTime(checkInResult.log.scannedAt);
      const heading = checkInResult.alreadyRecent
        ? "ALREADY CHECKED IN (PRESENT AT SCENE)"
        : "PRESENT AT SCENE — LOGGED AUTOMATICALLY";
      statusBannerHtml = `
        <div class="pass-status-banner is-valid">
          <div class="pass-status-title">${heading}</div>
          <div class="pass-status-sub">
            <strong>${escapeHtml(dt.date)}</strong> at <strong>${escapeHtml(dt.time)}</strong> &bull;
            Scene: <strong>${escapeHtml(checkInResult.log.sceneName)}</strong> &bull;
            By: ${escapeHtml(checkInResult.log.scannedBy)}
          </div>
        </div>
      `;
    }

    const authorizedPanelHtml = data.authorized ? `
      <div class="pass-authorized-box">
        <div class="pass-authorized-row">
          <div>
            <span class="detail-meta-label">Phone (Staff Only)</span>
            <div><a class="phone-link" href="tel:${escapeHtml(p.phone || "")}">${escapeHtml(p.phone || "—")}</a></div>
          </div>
          <div>
            <span class="detail-meta-label">Current Scene</span>
            <div style="font-weight:600;">${escapeHtml(data.activeScene)}</div>
          </div>
        </div>
        ${p.notes ? `<div class="pass-notes-box"><strong>Production Notes:</strong> ${escapeHtml(p.notes)}</div>` : ""}

        <div class="pass-checkin-controls">
          <input id="overrideSceneInput" type="text" class="text-input" value="${escapeHtml(data.activeScene)}" placeholder="Scene name..." maxlength="120" />
          <button id="relogBtn" type="button" class="btn btn-sm btn-ghost">Log Presence Again</button>
          <a href="${escapeHtml(pageUrl("scanner.html"))}" class="btn btn-sm btn-primary">Live Scanner</a>
        </div>

        ${renderRecentLogsHtml(data.recentLogs || [])}
      </div>
    ` : "";

    mainEl.innerHTML = `
      <article class="pass-verify-card">
        ${statusBannerHtml}
        <div class="setpass-top">
          <div>
            <div class="setpass-series">Balak Albadi&rsquo;s Horror Series</div>
            <div class="setpass-director">Official Cast &amp; Crew Credential</div>
          </div>
          <span class="setpass-serial">${escapeHtml(p.serial)}</span>
        </div>

        <div class="setpass-body">
          <div class="setpass-identity">
            <div class="setpass-avatar">${renderPortrait(p)}</div>
            <div>
              <h2 class="setpass-name">${escapeHtml(p.name)}</h2>
              ${p.characterName ? `<p class="setpass-credit">${escapeHtml(p.characterName)}</p>` : ""}
              ${p.specialty ? `<p class="setpass-specialty">${escapeHtml(p.specialty)}</p>` : ""}
            </div>
          </div>

          <div class="roles-wrap">${rolesHtml}</div>

          ${p.bio ? `<p class="setpass-bio">&ldquo;${escapeHtml(p.bio)}&rdquo;</p>` : ""}
          ${links.length > 0 ? `<div class="setpass-links">${links.join("")}</div>` : ""}

          ${authorizedPanelHtml}
        </div>
      </article>
    `;

    if (data.authorized) {
      const relogBtn = document.getElementById("relogBtn");
      const sceneInput = document.getElementById("overrideSceneInput");
      relogBtn?.addEventListener("click", async () => {
        relogBtn.disabled = true;
        try {
          const res = await apiJson(`/api/pass/${encodeURIComponent(passToken)}/checkin`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sceneName: sceneInput.value.trim(), force: true })
          });
          showToast(`Logged Present at Scene (${res.log.sceneName})`);
          await loadPass();
        } catch (err) {
          showToast(err.message);
        } finally {
          relogBtn.disabled = false;
        }
      });
    }

    renderFooterAuthControls(data.authorized, data.deviceName);
  }

  function renderRecentLogsHtml(logs) {
    if (!logs || logs.length === 0) return "";
    const rows = logs.map(l => {
      const dt = formatLocalDateTime(l.scannedAt);
      return `
        <div class="pass-log-item">
          <span><strong>${escapeHtml(l.status)}</strong> &bull; ${escapeHtml(l.sceneName)}</span>
          <span class="mono" style="font-size:0.75rem;color:var(--text-secondary);">${escapeHtml(dt.date)} ${escapeHtml(dt.time)}</span>
        </div>
      `;
    }).join("");
    return `
      <div class="pass-recent-logs">
        <div class="field-label" style="margin-bottom:6px;">Recent Scene Presence</div>
        ${rows}
      </div>
    `;
  }

  function renderFooterAuthControls(isAuthorized, deviceName) {
    if (isAuthorized) {
      footerEl.innerHTML = `
        <div class="pass-footer-row">
          <span>Authorized Scanner: <strong>${escapeHtml(deviceName || "Crew Phone")}</strong></span>
          <button id="deauthPhoneBtn" type="button" class="btn-link">Sign Out Phone</button>
        </div>
      `;
      document.getElementById("deauthPhoneBtn")?.addEventListener("click", () => {
        clearScannerSession();
        showToast("Signed out scanner mode on this phone");
        loadPass();
      });
      return;
    }

    if (API_BASE_URL) {
      footerEl.innerHTML = `
        <div class="pass-footer-auth">
          <span>Scanner phones must be authorized with a one-time pairing QR from production.</span>
          <a href="${escapeHtml(pageUrl("scanner.html"))}" class="btn-link">Open Live Scanner</a>
        </div>
      `;
      return;
    }

    footerEl.innerHTML = `
      <div class="pass-footer-auth">
        <button id="togglePinLoginBtn" type="button" class="btn-link">Authorized Crew? Sign in to log scene attendance</button>
        <form id="pinAuthForm" class="pin-auth-form hidden">
          <input id="pinDeviceInput" type="text" class="text-input" placeholder="Phone label (e.g. AD Phone)" maxlength="60" />
          <input id="pinCodeInput" type="password" inputmode="numeric" class="text-input mono" placeholder="Crew Scanner PIN" required />
          <button type="submit" class="btn btn-sm btn-primary">Authorize Phone</button>
        </form>
      </div>
    `;

    const toggleBtn = document.getElementById("togglePinLoginBtn");
    const form = document.getElementById("pinAuthForm");
    toggleBtn?.addEventListener("click", () => {
      form.classList.toggle("hidden");
    });

    form?.addEventListener("submit", async e => {
      e.preventDefault();
      const pin = document.getElementById("pinCodeInput").value.trim();
      const deviceNameInput = document.getElementById("pinDeviceInput").value.trim() || "Authorized Phone";
      if (!pin) return;
      try {
        const res = await apiJson("/api/scanner/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin, deviceName: deviceNameInput })
        });
        setScannerSession(res.deviceToken, res.deviceName);
        showToast(`Authorized as ${res.deviceName}`);
        await loadPass();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  async function loadPass() {
    if (pairCode) {
      renderPairingFlow();
      return;
    }

    if (!passToken) {
      mainEl.innerHTML = `
        <article class="pass-verify-card">
          <div class="pass-status-banner is-invalid">
            <div class="pass-status-title">NO PASS TOKEN PROVIDED</div>
            <div class="pass-status-sub">Scan a valid Cast &amp; Crew QR pass to verify credentials.</div>
          </div>
          <div class="pass-verify-body" style="text-align:center;">
            <a href="${escapeHtml(pageUrl("scanner.html"))}" class="btn btn-primary">Open Crew Camera Scanner</a>
          </div>
        </article>
      `;
      return;
    }

    try {
      const data = await apiJson(`/api/pass/${encodeURIComponent(passToken)}`);
      if (data.status !== "active") {
        renderInvalidPass(data);
        return;
      }

      let checkInResult = null;
      if (data.authorized) {
        try {
          checkInResult = await apiJson(`/api/pass/${encodeURIComponent(passToken)}/checkin`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({})
          });
          // Reload recent logs after check-in
          const refreshed = await apiJson(`/api/pass/${encodeURIComponent(passToken)}`);
          data.recentLogs = refreshed.recentLogs;
        } catch (err) {
          showToast(err.message);
        }
      }

      renderActivePass(data, checkInResult);
    } catch (err) {
      mainEl.innerHTML = `
        <article class="pass-verify-card">
          <div class="pass-status-banner is-invalid">
            <div class="pass-status-title">VERIFICATION ERROR</div>
            <div class="pass-status-sub">${escapeHtml(err.message)}</div>
          </div>
        </article>
      `;
    }
  }

  loadPass();
})();
