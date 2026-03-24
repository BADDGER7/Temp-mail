"""
Temp Mail — using mail.tm API (free, no IP blocking, no API key needed)
https://docs.mail.tm/
"""

import html
import re
import time
import uuid
from email.message import EmailMessage
from functools import wraps

import requests
from flask import Flask, Response, jsonify, render_template, request

app = Flask(__name__)

# ---------------------------------------------------------------------------
# Rate Limiting
# ---------------------------------------------------------------------------
_rate_store: dict[str, list[float]] = {}
RATE_LIMIT_MAX    = 60
RATE_LIMIT_WINDOW = 60


def rate_limit(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        ip  = request.remote_addr or "unknown"
        now = time.time()
        window = [t for t in _rate_store.get(ip, []) if now - t < RATE_LIMIT_WINDOW]
        if len(window) >= RATE_LIMIT_MAX:
            return jsonify({"error": "Rate limit exceeded."}), 429
        window.append(now)
        _rate_store[ip] = window
        return f(*args, **kwargs)
    return wrapper


# ---------------------------------------------------------------------------
# mail.tm API helpers
# ---------------------------------------------------------------------------
BASE     = "https://api.mail.tm"
TIMEOUT  = 15
_session = requests.Session()
_session.headers.update({"Content-Type": "application/json"})


def _get_domain() -> str:
    """Return the first available mail.tm domain."""
    r = _session.get(f"{BASE}/domains", timeout=TIMEOUT)
    r.raise_for_status()
    data = r.json()
    domains = data.get("hydra:member", [])
    if not domains:
        raise RuntimeError("No domains available from mail.tm")
    return domains[0]["domain"]


def _create_account(address: str, password: str) -> dict:
    """Register a new mailbox and return account data."""
    r = _session.post(
        f"{BASE}/accounts",
        json={"address": address, "password": password},
        timeout=TIMEOUT,
    )
    r.raise_for_status()
    return r.json()


def _get_token(address: str, password: str) -> str:
    """Exchange credentials for a bearer token."""
    r = _session.post(
        f"{BASE}/token",
        json={"address": address, "password": password},
        timeout=TIMEOUT,
    )
    r.raise_for_status()
    return r.json()["token"]


def _auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# Input validation
# ---------------------------------------------------------------------------
_TOKEN_RE = re.compile(r"^[A-Za-z0-9\-_\.]{10,512}$")   # JWT-ish
_ADDR_RE  = re.compile(r"^[a-zA-Z0-9._%+\-]{1,64}@[a-zA-Z0-9.\-]{1,255}$")
_ID_RE    = re.compile(r"^[a-zA-Z0-9]{1,64}$")


def _valid_token(t: str) -> bool:
    return bool(t and _TOKEN_RE.match(t))


def _valid_address(a: str) -> bool:
    return bool(a and _ADDR_RE.match(a))


def _valid_id(i: str) -> bool:
    return bool(i and _ID_RE.match(i))


# ---------------------------------------------------------------------------
# OTP detection
# ---------------------------------------------------------------------------
def detect_otp_codes(text: str) -> list[str]:
    if not text:
        return []
    clean = re.sub(r"<[^>]+>", " ", text)
    clean = html.unescape(clean)
    codes: list[str] = []
    seen:  set[str]  = set()
    keyword = r"(?:code|otp|pin|token|verification|verify|security|confirm|password)"
    patterns = [
        rf"(?i){keyword}\s*(?:is|:|=)?\s*[:\s]*(\d{{4,6}})\b",
        rf"(?i)\b(\d{{4,6}})\b\s*(?:is\s+your\s+)?{keyword}",
        rf"(?i)(?:enter|use|type|input)\s+(?:the\s+)?(?:code\s+)?(\d{{4,6}})\b",
        rf"(?i)(?:one.?time\s+(?:password|code|pin))\s*(?:is|:|=)?\s*(\d{{4,6}})\b",
    ]
    for pat in patterns:
        for m in re.finditer(pat, clean):
            code = m.group(1)
            if code not in seen:
                codes.append(code)
                seen.add(code)
    if not codes:
        for m in re.finditer(r"\b(\d{6})\b", clean):
            code = m.group(1)
            if code not in seen and not re.match(r"^(19|20)\d{4}$", code):
                codes.append(code)
                seen.add(code)
    return codes


# ---------------------------------------------------------------------------
# HTML sanitisation
# ---------------------------------------------------------------------------
_DANGEROUS_TAGS = [
    "script", "style", "iframe", "object", "embed",
    "form", "input", "textarea", "button", "select",
    "applet", "meta", "link", "base",
]


def sanitize_html(content: str) -> str:
    if not content:
        return ""
    for tag in _DANGEROUS_TAGS:
        content = re.sub(rf"<{tag}[^>]*>.*?</{tag}>", "", content, flags=re.DOTALL | re.IGNORECASE)
        content = re.sub(rf"<{tag}[^>]*/?\s*>", "", content, flags=re.IGNORECASE)
    content = re.sub(r"""\s+on\w+\s*=\s*["'][^"']*["']""", "", content, flags=re.IGNORECASE)
    content = re.sub(r"""\s+on\w+\s*=\s*\S+""", "", content, flags=re.IGNORECASE)
    content = re.sub(r"""href\s*=\s*["']javascript:[^"']*["']""", 'href="#"', content, flags=re.IGNORECASE)
    content = re.sub(r"""src\s*=\s*["']javascript:[^"']*["']""", 'src=""', content, flags=re.IGNORECASE)
    return content


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/generate-email")
@rate_limit
def generate_email():
    """
    1. Fetch an available domain from mail.tm
    2. Create a random account on that domain
    3. Return the address + a bearer token the frontend stores in memory
    """
    try:
        domain   = _get_domain()
        username = uuid.uuid4().hex[:12]          # e.g. "a3f9c2b10d8e"
        password = uuid.uuid4().hex               # random 32-char password
        address  = f"{username}@{domain}"

        _create_account(address, password)
        token = _get_token(address, password)

        return jsonify({
            "email":    address,
            "login":    username,
            "domain":   domain,
            "token":    token,
            "password": password,   # kept in JS memory only, never persisted
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/get-inbox")
@rate_limit
def get_inbox():
    token = request.args.get("token", "").strip()
    if not _valid_token(token):
        return jsonify({"error": "Invalid token"}), 400
    try:
        r = _session.get(
            f"{BASE}/messages",
            headers=_auth_headers(token),
            timeout=TIMEOUT,
        )
        r.raise_for_status()
        raw      = r.json().get("hydra:member", [])
        messages = [
            {
                "id":      m["id"],
                "from":    m.get("from", {}).get("address", ""),
                "subject": m.get("subject", "(no subject)"),
                "date":    m.get("createdAt", ""),
                "seen":    m.get("seen", False),
            }
            for m in raw
        ]
        return jsonify({"messages": messages})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/read-email")
@rate_limit
def read_email():
    token  = request.args.get("token", "").strip()
    msg_id = request.args.get("id",    "").strip()
    if not _valid_token(token):
        return jsonify({"error": "Invalid token"}), 400
    if not _valid_id(msg_id):
        return jsonify({"error": "Invalid message ID"}), 400
    try:
        r = _session.get(
            f"{BASE}/messages/{msg_id}",
            headers=_auth_headers(token),
            timeout=TIMEOUT,
        )
        r.raise_for_status()
        m = r.json()

        message = {
            "id":       m.get("id", ""),
            "from":     m.get("from", {}).get("address", ""),
            "subject":  m.get("subject", "(no subject)"),
            "date":     m.get("createdAt", ""),
            "htmlBody": m.get("html", [""])[0] if m.get("html") else "",
            "body":     m.get("text", ""),
            "textBody": m.get("text", ""),
            "attachments": [
                {"filename": a.get("filename", ""), "size": a.get("size", 0)}
                for a in m.get("attachments", [])
            ],
        }

        raw_text = " ".join(filter(None, [message["body"], message["htmlBody"]]))
        message["otpCodes"] = detect_otp_codes(raw_text)

        if message["htmlBody"]:
            message["htmlBody"] = sanitize_html(message["htmlBody"])
        if message["body"]:
            message["body"] = html.escape(message["body"])

        return jsonify({"message": message})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/download-email")
@rate_limit
def download_email():
    token  = request.args.get("token", "").strip()
    msg_id = request.args.get("id",    "").strip()
    email  = request.args.get("email", "").strip()
    if not _valid_token(token):
        return jsonify({"error": "Invalid token"}), 400
    if not _valid_id(msg_id):
        return jsonify({"error": "Invalid message ID"}), 400
    try:
        r = _session.get(
            f"{BASE}/messages/{msg_id}",
            headers=_auth_headers(token),
            timeout=TIMEOUT,
        )
        r.raise_for_status()
        m = r.json()

        eml            = EmailMessage()
        eml["From"]    = m.get("from", {}).get("address", "unknown@unknown.com")
        eml["To"]      = email or "unknown@mail.tm"
        eml["Subject"] = m.get("subject", "(no subject)")
        eml["Date"]    = m.get("createdAt", "")

        body_plain = m.get("text", "")
        body_html  = m.get("html", [""])[0] if m.get("html") else ""

        if body_html:
            eml.set_content(body_plain or "(no text body)")
            eml.add_alternative(body_html, subtype="html")
        else:
            eml.set_content(body_plain or "(empty)")

        filename = f"email_{msg_id}.eml"
        return Response(
            eml.as_bytes(),
            mimetype="message/rfc822",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/delete-mailbox", methods=["POST"])
@rate_limit
def delete_mailbox():
    """Delete the current account on mail.tm, then generate a fresh one."""
    data    = request.get_json(silent=True) or {}
    token   = data.get("token", "").strip()
    acct_id = data.get("accountId", "").strip()

    # Best-effort delete (ignore errors — account will expire anyway)
    if _valid_token(token) and _valid_id(acct_id):
        try:
            _session.delete(
                f"{BASE}/accounts/{acct_id}",
                headers=_auth_headers(token),
                timeout=TIMEOUT,
            )
        except Exception:
            pass

    # Always generate a fresh address
    try:
        domain   = _get_domain()
        username = uuid.uuid4().hex[:12]
        password = uuid.uuid4().hex
        address  = f"{username}@{domain}"
        _create_account(address, password)
        new_token = _get_token(address, password)
        return jsonify({
            "success":  True,
            "email":    address,
            "login":    username,
            "domain":   domain,
            "token":    new_token,
            "password": password,
        })
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


# ---------------------------------------------------------------------------
if __name__ == "__main__":
    app.run(debug=True, host="127.0.0.1", port=5000)
