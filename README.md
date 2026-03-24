# Temp Mail — Terminal-Style Temporary Email

A disposable email web app with a hacker/terminal UI, powered by the [1secmail.com](https://www.1secmail.com) public API.

## Features

- **Instant use** — no login, no accounts
- **Auto-generated** temporary email addresses
- **10-minute expiry** with auto-renewal
- **Auto-refresh** inbox every 5 seconds
- **OTP / verification code detection** with one-click copy
- **Save emails** as `.eml` files
- **Dark / Light mode** toggle (persisted in localStorage)
- **Copy email** to clipboard
- **Delete mailbox** and generate a new address instantly

## Tech Stack

- **Backend:** Python 3.10+ / Flask
- **Frontend:** HTML, CSS, Vanilla JavaScript
- **API:** 1secmail.com

## Quick Start

```bash
# 1. Navigate to the project directory
cd temp-mail

# 2. (Optional) Create a virtual environment
python -m venv venv
venv\Scripts\activate   # Windows
# source venv/bin/activate  # macOS/Linux

# 3. Install dependencies
pip install -r requirements.txt

# 4. Run the application
python app.py
```

Then open **http://127.0.0.1:5000** in your browser.

## Project Structure

```
temp-mail/
├── app.py              # Flask backend (API proxy, OTP detection, .eml builder)
├── requirements.txt    # Python dependencies
├── templates/
│   └── index.html      # Main HTML template
├── static/
│   ├── style.css       # Terminal/hacker theme + light mode
│   └── app.js          # Frontend logic (API calls, timer, clipboard, etc.)
└── README.md
```

## API Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/generate-email` | GET | Generate a new random email address |
| `/get-inbox?login=...&domain=...` | GET | Fetch inbox messages |
| `/read-email?login=...&domain=...&id=...` | GET | Read a single email |
| `/download-email?login=...&domain=...&id=...` | GET | Download email as `.eml` |
| `/delete-mailbox` | POST | Delete current mailbox and generate a new one |

## Security

- **No persistent storage** — emails exist only in memory during the session
- **HTML sanitisation** — strips `<script>`, event handlers, `javascript:` URIs
- **Input validation** — login/domain parameters are regex-validated
- **Rate limiting** — 60 requests/minute per IP (in-memory)
- **XSS prevention** — all user-controlled strings are escaped before DOM insertion

## License

For personal use only.
