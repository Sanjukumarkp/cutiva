# Deploying Cutiva (Live Public Demo Link)

Cutiva uses **FFmpeg**, **`libass`**, and the **`Inter`** font to render burned-in animated captions and 1080p/4K MP4 exports, so deploy it on a Docker host rather than serverless functions.

## Option 1: Render (Fastest One-Click Blueprint)
1. Push this folder to a **GitHub** repository.
2. In Render, choose **New → Blueprint** and select the repository (`render.yaml` is already configured).
3. Attach the persistent `/app/data` disk (20 GB) and optionally set `DEEPGRAM_API_KEY` and `GEMINI_API_KEY`.
4. Render builds the Dockerfile and gives you a live HTTPS URL.

## Option 2: Railway
1. Connect the GitHub repository in Railway (`Dockerfile` is detected automatically).
2. Add a persistent **Volume** mounted at `/app/data`.
3. Set `PORT=3000` (and optional `DEEPGRAM_API_KEY` / `GEMINI_API_KEY`).
4. Generate a public domain under **Settings → Networking**.

## Option 3: Docker / Any VPS
```bash
docker compose up --build -d
```
The studio starts on port `3000` with persistent uploads, proxies, and exports stored in the `cutiva_data` volume.
