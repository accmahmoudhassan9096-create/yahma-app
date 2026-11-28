# Sending platform emails from Gmail (no domain)

1. script.google.com: new project "Yahma Mail Relay", paste `supabase/gmail-relay.gs`.
2. Project Settings, Script Properties: add `RELAY_TOKEN` (long random value).
3. Run `authorize` once and accept the Gmail permission.
4. Deploy, New deployment, Web app: Execute as **Me**, Who has access **Anyone**. Copy the web app URL (starts with https://script.google.com/macros/s/).
5. Supabase, Edge Functions, Secrets: add `GMAIL_RELAY_URL` (the URL) and `GMAIL_RELAY_TOKEN` (same value as RELAY_TOKEN).
6. Redeploy `send-user-email`. When both secrets exist, the Gmail relay is used first, then EmailJS, then Resend.

Limits: about 100 recipients per day on free Gmail (the script stops at 90, change with the `DAILY_CAP` property). Emails show the Gmail address as sender.
The token is the only protection of the web app URL. Never commit it.
