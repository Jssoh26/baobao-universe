/* ---------------------------------------------------------------------------
   Background music. One <audio> element lives outside the page sections, so
   moving between pages never interrupts it. Playback only starts when the
   person presses ▶. Each partner saves their own track or playlist
   (music_preferences); volume and mute are remembered on this device only.
   Audio files are private: each play asks storage for a short-lived signed
   URL, which only members of the couple can get.
--------------------------------------------------------------------------- */

const MUSIC_LOCAL_KEY = "baobao.musicDevice";
const music = {
  tracks: [],      // uploaded songs in the library
  prefs: null,     // my saved choice
  queue: [],       // song ids to play
  index: 0,
  loadedId: null,  // song id currently in the <audio> element
  oneOff: false,   // "Play now" from the Songs page (not saved)
  retried: false
};

function musicEl(id) {
  return document.getElementById(id);
}

function musicDevice() {
  try {
    return JSON.parse(localStorage.getItem(MUSIC_LOCAL_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveMusicDevice() {
  const audio = musicEl("bgAudio");
  try {
    localStorage.setItem(MUSIC_LOCAL_KEY, JSON.stringify({ volume: audio.volume, muted: audio.muted }));
  } catch {}
}

async function loadMusic() {
  if (!window.baobao?.coupleId) return;
  music.tracks = (typeof songData !== "undefined" ? songData : []).filter(song => song.audio_path);

  const { data } = await db.from("music_preferences").select("*");
  music.prefs = (data || [])[0] || null;

  if (!music.oneOff) {
    const available = new Set(music.tracks.map(t => t.id));
    const queue = (music.prefs?.track_ids || []).filter(id => available.has(id));
    // Keep playing the current track if it is still in the new queue.
    const current = music.queue[music.index];
    music.queue = queue;
    music.index = Math.max(0, queue.indexOf(current));
  }
  renderMusicChooser();
  renderMusicBar();
}

function trackById(id) {
  return music.tracks.find(t => t.id === id) || null;
}

function renderMusicBar() {
  const bar = musicEl("musicBar");
  const audio = musicEl("bgAudio");
  const hasQueue = music.queue.length > 0;
  bar.hidden = !hasQueue;
  document.body.classList.toggle("has-music-bar", hasQueue);
  if (!hasQueue) return;

  const track = trackById(music.queue[music.index]);
  musicEl("musicTitle").textContent = track ? track.title : "Background music";
  musicEl("musicSub").textContent = music.oneOff
    ? " · playing now"
    : music.queue.length > 1 ? ` · ${music.index + 1} of ${music.queue.length}` : " · on repeat";
  const playing = !audio.paused;
  musicEl("musicPlay").textContent = playing ? "⏸" : "▶";
  musicEl("musicPlay").setAttribute("aria-label", playing ? "Pause" : "Play");
  musicEl("musicSkip").disabled = music.queue.length < 2;
  musicEl("musicMute").textContent = audio.muted ? "🔇" : "🔊";
  musicEl("musicMute").setAttribute("aria-pressed", String(audio.muted));
  musicEl("musicVolume").value = String(audio.volume);
}

async function signTrack(track) {
  const { data, error } = await db.storage.from("couple-media").createSignedUrl(track.audio_path, 60 * 60);
  if (error || !data?.signedUrl) throw new Error(error?.message || "This track is not available.");
  return data.signedUrl;
}

async function loadTrack(index, resumeAt = 0) {
  const audio = musicEl("bgAudio");
  const track = trackById(music.queue[index]);
  if (!track) throw new Error("This track is no longer in your library.");
  music.index = index;
  audio.src = await signTrack(track);
  audio.loop = music.queue.length === 1;
  music.loadedId = track.id;
  music.retried = false;
  if (resumeAt) audio.currentTime = resumeAt;
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: "Baobao Universe", album: "Our songs" });
    } catch {}
  }
  renderMusicBar();
}

async function playMusic() {
  const audio = musicEl("bgAudio");
  if (!music.queue.length) return;
  try {
    if (music.loadedId !== music.queue[music.index] || !audio.src) await loadTrack(music.index);
    await audio.play();
  } catch (error) {
    musicStatus(error.message || "Could not play this track.");
  }
  renderMusicBar();
}

function pauseMusic() {
  const audio = musicEl("bgAudio");
  if (audio && !audio.paused) audio.pause();
  renderMusicBar();
}

async function skipMusic() {
  if (music.queue.length < 2) return;
  const wasPlaying = !musicEl("bgAudio").paused;
  await loadTrack((music.index + 1) % music.queue.length);
  if (wasPlaying) await musicEl("bgAudio").play().catch(() => {});
  renderMusicBar();
}

// "Play now" on the Songs page: plays one track without changing my saved choice.
async function playTrackNow(songId) {
  music.oneOff = true;
  music.queue = [songId];
  music.index = 0;
  music.loadedId = null;
  await playMusic();
}

function stopMusic() {
  const audio = musicEl("bgAudio");
  if (!audio) return;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  Object.assign(music, { tracks: [], prefs: null, queue: [], index: 0, loadedId: null, oneOff: false });
  musicEl("musicBar").hidden = true;
  document.body.classList.remove("has-music-bar");
}

function musicStatus(message, isError = true) {
  const element = musicEl("bgMusicStatus");
  if (!element) return;
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError && message));
}

/* --------------------------- chooser --------------------------- */

function musicMode() {
  return document.querySelector('input[name="bgMode"]:checked')?.value || "track";
}

function renderMusicChooser() {
  const list = musicEl("bgTrackList");
  if (!list) return;
  if (!renderMusicChooser.initialised && music.prefs) {
    const radio = document.querySelector(`input[name="bgMode"][value="${music.prefs.mode}"]`);
    if (radio) radio.checked = true;
    renderMusicChooser.initialised = true;
  }
  const mode = musicMode();
  const chosen = music.prefs?.track_ids || [];
  list.innerHTML = "";
  // Only uploaded audio can keep playing across pages; with none yet there
  // is nothing to tick, so show how to add one instead of the form.
  const empty = !music.tracks.length;
  musicEl("bgModeGroup").hidden = empty;
  musicEl("bgMusicActions").hidden = empty && !music.prefs;
  if (empty) {
    list.innerHTML = `<li class="bg-empty"><b>No uploaded tracks yet.</b> Background music needs an audio file (MP3, M4A…), because YouTube songs can only play here on the Songs page. Press <b>＋ Upload Song</b>, choose <b>Upload audio</b>, then come back and tick it here.</li>`;
    return;
  }
  music.tracks.forEach(track => {
    const item = document.createElement("li");
    const input = document.createElement("input");
    input.type = mode === "track" ? "radio" : "checkbox";
    input.name = "bgTrack";
    input.value = track.id;
    input.id = `bg-${track.id}`;
    input.checked = mode === "track" ? chosen[0] === track.id : chosen.includes(track.id);
    const label = document.createElement("label");
    label.htmlFor = input.id;
    label.className = "checkbox-row";
    label.append(input, document.createTextNode(` ${track.title}`));
    item.appendChild(label);
    list.appendChild(item);
  });
}

async function saveBackgroundMusic() {
  const mode = musicMode();
  const ids = [...document.querySelectorAll('#bgTrackList input[name="bgTrack"]:checked')].map(i => i.value);
  if (!ids.length) {
    musicStatus(mode === "track" ? "Tap a track in the list above, then save." : "Tick at least one track in the list above, then save.");
    return;
  }
  const { error } = await db.rpc("set_my_background_music", { p_mode: mode, p_track_ids: ids });
  if (error) {
    musicStatus(error.message);
    return;
  }
  const audio = musicEl("bgAudio");
  const wasPlaying = !audio.paused;
  music.oneOff = false;
  await loadMusic();
  if (music.loadedId !== music.queue[music.index]) {
    audio.pause();
    music.loadedId = null;
    if (wasPlaying) await playMusic();
  }
  musicStatus(mode === "track" ? "Saved. Press ▶ in the player to listen." : `Saved a playlist of ${ids.length}. Press ▶ in the player to listen.`, false);
}

async function clearBackgroundMusic() {
  await db.rpc("clear_my_background_music");
  pauseMusic();
  music.oneOff = false;
  music.loadedId = null;
  await loadMusic();
  musicStatus("Background music cleared.", false);
}

/* --------------------------- wiring --------------------------- */

document.addEventListener("DOMContentLoaded", () => {
  const audio = musicEl("bgAudio");
  const device = musicDevice();
  audio.volume = Number.isFinite(device.volume) ? Math.min(1, Math.max(0, device.volume)) : 0.8;
  audio.muted = Boolean(device.muted);

  musicEl("musicPlay").onclick = () => (audio.paused ? playMusic() : pauseMusic());
  musicEl("musicSkip").onclick = () => skipMusic();
  musicEl("musicMute").onclick = () => { audio.muted = !audio.muted; saveMusicDevice(); renderMusicBar(); };
  musicEl("musicVolume").oninput = event => {
    audio.volume = Number(event.target.value);
    if (audio.volume > 0 && audio.muted) audio.muted = false;
    saveMusicDevice();
    renderMusicBar();
  };

  audio.addEventListener("play", renderMusicBar);
  audio.addEventListener("pause", renderMusicBar);
  audio.addEventListener("ended", () => { if (music.queue.length > 1) skipMusic().then(() => audio.play().catch(() => {})); });
  // Signed URLs expire after an hour: fetch a fresh one once and resume.
  audio.addEventListener("error", async () => {
    if (music.retried || !music.loadedId) return;
    music.retried = true;
    const at = audio.currentTime || 0;
    try {
      await loadTrack(music.index, at);
      await audio.play();
    } catch {}
  });

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => playMusic());
      navigator.mediaSession.setActionHandler("pause", () => pauseMusic());
      navigator.mediaSession.setActionHandler("nexttrack", () => skipMusic());
    } catch {}
  }
});
