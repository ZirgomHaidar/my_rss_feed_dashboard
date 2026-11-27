# Universal RSS Dashboard

A combined RSS/Atom aggregator and React dashboard built with **Next.js (Vercel)** + **Python & GitHub Actions (GitHub Pages)**.

- **Auto-refreshes every 30 minutes** via `.github/workflows/build-feed.yml` (`*/30 * * * *`)
- **Feed Timeline tab:** Browse merged posts from GitHub, YouTube, Hugging Face, websites, and Instagram with search and category filters
- **Manage Sources tab:** Add, mute/enable, or remove feeds directly from the web UI (auto-discovers GitHub `.atom`, YouTube `@handle` feeds, and website `<link rel="alternate">` feeds)

---

## Local Development

1. Install Node & Python dependencies:
   ```bash
   npm install
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   ```
2. Build the feed once locally:
   ```bash
   .venv/bin/python scripts/build_feed.py
   ```
3. Start the dashboard:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## Deploying to GitHub + Vercel

### 1. Push to GitHub & Enable GitHub Pages
1. Create a GitHub repository and push this project to `main`.
2. In your GitHub repo, go to **Settings -> Pages**.
3. Under **Build and deployment -> Source**, select **GitHub Actions**.
4. Go to **Actions -> Build Universal RSS Feed** and click **Run workflow** once (or wait for the push workflow to finish).
   Your universal RSS feed will be live at:
   `https://<your-username>.github.io/<your-repo>/feed.xml`

### 2. Deploy the Dashboard to Vercel
1. Import the same GitHub repository in **Vercel**.
2. Add these **Environment Variables** in Vercel Project Settings:
   - `GITHUB_REPO`: `<your-username>/<your-repo>`
   - `GITHUB_TOKEN`: A GitHub Fine-Grained Personal Access Token with **Contents (Read & Write)** and **Actions (Read & Write)** permissions on that repository
   - `GITHUB_BRANCH`: `main`
3. Deploy! Now every add/mute/remove on your Vercel site commits straight to `feeds.yaml` on GitHub and automatically triggers a fresh `feed.xml` build.
