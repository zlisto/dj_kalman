import 'dotenv/config';
import http from 'node:http';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import { GoogleGenAI, Modality } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clipsDir = path.resolve(path.join(__dirname, 'clips'));

const app = express();
app.use(cors());
app.use(express.json({ limit: '32mb' }));

const PORT = Number(process.env.PORT) || 3001;
const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const TEXT_MODEL =
  process.env.GEMINI_TEXT_MODEL || 'gemini-3-flash-preview';
const MUSIC_MODEL =
  process.env.GEMINI_MUSIC_MODEL || 'lyria-3-clip-preview';

const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

/** Lyria 3 Clip preview: ~30s stereo clips (Google documents as 30-second clips). */
const CLIP_SECONDS = 30;

const SONG_PLAN_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Short evocative track title (invented; not a real song).',
    },
    artist: {
      type: 'string',
      description: 'Fictional artist, band, or DJ name.',
    },
    lyriaPrompt: {
      type: 'string',
      description:
        '3–6 sentence music-production prompt for Lyria: genre, tempo feel, instruments, vocals, mood, mix.',
    },
  },
  required: ['title', 'artist', 'lyriaPrompt'],
};

function parsePartyMinutes(theme, fallback = 60) {
  const m = theme.match(/(\d+)\s*(?:min|minutes|mins)\b/i);
  if (m) {
    return Math.max(1, Math.min(12 * 60, parseInt(m[1], 10)));
  }
  return fallback;
}

function buildDjPrompt({
  partyTheme,
  previousTracks,
  partyMinutes,
  trackIndex,
}) {
  const elapsedMin = (trackIndex * CLIP_SECONDS) / 60;
  const pct = Math.min(100, Math.round((elapsedMin / partyMinutes) * 100));
  const dynamics = previousTracks.length
    ? previousTracks
        .map(
          (t, i) =>
            `${i + 1}. "${t.title}" by ${t.artist} — ${t.lyriaPrompt}`,
        )
        .join('\n')
    : '(No prior tracks — open the set; establish the first vibe for this party theme.)';

  return `You are "DJ Kalman" (Kalman filter metaphor: measurement + dynamics).

You will output JSON only (schema enforced). Invent a plausible title and artist; they can be playful or fictional.

Field "lyriaPrompt": ONE music-production prompt (3–6 short sentences) for a single ${CLIP_SECONDS}-second stereo Lyria clip. Include genre, tempo feel, key instruments, vocal character if any, mood, and one or two production/mix cues.

MEASUREMENT (global party theme — stay anchored here):
${partyTheme.trim()}

DYNAMICS (previous clips — evolve from this trajectory; do not repeat wording; smooth energy handoff):
${dynamics}

Party timeline:
- Planned party length: ${partyMinutes} minutes.
- Each scratch adds one new ~${CLIP_SECONDS}-second clip. This will be track #${trackIndex + 1}.
- Approximate time into the party before this clip: ~${elapsedMin.toFixed(2)} minutes (~${pct}% through the planned party).
Shape the clip for this phase (warm-up, build, peak, or cool-down) while honoring the global theme.`;
}

function parseSongPlan(raw) {
  const text = (raw || '').trim();
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('Text model did not return valid JSON');
  }
  const title = String(obj.title || '').trim();
  const artist = String(obj.artist || '').trim();
  const lyriaPrompt = String(obj.lyriaPrompt || '').trim();
  if (!title || !artist || !lyriaPrompt) {
    throw new Error('JSON must include non-empty title, artist, and lyriaPrompt');
  }
  return { title, artist, lyriaPrompt };
}

async function generateSongPlan(ctx) {
  const prompt = buildDjPrompt(ctx);
  const res = await ai.models.generateContent({
    model: TEXT_MODEL,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseJsonSchema: SONG_PLAN_JSON_SCHEMA,
    },
  });
  return parseSongPlan(res.text);
}

function extractAudioParts(res) {
  let audioBase64 = null;
  let mimeType = 'audio/wav';
  let extraText = '';
  const parts = res.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    if (part.text) extraText += part.text;
    const inline = part.inlineData;
    if (inline?.data) {
      audioBase64 = inline.data;
      mimeType = inline.mimeType || mimeType;
    }
  }
  return { audioBase64, mimeType, extraText: extraText.trim() };
}

async function generateMusicClip(lyriaPrompt) {
  const res = await ai.models.generateContent({
    model: MUSIC_MODEL,
    contents: lyriaPrompt,
    config: {
      responseModalities: [Modality.TEXT, Modality.AUDIO],
    },
  });
  const { audioBase64, mimeType, extraText } = extractAudioParts(res);
  if (!audioBase64) {
    throw new Error('No audio in Lyria response');
  }
  return { audioBase64, mimeType, extraText };
}

function ensureClipsDir() {
  fs.mkdirSync(clipsDir, { recursive: true });
}

function extensionForMime(mime) {
  const m = (mime || '').toLowerCase().split(';')[0].trim();
  if (m === 'audio/mpeg' || m === 'audio/mp3') return 'mp3';
  if (m.includes('wav')) return 'wav';
  if (m.includes('flac')) return 'flac';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('webm')) return 'webm';
  if (m.includes('mp4') || m.includes('aac')) return 'm4a';
  return 'bin';
}

function saveClipFile(audioBase64, mimeType) {
  ensureClipsDir();
  const buf = Buffer.from(audioBase64, 'base64');
  const ext = extensionForMime(mimeType);
  const fileName = `${randomUUID()}.${ext}`;
  const filePath = path.join(clipsDir, fileName);
  fs.writeFileSync(filePath, buf);
  return fileName;
}

/** Only serve UUID filenames from clipsDir (no path traversal). */
const CLIP_FILE_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/i;

app.get('/api/clips/:name', (req, res) => {
  const name = req.params.name;
  if (!CLIP_FILE_RE.test(name)) {
    return res.status(404).end();
  }
  const filePath = path.join(clipsDir, name);
  const resolvedFile = path.resolve(filePath);
  const rel = path.relative(clipsDir, resolvedFile);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return res.status(404).end();
  }
  if (!fs.existsSync(resolvedFile)) {
    return res.status(404).end();
  }
  res.sendFile(resolvedFile);
});

app.get('/api/health', (_, res) => {
  res.json({ ok: true, hasKey: Boolean(apiKey) });
});

app.post('/api/scratch', async (req, res) => {
  try {
    if (!ai) {
      return res
        .status(500)
        .json({ error: 'Set GEMINI_API_KEY or GOOGLE_API_KEY on the server.' });
    }
    const {
      partyTheme,
      previousTracks = [],
      previousDescriptions,
      trackIndex,
    } = req.body || {};
    if (!partyTheme || typeof partyTheme !== 'string') {
      return res.status(400).json({ error: 'partyTheme (string) is required.' });
    }

    let tracks = Array.isArray(previousTracks) ? previousTracks : [];
    if (
      tracks.length === 0 &&
      Array.isArray(previousDescriptions) &&
      previousDescriptions.every((x) => typeof x === 'string')
    ) {
      tracks = previousDescriptions.map((lyriaPrompt, i) => ({
        title: `Track ${i + 1}`,
        artist: 'Unknown',
        lyriaPrompt,
      }));
    }
    const valid =
      tracks.length === 0 ||
      tracks.every(
        (t) =>
          t &&
          typeof t.title === 'string' &&
          typeof t.artist === 'string' &&
          typeof t.lyriaPrompt === 'string',
      );
    if (!valid) {
      return res.status(400).json({
        error:
          'previousTracks must be an array of { title, artist, lyriaPrompt }.',
      });
    }

    const partyMinutes = parsePartyMinutes(partyTheme);
    const ti =
      Number.isInteger(trackIndex) && trackIndex >= 0
        ? trackIndex
        : tracks.length;

    const plan = await generateSongPlan({
      partyTheme,
      previousTracks: tracks,
      partyMinutes,
      trackIndex: ti,
    });

    const { audioBase64, mimeType, extraText } = await generateMusicClip(
      plan.lyriaPrompt,
    );

    const clipFileName = saveClipFile(audioBase64, mimeType);
    const clipUrl = `/api/clips/${clipFileName}`;

    res.json({
      title: plan.title,
      artist: plan.artist,
      lyriaPrompt: plan.lyriaPrompt,
      clipSecondsTarget: CLIP_SECONDS,
      clipUrl,
      clipFileName,
      mimeType,
      lyriaNotes: extraText,
      partyMinutes,
      trackIndex: ti,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: e instanceof Error ? e.message : 'Generation failed',
    });
  }
});

const buildDir = path.join(__dirname, 'build');
if (fs.existsSync(buildDir)) {
  app.use(express.static(buildDir));
  app.get(/^(?!\/api\/).*/, (req, res) => {
    res.sendFile(path.join(buildDir, 'index.html'));
  });
}

const server = http.createServer(app);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `Port ${PORT} is already in use (another DJ Kalman / server still running?).\n` +
        `Stop that process or set PORT in .env to a free port.`,
    );
  } else {
    console.error('Server failed to start:', err.message || err);
  }
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`DJ Kalman API http://localhost:${PORT}`);
  console.log('Server is running — leave this window open. Press Ctrl+C to stop.');
  if (!apiKey) {
    console.warn('Warning: no GEMINI_API_KEY / GOOGLE_API_KEY set.');
  }
});
