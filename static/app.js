/* ==========================================================================
   TEMP MAIL — Frontend Application
   Uses mail.tm API via Flask proxy. Token is stored in memory only.
   ========================================================================== */

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let currentEmail     = null;
let currentLogin     = null;
let currentDomain    = null;
let currentToken     = null;
let currentAccountId = null;
let currentMsgId     = null;

let autoRefreshOn       = true;
let autoRefreshInterval = null;
let timerInterval       = null;
let expiryTime          = null;

const REFRESH_MS = 5000;
const EXPIRY_MS  = 10 * 60000;

// ---------------------------------------------------------------------------
// Initialise
// ---------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", async () => {
    loadTheme();
    await generateNewEmail();
    startAutoRefresh();
});

// ---------------------------------------------------------------------------
// Flask API helpers
// ---------------------------------------------------------------------------
async function api(url) {
    const resp = await fetch(url);
    if (resp.status === 429) throw new Error("Rate limit hit — slow down.");
    const data = await resp.json();
    if (data.error) throw new Error(data.error);
    return data;
}

async function apiPost(url, body = {}) {
    const resp = await fetch(url, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify(body),
    });
    if (resp.status === 429) throw new Error("Rate limit hit — slow down.");
    const data = await resp.json();
    if (data.error) throw new Error(data.error);
    return data;
}

// ---------------------------------------------------------------------------
// [1] Generate Email
// ---------------------------------------------------------------------------
async function generateNewEmail() {
    setStatus("generating new email address...");
    try {
        const data = await api("/generate-email");
        setEmailState(data);
        clearInbox();
        clearViewer();
        startTimer();
        setStatus("email ready: " + currentEmail);
        showToast("New address generated");
    } catch (err) {
        setStatus("error: " + err.message);
    }
}

async function deleteMailbox() {
    setStatus("deleting mailbox...");
    try {
        const data = await apiPost("/delete-mailbox", {
            token:     currentToken     || "",
            accountId: currentAccountId || "",
        });
        setEmailState(data);
        clearInbox();
        clearViewer();
        startTimer();
        setStatus("mailbox deleted — new address: " + currentEmail);
        showToast("Mailbox deleted");
    } catch (err) {
        setStatus("error: " + err.message);
    }
}

function setEmailState(data) {
    currentEmail     = data.email;
    currentLogin     = data.login;
    currentDomain    = data.domain;
    currentToken     = data.token;
    currentAccountId = data.accountId || null;
    document.getElementById("emailAddress").textContent = currentEmail;
}

// ---------------------------------------------------------------------------
// [2] Inbox
// ---------------------------------------------------------------------------
async function refreshInbox() {
    if (!currentToken) return;
    try {
        const data = await api("/get-inbox?token=" + enc(currentToken));
        renderInbox(data.messages);
    } catch (err) {
        setStatus("inbox error: " + err.message);
    }
}

function renderInbox(messages) {
    const el = document.getElementById("inboxContainer");

    if (!messages || messages.length === 0) {
        el.innerHTML = '<div class="inbox-empty">&gt; no messages found. waiting...</div>';
        return;
    }

    let html = '<div class="inbox-table">';
    html += '<div class="inbox-row header">'
          + '<span class="col-from">FROM</span>'
          + '<span class="col-subject">SUBJECT</span>'
          + '<span class="col-time">TIME</span>'
          + '<span class="col-action">ACTION</span>'
          + '</div>';

    for (const msg of messages) {
        const time = formatTime(msg.date);
        html += '<div class="inbox-row" onclick="openEmail(\'' + esc(msg.id) + '\')">'
              + '<span class="col-from">'    + esc(msg.from)    + '</span>'
              + '<span class="col-subject">' + esc(msg.subject) + '</span>'
              + '<span class="col-time">'    + time             + '</span>'
              + '<span class="col-action">'
              + '<button class="cmd-btn small" onclick="event.stopPropagation();openEmail(\'' + esc(msg.id) + '\')">[OPEN]</button>'
              + '</span>'
              + '</div>';
    }

    html += '</div>';
    el.innerHTML = html;
}

// ---------------------------------------------------------------------------
// [3] Email Viewer
// ---------------------------------------------------------------------------
async function openEmail(id) {
    if (!currentToken) return;
    setStatus("loading email...");
    try {
        const data = await api(
            "/read-email?token=" + enc(currentToken) + "&id=" + enc(id)
        );
        currentMsgId = id;
        renderEmail(data.message);
        document.getElementById("saveEmailBtn").disabled = false;
        document.getElementById("emailViewerSection").style.display = "block";
        document.getElementById("emailViewerSection").scrollIntoView({ behavior: "smooth" });
        setStatus("email loaded");
    } catch (err) {
        setStatus("error: " + err.message);
    }
}

function renderEmail(msg) {
    const el = document.getElementById("emailViewer");
    let html = "";

    html += '<div class="email-header-info">'
          + '<div><span class="label">FROM:</span> '    + esc(msg.from)    + '</div>'
          + '<div><span class="label">SUBJECT:</span> ' + esc(msg.subject) + '</div>'
          + '<div><span class="label">DATE:</span> '    + esc(msg.date)    + '</div>'
          + '</div>';

    if (msg.otpCodes && msg.otpCodes.length > 0) {
        html += '<div class="otp-section">';
        html += '<div class="otp-header">&gt; OTP / VERIFICATION CODES DETECTED:</div>';
        for (const code of msg.otpCodes) {
            html += '<div class="otp-code">'
                  + '<span class="code-value">' + esc(code) + '</span>'
                  + '<button class="cmd-btn small" onclick="copyText(\'' + esc(code) + '\')">[COPY CODE]</button>'
                  + '</div>';
        }
        html += '</div>';
    }

    html += '<div class="email-body">';
    if (msg.htmlBody) {
        html += '<div class="html-content">' + msg.htmlBody + '</div>';
    } else {
        html += '<pre>' + (msg.body || msg.textBody || "(empty)") + '</pre>';
    }
    html += '</div>';

    if (msg.attachments && msg.attachments.length > 0) {
        html += '<div class="attachments"><div class="label">ATTACHMENTS:</div>';
        for (const att of msg.attachments) {
            html += '<span class="attachment">' + esc(att.filename) + ' (' + att.size + ' bytes)</span>';
        }
        html += '</div>';
    }

    el.innerHTML = html;
}

// ---------------------------------------------------------------------------
// [4] Controls
// ---------------------------------------------------------------------------
function startAutoRefresh() {
    stopAutoRefresh();
    autoRefreshInterval = setInterval(refreshInbox, REFRESH_MS);
}

function stopAutoRefresh() {
    if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = null;
    }
}

function toggleAutoRefresh() {
    autoRefreshOn = !autoRefreshOn;
    const btn = document.getElementById("autoRefreshBtn");
    if (autoRefreshOn) {
        startAutoRefresh();
        btn.textContent = "[AUTO-REFRESH: ON]";
        btn.classList.add("active");
        setStatus("auto-refresh enabled");
    } else {
        stopAutoRefresh();
        btn.textContent = "[AUTO-REFRESH: OFF]";
        btn.classList.remove("active");
        setStatus("auto-refresh disabled");
    }
}

function saveEmail() {
    if (!currentMsgId || !currentToken) return;
    window.location.href =
        "/download-email?token=" + enc(currentToken) +
        "&id="    + enc(currentMsgId) +
        "&email=" + enc(currentEmail);
    setStatus("downloading .eml file...");
}

// ---------------------------------------------------------------------------
// Timer
// ---------------------------------------------------------------------------
function startTimer() {
    if (timerInterval) clearInterval(timerInterval);
    expiryTime = Date.now() + EXPIRY_MS;
    updateTimerDisplay();
    timerInterval = setInterval(() => {
        const remaining = expiryTime - Date.now();
        if (remaining <= 0) {
            clearInterval(timerInterval);
            setStatus("address expired — generating new one...");
            generateNewEmail();
            return;
        }
        updateTimerDisplay();
    }, 1000);
}

function updateTimerDisplay() {
    const remaining = Math.max(0, expiryTime - Date.now());
    const m = Math.floor(remaining / 60000);
    const s = Math.floor((remaining % 60000) / 1000);
    document.getElementById("timer").textContent =
        String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}

// ---------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------
async function copyEmail() {
    if (!currentEmail) return;
    await copyText(currentEmail);
    showToast("Email address copied!");
    setStatus("email address copied");
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
    }
    showToast("Copied: " + text);
    setStatus("copied: " + text);
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
function loadTheme() {
    applyTheme(localStorage.getItem("tempmail-theme") || "dark");
}

function toggleTheme() {
    const next = document.body.classList.contains("light-mode") ? "dark" : "light";
    localStorage.setItem("tempmail-theme", next);
    applyTheme(next);
}

function applyTheme(theme) {
    const btn = document.getElementById("themeToggle");
    if (theme === "light") {
        document.body.classList.add("light-mode");
        btn.textContent = "[DARK MODE]";
    } else {
        document.body.classList.remove("light-mode");
        btn.textContent = "[LIGHT MODE]";
    }
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------
let toastTimeout = null;

function showToast(msg) {
    let toast = document.getElementById("toast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "toast";
        toast.className = "toast";
        document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add("show");
    if (toastTimeout) clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("show"), 2000);
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------
function clearInbox() {
    document.getElementById("inboxContainer").innerHTML =
        '<div class="inbox-empty">&gt; waiting for messages...</div>';
}

function clearViewer() {
    document.getElementById("emailViewer").innerHTML = "";
    document.getElementById("emailViewerSection").style.display = "none";
    document.getElementById("saveEmailBtn").disabled = true;
    currentMsgId = null;
}

function setStatus(msg) {
    document.getElementById("statusText").textContent = "> " + msg;
}

function formatTime(dateStr) {
    if (!dateStr) return "";
    try {
        return new Date(dateStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch { return dateStr; }
}

function esc(str) {
    if (!str) return "";
    const el = document.createElement("span");
    el.textContent = String(str);
    return el.innerHTML;
}

function enc(v) {
    return encodeURIComponent(v);
}
