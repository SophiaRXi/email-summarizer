# Email Daily Summary (Outlook + Gmail)

A Next.js web dashboard that connects to Outlook and Gmail and summarizes your emails for today:

- Total emails received today (per provider)
- Sender breakdown (name/email + count)
- Manual fetch on demand

## 1) Azure App Registration (Outlook)

1. Go to Azure Portal -> Microsoft Entra ID -> App registrations -> New registration.
2. Set a name like `Outlook Daily Summary`.
3. Redirect URI: `http://localhost:3000/api/auth/callback`.
4. After creation, copy:
   - Application (client) ID
   - Directory (tenant) ID (or keep `common`)
5. Optional for local PKCE-only flow: in **Authentication**, enable public client/native client support.
6. If you prefer confidential-client flow, create a client secret under **Certificates & secrets**.
7. API permissions:
   - Microsoft Graph -> Delegated permissions -> `Mail.Read`
   - Grant admin consent if your tenant requires it.

## 2) Google Cloud OAuth Setup (Gmail)

1. Go to Google Cloud Console -> APIs & Services -> OAuth consent screen and configure app details.
2. Go to APIs & Services -> Credentials -> Create Credentials -> OAuth client ID.
3. Application type: **Web application**.
4. Add Authorized redirect URI: `http://localhost:3000/api/auth/google/callback`.
5. Enable Gmail API in APIs & Services -> Library.
6. Copy the OAuth Client ID and Client Secret.

## 3) Configure Environment

Copy `.env.example` to `.env` and fill values:

```bash
cp .env.example .env
```

Required variables:

- `MICROSOFT_CLIENT_ID`
- `MICROSOFT_CLIENT_SECRET` (optional for PKCE-only/public-client flow)
- `MICROSOFT_TENANT_ID` (default `common`)
- `MICROSOFT_REDIRECT_URI` (default `http://localhost:3000/api/auth/callback`)
- `MICROSOFT_SCOPES` (default `Mail.Read offline_access openid profile email`)
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET` (required for Google web OAuth apps)
- `GOOGLE_REDIRECT_URI` (default `http://localhost:3000/api/auth/google/callback`)
- `GOOGLE_SCOPES` (default `https://www.googleapis.com/auth/gmail.readonly openid email profile`)

## 4) Run Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## 5) Usage

1. Click **Connect Outlook** and/or **Connect Gmail** and complete consent.
2. Choose provider in the dropdown.
3. Click **Fetch Today Summary**.
4. Review total email count and top senders.

## Notes

- Tokens are stored in an `HttpOnly` cookie and never exposed to browser JavaScript.
- If access tokens expire, the app uses refresh tokens to request a new one for each provider.
- This version is manual trigger only; scheduling can be added later.
