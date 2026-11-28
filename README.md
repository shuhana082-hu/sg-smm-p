# SMM Panel (Cloudflare Workers + D1)

Flat layout (all files in one folder) so it can be uploaded to GitHub from a phone.

Cloudflare dashboard: Workers & Pages > Create > Import a repository > pick this repo.
- Project name: smm-panel
- Build command: (leave empty)
- Deploy command: npx wrangler deploy

After the first deploy: Worker > Settings > Variables and Secrets > add Secret SESSION_SECRET (random 32+ chars).
Open the site, register first (first account = admin), then open /admin.
