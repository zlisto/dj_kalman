import { useCallback, useEffect, useRef, useState } from 'react';
import {
  scratchSoundArm,
  scratchSoundStop,
  scratchSoundUpdate,
} from './scratchSound';
import './App.css';

/** Ignore tiny angle noise when detecting scratch direction (radians). */
const SIGN_DELTA_MIN = 0.05;
/** Need at least one reverse (push then pull) during the same drag. */
const REVERSALS_NEEDED = 1;
/** Minimum total spin during the gesture so a flick doesn’t count (radians). */
const MIN_TOTAL_TRAVEL = 0.35;

const API_BASE = '';

function clipSrc(clipUrl) {
  if (!clipUrl) return '';
  if (clipUrl.startsWith('http://') || clipUrl.startsWith('https://')) {
    return clipUrl;
  }
  return `${API_BASE}${clipUrl}`;
}

function isPlayInterruptedError(e) {
  if (!e) return false;
  if (e.name === 'AbortError') return true;
  const m = String(e.message || '');
  return (
    m.includes('interrupted') ||
    m.includes('The play() request was interrupted') ||
    m.includes('new load request')
  );
}

function waitUntilCanPlay(el) {
  return new Promise((resolve, reject) => {
    if (!el) {
      reject(new Error('no element'));
      return;
    }
    if (el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      resolve();
      return;
    }
    const onOk = () => {
      el.removeEventListener('canplay', onOk);
      el.removeEventListener('error', onErr);
      resolve();
    };
    const onErr = () => {
      el.removeEventListener('canplay', onOk);
      el.removeEventListener('error', onErr);
      reject(new Error('audio load error'));
    };
    el.addEventListener('canplay', onOk, { once: true });
    el.addEventListener('error', onErr, { once: true });
  });
}

/** Serialize src changes + play() so Chrome never interrupts play with a new load. */
let deckAudioChain = Promise.resolve();

function enqueueDeckAudio(fn) {
  const p = deckAudioChain.then(() => fn());
  deckAudioChain = p.catch(() => {});
  return p;
}

async function deckLoadAndPlay(el, clipUrl) {
  if (!el || !clipUrl) return;
  const url = clipSrc(clipUrl);
  el.pause();
  el.src = url;
  try {
    await waitUntilCanPlay(el);
  } catch {
    throw new Error('Could not load audio');
  }
  try {
    await el.play();
  } catch (e) {
    if (!isPlayInterruptedError(e)) {
      throw e;
    }
  }
}

function usePointerScratch({ onScratch, disabled }) {
  const ref = useRef(null);
  const dragging = useRef(false);
  const lastRef = useRef({ t: 0, angle: 0 });
  const rotationRef = useRef(0);
  const lastSignRef = useRef(0);
  const reversalsRef = useRef(0);
  const totalTravelRef = useRef(0);

  const center = (el, clientX, clientY) => {
    const r = el.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  };

  const pointerAngle = (cx, cy, clientX, clientY) =>
    Math.atan2(clientY - cy, clientX - cx);

  const tryCommitScratch = useCallback(() => {
    const rev = reversalsRef.current;
    const travel = totalTravelRef.current;
    reversalsRef.current = 0;
    lastSignRef.current = 0;
    totalTravelRef.current = 0;
    if (
      !disabled &&
      rev >= REVERSALS_NEEDED &&
      travel >= MIN_TOTAL_TRAVEL
    ) {
      onScratch();
    }
  }, [disabled, onScratch]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    const onDown = async (ev) => {
      if (disabled) return;
      ev.preventDefault();
      dragging.current = true;
      const { cx, cy } = center(el, ev.clientX, ev.clientY);
      const ang = pointerAngle(cx, cy, ev.clientX, ev.clientY);
      lastRef.current = { t: ev.timeStamp, angle: ang };
      lastSignRef.current = 0;
      reversalsRef.current = 0;
      totalTravelRef.current = 0;
      try {
        await scratchSoundArm();
      } catch {
        /* Web Audio unavailable */
      }
      el.setPointerCapture(ev.pointerId);
    };

    const onMove = (ev) => {
      if (!dragging.current) return;
      const { cx, cy } = center(el, ev.clientX, ev.clientY);
      const ang = pointerAngle(cx, cy, ev.clientX, ev.clientY);
      const da = ang - lastRef.current.angle;
      let delta = da;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;

      const dt = Math.max(0.001, (ev.timeStamp - lastRef.current.t) / 1000);
      const radPerSec = delta / dt;
      scratchSoundUpdate(radPerSec, delta);

      totalTravelRef.current += Math.abs(delta);

      if (Math.abs(delta) >= SIGN_DELTA_MIN) {
        const sign = delta > 0 ? 1 : -1;
        const prev = lastSignRef.current;
        if (prev !== 0 && sign !== prev) {
          reversalsRef.current += 1;
        }
        lastSignRef.current = sign;
      }

      rotationRef.current += delta;
      el.style.setProperty('--platter-rot', `${rotationRef.current}rad`);
      lastRef.current = { t: ev.timeStamp, angle: ang };
    };

    const onUp = (ev) => {
      if (!dragging.current) return;
      dragging.current = false;
      scratchSoundStop();
      try {
        el.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
      tryCommitScratch();
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      scratchSoundStop();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [disabled, tryCommitScratch]);

  return ref;
}

export default function App() {
  const [draftTheme, setDraftTheme] = useState('');
  const [partyTheme, setPartyTheme] = useState('');
  const [tracks, setTracks] = useState([]);
  const [playingIndex, setPlayingIndex] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [apiOk, setApiOk] = useState(null);
  const audioRef = useRef(null);
  const tracksRef = useRef(tracks);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return undefined;
    const onEnded = () => {
      const list = tracksRef.current;
      setPlayingIndex((pi) => {
        if (pi === null || pi >= list.length - 1) {
          return pi;
        }
        const ni = pi + 1;
        const t = list[ni];
        if (t?.clipUrl) {
          void enqueueDeckAudio(async () => {
            const a = audioRef.current;
            if (a) {
              try {
                await deckLoadAndPlay(a, t.clipUrl);
              } catch {
                /* load or policy error — user can use controls */
              }
            }
          });
        }
        return ni;
      });
    };
    el.addEventListener('ended', onEnded);
    return () => el.removeEventListener('ended', onEnded);
  }, []);

  useEffect(() => {
    fetch(`${API_BASE}/api/health`)
      .then((r) => r.json())
      .then((d) => setApiOk(d.hasKey))
      .catch(() => setApiOk(false));
  }, []);

  const submitTheme = () => {
    const t = draftTheme.trim();
    if (!t) {
      setStatus('Add a party theme first.');
      return;
    }
    setPartyTheme(t);
    setTracks([]);
    setPlayingIndex(null);
    setStatus(
      'Party locked in — scratch back-and-forth on the record to drop the next clip (~30s).',
    );
  };

  const playClipAt = useCallback(async (index) => {
    const tr = tracks[index];
    if (!tr?.clipUrl) return;
    setPlayingIndex(index);
    try {
      await enqueueDeckAudio(() => deckLoadAndPlay(audioRef.current, tr.clipUrl));
    } catch (e) {
      if (!isPlayInterruptedError(e)) {
        setStatus('Playback was blocked — use the player controls to play.');
      }
    }
  }, [tracks]);

  const runGeneration = useCallback(async () => {
    if (!partyTheme || busy) return;
    setBusy(true);
    setStatus('Gemini Flash is naming the track and writing the Lyria prompt…');
    try {
      const previousTracks = tracks.map((x) => ({
        title: x.title,
        artist: x.artist,
        lyriaPrompt: x.lyriaPrompt,
      }));
      const res = await fetch(`${API_BASE}/api/scratch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partyTheme,
          previousTracks,
          trackIndex: previousTracks.length,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || res.statusText);
      }
      const clipSec = data.clipSecondsTarget || 30;
      const nextIndex = tracks.length;
      const newTrack = {
        title: data.title,
        artist: data.artist,
        lyriaPrompt: data.lyriaPrompt,
        lyriaNotes: data.lyriaNotes,
        clipUrl: data.clipUrl,
        at: new Date().toISOString(),
      };
      setTracks((t) => [...t, newTrack]);
      tracksRef.current = [...tracks, newTrack];

      const el = audioRef.current;
      const deckIsPlaying =
        playingIndex !== null &&
        el &&
        !el.paused &&
        el.src &&
        !el.ended;

      const elapsedMin = ((data.trackIndex + 1) * clipSec) / 60;
      const partyLine = `~${elapsedMin.toFixed(2)} min into the party`;

      if (deckIsPlaying) {
        setStatus(
          `Queued: ${data.title} — ${data.artist} · #${data.trackIndex + 1} in playlist · ${partyLine} (plays after this clip)`,
        );
      } else {
        setPlayingIndex(nextIndex);
        if (data.clipUrl) {
          try {
            await enqueueDeckAudio(() =>
              deckLoadAndPlay(audioRef.current, data.clipUrl),
            );
          } catch {
            setStatus(
              `Added: ${data.title} — ${data.artist} · press Play on the player.`,
            );
            return;
          }
        }
        setStatus(
          `${data.title} — ${data.artist} · track ${data.trackIndex + 1} · ${partyLine}`,
        );
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }, [partyTheme, busy, tracks, playingIndex]);

  const platterRef = usePointerScratch({
    onScratch: runGeneration,
    disabled: busy || !partyTheme,
  });

  const latestTrack =
    tracks.length > 0 ? tracks[tracks.length - 1] : null;
  const nowPlaying =
    playingIndex !== null && tracks[playingIndex] ? tracks[playingIndex] : null;

  return (
    <div className="app">
      <header className="hero">
        <h1>DJ Kalman</h1>
        <p className="tagline">
          Measurement = your party theme. Dynamics = every clip so far. Scratch
          the record back-and-forth to drop the next clip — Lyria 3 Clip makes
          about <strong>30 seconds</strong> of audio per generation.
        </p>
        {apiOk === false && (
          <p className="warn">
            API key not detected on the server. Add{' '}
            <code>GEMINI_API_KEY</code> to <code>.env</code> and restart{' '}
            <code>npm run dev</code>.
          </p>
        )}
      </header>

      <section className="panel theme-panel">
        <label className="label" htmlFor="theme">
          Global party theme
        </label>
        <textarea
          id="theme"
          className="textarea"
          rows={4}
          placeholder={`Example: Neon rooftop house party, 90 minutes — glossy French house, disco strings, sweaty joy.`}
          value={draftTheme}
          onChange={(e) => setDraftTheme(e.target.value)}
        />
        <p className="hint">
          Mention duration in minutes (e.g. &quot;90 minutes&quot;). If you
          omit it, we assume <strong>60 minutes</strong>. Each back-and-forth
          scratch adds one ~30-second clip; we tell Gemini how far into the
          party you are.
        </p>
        <button type="button" className="btn primary" onClick={submitTheme}>
          Submit theme
        </button>
        {partyTheme && (
          <div className="committed">
            <span className="committed-label">Active theme</span>
            <p>{partyTheme}</p>
          </div>
        )}
      </section>

      <section className="deck">
        <div className="deck-current-cue" aria-live="polite">
          <span className="deck-current-label">Now playing</span>
          {nowPlaying ? (
            <p className="deck-current-text">
              <span className="track-title">{nowPlaying.title}</span>
              <span className="track-by"> — </span>
              <span className="track-artist">{nowPlaying.artist}</span>
            </p>
          ) : latestTrack ? (
            <p className="deck-current-placeholder">
              Press play on a set list track or generate a new clip.
            </p>
          ) : (
            <p className="deck-current-placeholder">
              {partyTheme
                ? 'No clip yet — scratch the record forward and back in one drag.'
                : 'Submit a party theme to start.'}
            </p>
          )}
        </div>

        <div className="deck-inner">
          <div
            ref={platterRef}
            className={`platter ${busy || !partyTheme ? 'platter-idle' : ''}`}
            role="application"
            aria-label="Turntable platter — scratch back and forth to generate"
          >
            <div className="platter-label">
              <span className="platter-glyph" aria-hidden>
                ⟲
              </span>
              <small>drag ↔ reverse</small>
            </div>
          </div>
          <div className="tonearm" aria-hidden />
        </div>

        <div className="deck-latest" aria-live="polite">
          {latestTrack ? (
            <>
              <span className="deck-latest-label">Latest track</span>
              <p className="deck-latest-prompt">
                <span className="track-title">{latestTrack.title}</span>
                <span className="track-by"> — </span>
                <span className="track-artist">{latestTrack.artist}</span>
              </p>
            </>
          ) : (
            <p className="deck-latest-empty">
              Title and artist for the new clip will show here after you scratch.
            </p>
          )}
        </div>

        <p className="scratch-hint">
          {partyTheme
            ? busy
              ? 'Generating…'
              : 'Press on the record, drag one way, then the other, and release.'
            : 'Submit a party theme to unlock the platter.'}
        </p>
      </section>

      <section className="panel playlist-panel">
        <div className="playlist-head">
          <h2>Playlist ({tracks.length})</h2>
          {tracks.length > 0 && (
            <div className="playlist-transport">
              <button
                type="button"
                className="btn ghost sm"
                disabled={
                  tracks.length === 0 ||
                  (playingIndex !== null && playingIndex <= 0)
                }
                onClick={() => {
                  if (tracks.length === 0) return;
                  const i =
                    playingIndex === null
                      ? tracks.length - 1
                      : playingIndex - 1;
                  playClipAt(i);
                }}
              >
                Prev
              </button>
              <button
                type="button"
                className="btn ghost sm"
                disabled={
                  tracks.length === 0 ||
                  (playingIndex !== null &&
                    playingIndex >= tracks.length - 1)
                }
                onClick={() => {
                  if (tracks.length === 0) return;
                  const i = playingIndex === null ? 0 : playingIndex + 1;
                  playClipAt(i);
                }}
              >
                Next
              </button>
            </div>
          )}
        </div>
        <p className="playlist-note muted">
          Scratching generates a clip and <strong>appends it to this queue</strong>.
          If something is already playing, the new one waits its turn; when a clip
          ends, the next starts automatically. Files live under <code>clips/</code>{' '}
          on the server.
        </p>
        {tracks.length === 0 ? (
          <p className="muted">No clips yet.</p>
        ) : (
          <ol className="setlist">
            {tracks.map((tr, i) => (
              <li
                key={`${tr.at}-${i}`}
                className={i === playingIndex ? 'setlist-active' : ''}
              >
                <span className="track-num">{i + 1}</span>
                <div className="setlist-main">
                  <p className="track-desc">
                    <span className="track-title">{tr.title}</span>
                    <span className="track-by"> — </span>
                    <span className="track-artist">{tr.artist}</span>
                  </p>
                </div>
                <button
                  type="button"
                  className="btn play-btn"
                  disabled={!tr.clipUrl}
                  onClick={() => playClipAt(i)}
                >
                  Play
                </button>
              </li>
            ))}
          </ol>
        )}
        <audio
          ref={audioRef}
          className="deck-audio"
          controls
          preload="metadata"
        />
        {status && <p className="status">{status}</p>}
      </section>
    </div>
  );
}
