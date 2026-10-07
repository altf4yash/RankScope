# n8n setup on the Linux server (npm + pm2)

n8n is RankScope's one publishing and data route. One n8n instance serves every site. It runs on the same
Linux server as the app, under pm2, so the app talks to n8n on `localhost` and n8n reports back to the
app on `localhost`: nothing has to be opened to the internet for publishing to work. Only the n8n
editor is published, at https://n8n.regtechapi.in behind its own login and 2FA, so workflows and
credentials can be managed from a browser.

Self-hosting n8n is free for your own businesses. If RankScope is ever sold to other businesses, check
n8n's licence (the Sustainable Use License) first.

## 1. Install n8n

```bash
node -v                                   # n8n needs a current Node LTS (20 or 22); check n8n's docs for the minimum
sudo apt install -y build-essential python3   # only used if a part of n8n has to be compiled
npm install -g n8n                        # pm2 is already installed
```

## 2. Run it under pm2

Create `~/n8n.config.cjs`:

```js
module.exports = {
  apps: [
    {
      name: 'n8n',
      script: 'n8n',
      env: {
        N8N_LISTEN_ADDRESS: '127.0.0.1', // reachable from this server only
        N8N_PORT: '5678',
        GENERIC_TIMEZONE: 'Asia/Kolkata',
        TZ: 'Asia/Kolkata',
        // Generate once with `openssl rand -hex 32` and keep a copy somewhere safe: n8n encrypts every
        // saved login (Facebook, LinkedIn…) with it. Lose it and every login must be entered again.
        N8N_ENCRYPTION_KEY: 'paste-the-generated-key-here',
        // The editor is opened at https://n8n.regtechapi.in through Apache (step 4)
        N8N_HOST: 'n8n.regtechapi.in',
        N8N_PROTOCOL: 'https',
        WEBHOOK_URL: 'https://n8n.regtechapi.in/',
        N8N_PROXY_HOPS: '1', // trust Apache's X-Forwarded-* headers
      },
    },
  ],
};
```

Use the full path from `which n8n` as `script` if pm2 cannot find `n8n`.

```bash
pm2 start ~/n8n.config.cjs
pm2 save                     # pm2 startup was already set up for the app; this adds n8n to it
curl -s http://localhost:5678/healthz      # {"status":"ok"}
pm2 logs n8n --lines 30                    # if it is not ok
```

n8n keeps its data in `~/.n8n` (a SQLite database). It uses roughly 300–500 MB of memory.

## 3. Tell RankScope where n8n is

In the app's `server/.env`:

```
N8N_URL=http://localhost:5678
N8N_APP_URL=http://localhost:5000
```

`N8N_APP_URL` is how n8n reaches the app: straight to its port, so Apache's login is not in the way. Use the
app's real port if it is not 5000. Then `pm2 restart <the app's pm2 name>`.

## 4. The editor at https://n8n.regtechapi.in

Workflows, credentials and executions are then managed from the browser; the server is only needed to
update n8n, change its settings in `~/n8n.config.cjs`, or restore a backup. RankScope does **not** use this
address: it calls n8n inside the server on `localhost:5678`.

1. **DNS:** an `A` record `n8n.regtechapi.in` → the server's IP. Wait until `ping n8n.regtechapi.in` answers
   from that IP.
2. **Apache, plain http first** (certbot needs it to prove the domain). `apache2 -v` must be 2.4.47 or later for
   the websocket line in step 4.

   ```bash
   sudo a2enmod proxy proxy_http proxy_wstunnel headers ssl rewrite
   sudo nano /etc/apache2/sites-available/n8n.conf
   ```

   ```apache
   <VirtualHost *:80>
       ServerName n8n.regtechapi.in
       DocumentRoot /var/www/html
   </VirtualHost>
   ```

   ```bash
   sudo a2ensite n8n && sudo apache2ctl configtest && sudo systemctl reload apache2
   ```
3. **The certificate:** `sudo certbot --apache -d n8n.regtechapi.in` (choose "redirect" if asked). Certbot
   writes `/etc/apache2/sites-available/n8n-le-ssl.conf` (the https site) and redirects http to https.
4. **Send the https site to n8n:** add these lines inside `<VirtualHost *:443>` in `n8n-le-ssl.conf`:

   ```apache
       ProxyPreserveHost On
       RequestHeader set X-Forwarded-Proto "https"
       ProxyPass        / http://127.0.0.1:5678/ upgrade=websocket
       ProxyPassReverse / http://127.0.0.1:5678/
   ```

   ```bash
   sudo apache2ctl configtest && sudo systemctl reload apache2
   ```
5. Open https://n8n.regtechapi.in, create the **owner account** (a strong password), then turn on two-factor
   authentication: avatar → **Settings → Personal → Enable 2FA**.

**Optional, editor for the office only:** inside the 443 site, wrap the proxy in
`<Location /> Require ip <office IP> </Location>`. RankScope is unaffected (it uses localhost); keep
`/webhook/` open if outside services ever call n8n through the subdomain.

**Fallback without the subdomain:** an SSH tunnel, `ssh -L 5679:localhost:5678 <user>@<server>`, then
http://localhost:5679. With the tunnel, add `N8N_SECURE_COOKIE: 'false'` to the config (plain http).

## 5. Developer apps, once per platform

n8n posts with your own developer apps. Create the ones you need, then add them in n8n under
**Credentials** (n8n shows the redirect URL to register in each):

| Platform | Where | Notes |
|---|---|---|
| Facebook, Instagram | developers.facebook.com → create a Business app | Used only by your own admin accounts, it can usually post to your own Pages and Instagram Business accounts without Meta's full app review. The Instagram account must be a Business account linked to the Facebook Page |
| LinkedIn | linkedin.com/developers → create an app tied to the company page | A personal profile works with "Share on LinkedIn"; a **company page** needs the Community Management API, which LinkedIn must approve |
| X | developer.x.com | Posting may need a paid API plan |
| YouTube | console.cloud.google.com → OAuth client, enable the YouTube Data API v3 | |

Start with the platforms you post to most. The others can be added later; until then, those pieces are
posted by hand.

## 6. Connect each site in RankScope

### The one-click way (recommended)

1. In n8n: **Settings → n8n API → Create an API key**. In RankScope, **App settings → n8n** (admins): paste it as
   the n8n API key, and set the editor address to `https://n8n.regtechapi.in` so RankScope can link to the editor.
   It applies at once. (`N8N_API_KEY` / `N8N_EDITOR_URL` in `server/.env` still work as a fallback.)
2. In RankScope, **Marketing → Publishing → Channels → n8n**: add the accounts (each Facebook Page, Instagram
   account and LinkedIn page with its ID), paste the **Meta access token** (see below), and press **Set up n8n**.
3. RankScope creates the two credentials in n8n (the shared secret, and the Meta token), creates the workflow
   with them already on its nodes, publishes it, pings it and connects. The Meta token goes into n8n only.
4. **LinkedIn, X and YouTube** sign in through their own screens, which only a person can do: press **Open in
   n8n**, add their credential on each of those nodes (see step 7 below), then **Save and Publish**.

To add X or YouTube accounts later, or to change the Meta token, use **Rebuild the workflow in n8n** on the same
card: it updates the same workflow, keeps the secret and the address, and removes the old Meta credential.
Facebook Pages, Instagram accounts and LinkedIn pages can be added under **Accounts** without a rebuild.

### By hand (without an API key)

1. Keep the webhook path, or give each site its own (e.g. `/webhook/rankscope-tommyandfurry`).
2. **Generate** a secret and **Copy** it.
3. Tick the platforms this site posts to (you add the individual Pages and profiles after connecting).
4. **Download the starter workflow**; in n8n, **Workflows → Import from file**.
5. In n8n, **Credentials → New → Header Auth**: name `X-RankScope-Secret`, value = the secret. Select it on
   the workflow's first node ("RankScope sends a post").
6. **Meta** (Facebook and Instagram, any number of Pages): one **Query Auth** credential called "Meta access
   token" (name `access_token`), selected on **Get the Page token** and on each Instagram node (Generic Auth Type
   → Query Auth). Its value is **not a Page token**: the workflow asks Meta for each Page's own token per post.
   - **On the server:** a **system user token** (Meta Business settings → Users → System users → Add, assign
     it every Page and Instagram account with "Manage" / full control, then Generate token with
     `pages_manage_posts`, `pages_read_engagement`, `pages_show_list`, `instagram_basic`,
     `instagram_content_publish`). It does not expire.
   - **While testing:** your long-lived **user** token (Graph API Explorer → User Token → the same permissions →
     extend it in the Access Token Debugger). It lasts about 60 days.
7. **LinkedIn, X, YouTube** (ready-built too, each needs its sign-in):
   - **LinkedIn:** a "LinkedIn OAuth2 API" credential from your LinkedIn app, with Organization Support on and the
     scopes `w_member_social` and `w_organization_social`; select it on **Post to LinkedIn**. An account's ID in
     RankScope is `urn:li:organization:<number>` for a company page or `urn:li:person:<id>` for a profile. Select
     it on every LinkedIn node (image, video and document steps too); a rebuild carries it onto new ones.
   - **X:** an "X OAuth2 API" credential **per account** (scopes `tweet.write`, `users.read`, `offline.access`),
     on that account's **Post to X** node. Single text posts; threads and images go by hand.
   - **YouTube:** a "YouTube OAuth2 API" credential **per channel**, on its **Upload to YouTube** node (check the
     region and category there). The video is downloaded from its link and uploaded.
   - **Google Business Profile:** Google approves Business Profile API access per Cloud project first (request it
     at developers.google.com/my-business, "Request access"; until then every call answers a 0 quota). Then enable
     the "My Business Business Information API" and "Google My Business API" in that project, make a **Google Business
     Profile OAuth2 API** credential signed in as a manager of the profile, and select it on **Post to Google Business
     Profile**. An account's ID in RankScope is `accounts/<account id>/locations/<location id>` (or `<account>:<location>`).
8. **Save, then Publish** (top right). n8n only listens on `/webhook/…` once the workflow is published, and it
   runs the **published** version: every later change (an ID, a credential, a node) needs Save **and** Publish.
9. Back in RankScope, press **Connect**: it sends a ping; "n8n connected" means it works.
10. Under **Accounts this workflow posts to**, add every Page, Instagram account and profile with its ID, then
    **Save accounts**. Facebook Page IDs: Graph API Explorer → `me/accounts`. An Instagram account's ID:
    `{page-id}?fields=instagram_business_account`.

**What the workflow posts:** Facebook text, one photo, several photos (as one post), a video, a **Reel** (the Reels
upload, so it shows as a Reel) or a **Story** (photo frames or a video); Instagram one image, a carousel of 2–10, a
Reel or a **Story** (every frame created before any is published); LinkedIn text, one image or up to 20, a video, or
a carousel as a **PDF document** (RankScope makes the PDF from the slides when it publishes); X single text posts;
YouTube videos and Shorts, a long video with its **custom thumbnail** (the channel must be phone-verified; a refused
thumbnail is a warning on the published post); **Google Business Profile** posts (text, a photo and a button). A
Story's sticker (poll, question) cannot be added through the APIs. A post with several images goes out only if
every image uploaded. Rebuilding the workflow (Set up n8n again) keeps the LinkedIn, X, YouTube and Google Business
Profile sign-ins chosen on its nodes, and puts them on the new steps.
**Results:** the workflow also answers RankScope's daily metrics run (the "Metrics:" nodes at the top): followers, and
each recent post's likes, comments, shares and views, read from Facebook and Instagram with the Meta credential and from
YouTube with the channel's sign-in (a rebuild puts it on those nodes when there is one channel). Performance → Collect now
runs it at once. A workflow set up by hand does not have the branch: let RankScope build it to get results.
YouTube uploads are plain requests ("Start the YouTube upload" → "Download the video" → "Upload to YouTube"); select the
channel's "YouTube OAuth2 API" credential on the first and the last. Until Google audits the Cloud project, YouTube keeps
every API upload Private. RankScope refuses at scheduling time anything a destination cannot take, with the reason.

Test with one approved Facebook or LinkedIn text post and **Publish now**. When scheduling, tick the accounts
the piece goes to (or "All"); each is tracked, retried and taken off on its own.

**Upgrading from the first starter workflow** (one Page, a Page token in "Facebook Page token"): it ignores
`account.targetId` and keeps posting to the one Page in "Your account IDs". To post to several Pages,
re-download the workflow (or use the one-click setup), and publish it in place of the old one (same webhook path).

## 7. Send numbers and leads back (recommended)

Any n8n workflow can post to the app with the same `X-RankScope-Secret` header. The Channels screen shows
each site's addresses.

| Send to | Body | Shows up in |
|---|---|---|
| `…/metrics` | `{ "accounts": [{ "platform": "instagram", "date": "2026-10-05", "followers": 1340, "views": 5300, "likes": 402 }], "posts": [{ "platform": "instagram", "externalId": "1789…", "views": 900, "likes": 41 }] }` | Marketing → Performance |
| `…/lead` | anything, e.g. `{ "name", "message", "platform" }` | the leads pipeline (phase 7) |
| `…/comment` | anything | the reply tools (phase 7) |
| `…/result` | `{ "idempotencyKey", "ok", "externalId", "url", "error" }` | a slow upload's outcome |

A daily **Schedule Trigger → each platform's insights node → HTTP Request (POST …/metrics)** workflow keeps
Performance current without anyone typing numbers in. Views, likes and watch minutes are the platform's
28-day totals; followers is today's count.

## Troubleshooting

| What RankScope says | Fix |
|---|---|
| `N8N_URL is not set` | Step 3, then restart the app |
| `n8n did not answer (ECONNREFUSED)` | n8n is not running: `pm2 restart n8n`, then `pm2 logs n8n` |
| `n8n answered 404` | The workflow is not **published/active**, or its Webhook path differs from the one in RankScope |
| An error still shows an old value (e.g. `PASTE_YOUR_FACEBOOK_PAGE_ID`) | The change was saved but not **published**: press Publish |
| `Facebook: … Cannot parse access token` | The Query Auth value has quote marks, spaces or a cut-off token: paste the token alone |
| `Facebook: … (#200)` or `(#10)` on one Page only | The token's user or system user is not assigned to that Page, or lacks `pages_manage_posts` |
| `With more than one Facebook account, each needs its ID` | Fill in the Page ID on every Facebook line before saving |
| `n8n answered 403` | The secret in RankScope and the Header Auth credential differ |
| `did not report back within an hour` | Open the workflow's **Executions** in n8n to see where it stopped |

**Updating n8n:** `npm install -g n8n@latest && pm2 restart n8n`. **Backups:** `~/.n8n` and the encryption key, together.
