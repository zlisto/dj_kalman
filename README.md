# DJ Kalman

React + Node app: scratch a virtual turntable to generate **~30 second** music clips with **Google Lyria** (`lyria-3-clip-preview`). **Gemini** (`gemini-3-flash-preview` by default) writes each clip’s **title**, **artist**, and **Lyria prompt** using your **party theme** (measurement) and **prior clips** (dynamics)—a Kalman-style “measurement + dynamics” metaphor.

## Prerequisites

- **Node.js 20+** (recommended; required by `@google/genai`)
- A **Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey) with access to your chosen text model and **Lyria** music generation

## Environment variables

Create a `.env` file in the project root (same folder as `server.mjs`). **Do not commit `.env`.**

| Variable | Required | Description |
|----------|----------|-------------|
| `GEMINI_API_KEY` | Yes* | API key from AI Studio |
| `GOOGLE_API_KEY` | Yes* | Alternative name; the server accepts either |

\* At least one of `GEMINI_API_KEY` or `GOOGLE_API_KEY` must be set.

Optional:

| Variable | Default | Description |
|----------|---------|-------------|
| `GEMINI_TEXT_MODEL` | `gemini-3-flash-preview` | Model for JSON song plan (title, artist, `lyriaPrompt`) |
| `GEMINI_MUSIC_MODEL` | `lyria-3-clip-preview` | Lyria clip model (~30s) |
| `PORT` | `3001` | API port |

Copy from the template:

```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY=...
```

## Install

```bash
npm install
```

## Run (development)

Runs the **API on port 3001** and the **React app on port 3000** (with a proxy to the API).

```bash
npm run dev
```

Open **http://localhost:3000**.

- **API only:** `npm run server` (or `node server.mjs`)
- **Frontend only:** `npm start` (expects the API on 3001, or set `proxy` in `package.json`)

After changing `.env`, restart the server process.

## Run (production-style, single server)

Build the React app, then serve static files **and** `/api` from Node:

```bash
npm run build
node server.mjs
```

Open **http://localhost:3001** (or whatever `PORT` is). The server serves `build/` when that folder exists.

## How to use the app

1. Enter a **global party theme** (optionally include duration, e.g. `90 minutes`; default party length is 60 minutes if omitted) and click **Submit theme**.
2. **Scratch** the platter: press, drag one way, then the other, release. A procedural scratch sound plays during the drag.
3. Each successful scratch **generates** a clip, **saves** audio under `clips/` on the server, and **appends** it to the playlist. If something is already playing, the new clip is **queued**; when a clip ends, the **next** plays automatically.
4. Use **Play** / **Prev** / **Next** and the audio bar to control playback.

Generated files live in **`clips/`** (ignored by git). Format is usually **WAV** (depends on Lyria response MIME type).

## Project layout

- `server.mjs` — Express API: `/api/scratch`, `/api/clips/:file`, optional static `build/`
- `src/App.js` — UI, turntable, playlist, audio queue
- `src/scratchSound.js` — Web Audio scratch FX

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | API + React (recommended for development) |
| `npm run server` | API only (`node server.mjs`) |
| `npm start` | React only (port 3000) |
| `npm run build` | Production bundle into `build/` |
| `npm test` | Jest / React Testing Library |

## Troubleshooting

- **Port 3001 in use:** Stop other `node server.mjs` / `npm run dev` instances, or set `PORT` in `.env`.
- **`play()` interrupted:** The client serializes audio loads; if issues persist, avoid changing tracks faster than the browser can load.
- **Model errors:** Confirm model IDs in AI Studio; override with `GEMINI_TEXT_MODEL` / `GEMINI_MUSIC_MODEL`.

## License

Use and modify for your course or project as needed.
