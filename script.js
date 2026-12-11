/* ---------------------------
   STATE
---------------------------- */
let currentPage = 5;
const totalPages = 6;

let playMode = "once";
let currentIndex = -1;
let currentLyrics = "";
let editingDiaryId = null;
let selectedMood = "";
let diaryData = [];

const today = new Date();

let diaryCalendarYear = today.getFullYear();
let diaryCalendarMonth = today.getMonth();

let selectedDiaryId = null;
let selectedDiaryDate = null;

let memoryImageSource = "file";
let selectedMemoryFile = null;
let editingVideoId = null;
let editingMemoryId = null;
let memoryData = [];
let videoData = [];







/* ---------------------------
   PAGE NAVIGATION
---------------------------- */

function showPage(page) {

  // remove active from all
  document.querySelectorAll(".section").forEach(sec => {

    sec.classList.remove("active");

    // fully disable hidden pages
    sec.setAttribute("aria-hidden", "true");

    sec.inert = true;
    });


  // activate target page
  const activePage = document.getElementById("page" + page);

  activePage.classList.add("active");

  activePage.removeAttribute("aria-hidden");

  activePage.inert = false;


  // reset scroll INSIDE page
  activePage.scrollTop = 0;

  currentPage = page;

  updateRoadmap();

  // Refresh Xiaobaobao (care given in Chrome) whenever the Pet page opens.
  if (page === 8 && typeof loadPet === "function" && window.baobao?.coupleId) {
    loadPet();
  }

  // Health and Baobao Fit refresh whenever their page opens (EXP may have
  // changed from Telegram or the partner's couple challenge).
  if (page === 10 && typeof loadHealth === "function" && window.baobao?.coupleId) {
    loadHealth();
  }
  if (page === 11 && typeof loadFitness === "function" && window.baobao?.coupleId) {
    loadFitness();
  }

  // The schedule is fetched when the Calendar page opens (never cached in the page).
  if (page === 9 && typeof loadCalendarEvents === "function" && window.baobao?.coupleId) {
    loadCalendarEvents();
  }
}

function next() {
  if (currentPage < totalPages) {
    showPage(currentPage + 1);
  }
}

function prev() {
  if (currentPage > 1) {
    showPage(currentPage - 1);
  }
}

// goTo(10, "food") opens a page on one of its inner tabs (the Food tracker).
function goTo(page, tab) {
  showPage(page);
  if (tab) {
    const list = document.querySelector(`#page${page} [data-inner-tabs]`);
    if (list && typeof selectInnerTab === "function") selectInnerTab(list.dataset.innerTabs, tab, true);
    updateRoadmap();
  }
  closeMobileSidebar();
}

/* ---------------------------
   ROADMAP
---------------------------- */

function updateRoadmap() {
  // Two nav items can open the same page on different tabs (Health and the
  // Food tracker): the one for the open tab is marked, else the default one.
  const items = [...document.querySelectorAll(".nav-item")];
  const onPage = items.filter(item => Number(item.dataset.page) === currentPage);
  let active = onPage[0];
  if (onPage.length > 1) {
    const tab = document.querySelector(`#page${currentPage} [data-inner-tabs] [role="tab"][aria-selected="true"]`)?.dataset.tab;
    active = onPage.find(item => item.dataset.tab === tab) || onPage.find(item => item.hasAttribute("data-nav-default")) || onPage[0];
  }
  items.forEach(item => {
    const on = item === active;
    item.classList.toggle("active", on);
    if (on) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  // The group holding the open page is marked and opened.
  document.querySelectorAll(".nav-group").forEach(group => {
    const holds = !!active && group.contains(active);
    group.classList.toggle("has-active", holds);
    if (holds) setNavGroupOpen(group.querySelector(".nav-group-toggle"), true);
  });
}

function setNavGroupOpen(toggle, open) {
  if (!toggle) return;
  toggle.setAttribute("aria-expanded", String(open));
  const items = document.getElementById(toggle.getAttribute("aria-controls"));
  if (items) items.hidden = !open;
}

function toggleNavGroup(toggle) {
  setNavGroupOpen(toggle, toggle.getAttribute("aria-expanded") !== "true");
}

// Switching tabs on a page (e.g. Health ↔ Food) updates which nav item is marked.
document.addEventListener("innertab", () => updateRoadmap());



/* ---------------------------
   PLAY MODE
---------------------------- */

function setMode(mode) {
  playMode = mode;
}



/* ---------------------------
   SCRAPBOOK DATA
---------------------------- */

// const images = [
//   {file: "images/baobao kiss baobao sleep.jpg", caption: "Baobao kissing sleepy Baobao"},
//   {file: "images/buy baby cactus.jpg", caption: "Buying a baby cactus together"},
//   {file: "images/baobao tie ribbon.jpg", caption: "Baobao tying a ribbon"},
//   {file: "images/first meeting after CNY.jpg", caption: "First meeting after CNY"},
//   {file: "images/hall_huggies.jpg", caption: "Hugging in the hall"},
//   {file: "images/helpful baobao.jpg", caption: "Helpful Baobao"},
//   {file: "images/hold hand first date.jpg", caption: "Holding hands on our first date"},
//   {file: "images/hug dog dog.jpg", caption: "Hugging dog dog"},
//   {file: "images/tian deng.jpg", caption: "Tian Deng moment"},
//   {file: "images/a kiss b4 better lunch.jpg", caption: "A kiss before a better lunch"},
//   {file: "images/ai shen helmet.jpg", caption: "Ai Shen helmet"},
//   {file: "images/bakwa.jpg", caption: "First time “bakwa bao”"},
//   {file: "images/baobao dabao nasilemak.jpg", caption: "Dabao nasi lemak"},
//   {file: "images/baobao fav place in ntu.jpg", caption: "Favourite place in NTU"},
//   {file: "images/baobao sp jacket.jpg", caption: "SP jacket moment"},
//   {file: "images/baobao universe spaceship.jpg", caption: "Baobao Universe spaceship"},
//   {file: "images/bbt while waiting for pasta express.jpg", caption: "BBT waiting for pasta express"},
//   {file: "images/better lunch with ginger tea.jpg", caption: "Better lunch with ginger tea"},
//   {file: "images/dinner at tama.jpg", caption: "Dinner at Tama"},
//   {file: "images/dry hair shocked.jpg", caption: "Dry hair shocked"},
//   {file: "images/first date scenary.jpg", caption: "First date scenery"},
//   {file: "images/first day motor and condo.jpg", caption: "First day motor & condo"},
//   {file: "images/first firework.jpg", caption: "First firework"},
//   {file: "images/going to asrjc for lit night.jpg", caption: "ASRJC lit night"},
//   {file: "images/hall 16 dinner.jpg", caption: "Hall 16 dinner"},
//   {file: "images/hall16 better lunch.jpg", caption: "Hall 16 lunch"},
//   {file: "images/heartshape cheek.jpg", caption: "Heart-shaped cheek"},
//   {file: "images/heartshape cheeks.jpg", caption: "Heart-shaped cheeks"},
//   {file: "images/ice kacang and wanton mee.jpg", caption: "Ice kacang & wanton mee"},
//   {file: "images/kiss kiss in hall.jpg", caption: "Kiss in hall"},
//   {file: "images/LinkedIn.jpg", caption: "LinkedIn moment"},
//   {file: "images/nice weather in ns.jpg", caption: "Nice weather in NS"},
//   {file: "images/nie breakfast.jpg", caption: "NIE breakfast"},
//   {file: "images/pasta express day.jpg", caption: "Pasta express day"},
//   {file: "images/valentines.jpg", caption: "Valentine’s Day"},
//   {file: "images/ya fan.jpg", caption: "Ya fan moment"}
// ];

// /* ---------------------------
//    LOAD SCRAPBOOK
// ---------------------------- */

// function loadScrapbook() {
//   const container = document.getElementById("scrapbook");
//   container.innerHTML = ""; // clear first

//   images.forEach(img => {
//     const div = document.createElement("div");
//     div.className = "note";

//     div.innerHTML = `
//   <img src="${img.file}" onclick="openImg(this)">
//   <div class="caption">${img.caption}</div>
// `;

//     container.appendChild(div);
//   });
// }

async function loadMemories() {
  const container = document.getElementById("scrapbook");
  container.innerHTML = "";

  const { data, error } = await db
    .from("memories")
    .select("*")
    .order("memory_date", { ascending: false });

  if (error) {
    alert(error.message);
    return;
  }

  memoryData = data || [];

  if (!data.length) {
    container.innerHTML = `<p class="loading-text">No memories yet.</p>`;
    setHomeCount("homeMemoriesCount", 0);
    return;
  }

  const signedUrls = await getSignedMediaUrls(
    data.map(memory => memory.storage_path).filter(Boolean)
  );

  data.forEach(memory => {
    const div = document.createElement("div");
    div.className = "note";

    const imageUrl = memory.storage_path
      ? signedUrls[memory.storage_path] || ""
      : memory.image_url;

    memory.display_url = imageUrl;
    const meta = [formatMemoryDate(memory.memory_date), memory.location].filter(Boolean).join(" · ");

    div.innerHTML = `
      <img src="${escapeHtmlAttribute(imageUrl)}" alt="${escapeHtmlAttribute(memory.caption || "Memory")}" onclick="openImg(this)">
      <div class="caption">${escapeHtml(memory.caption || "")}</div>
      ${meta ? `<p class="memory-meta">${escapeHtml(meta)}</p>` : ""}
      <div class="memory-actions">
        <button type="button" onclick="editMemory('${memory.id}')" aria-label="Edit memory${memory.caption ? `: ${escapeHtmlAttribute(memory.caption)}` : ""}">✏ Edit</button>
        <button type="button" class="danger" onclick="deleteMemory('${memory.id}')" aria-label="Delete memory${memory.caption ? `: ${escapeHtmlAttribute(memory.caption)}` : ""}">🗑</button>
      </div>
    `;

    container.appendChild(div);
  });

  setHomeCount("homeMemoriesCount", data.length);
}

function formatMemoryDate(value) {
  if (!value) return "";
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function editMemory(id) {
  const memory = memoryData.find(item => item.id === id);
  if (!memory) {
    alert("Memory could not be found.");
    return;
  }
  resetMemoryForm();
  editingMemoryId = memory.id;
  document.getElementById("memoryCaptionInput").value = memory.caption || "";
  document.getElementById("memoryDateInput").value = memory.memory_date ? String(memory.memory_date).slice(0, 10) : "";
  document.getElementById("memoryLocationInput").value = memory.location || "";
  document.getElementById("memoryModalTitle").textContent = "Edit Memory";
  document.getElementById("memorySourceLabel").textContent = "Replace the photo (optional)";
  document.getElementById("memorySaveButton").textContent = "Save Changes";
  if (memory.display_url) showMemoryPreview(memory.display_url);
  document.getElementById("memoryModal").classList.add("active");
}

async function deleteMemory(id) {
  const memory = memoryData.find(item => item.id === id);
  if (!memory) {
    alert("Memory could not be found.");
    return;
  }
  const name = memory.caption ? `"${memory.caption}"` : "this memory";
  if (!confirm(`Delete ${name}? The photo is removed for both of you and can't be brought back.`)) {
    return;
  }

  const { data, error } = await db.from("memories").delete().eq("id", id).select();
  if (error) {
    alert(error.message);
    return;
  }
  if (!data || data.length === 0) {
    alert("Nothing was deleted.");
    return;
  }
  // The uploaded file goes too, so it doesn't linger in storage.
  if (memory.storage_path) {
    const { error: removeError } = await db.storage.from("couple-media").remove([memory.storage_path]);
    if (removeError) console.error("Remove memory file error:", removeError);
  }
  await loadMemories();
}

// Private media lives in the "couple-media" bucket and is shown through
// short-lived signed URLs, so only couple members can open it.
async function getSignedMediaUrls(paths) {
  if (!paths.length) {
    return {};
  }

  const { data, error } = await db.storage
    .from("couple-media")
    .createSignedUrls(paths, 60 * 60);

  if (error) {
    console.error("Signed URL error:", error);
    return {};
  }

  return Object.fromEntries(
    (data || [])
      .filter(item => item.signedUrl)
      .map(item => [item.path, item.signedUrl])
  );
}

function setHomeCount(id, value) {
  const element = document.getElementById(id);

  if (element) {
    element.textContent = String(value);
  }
}

/* ---------------------------
   LIGHTBOX
---------------------------- */

function openImg(img) {
  document.getElementById("lightbox").style.display = "flex";
  document.getElementById("lightbox-img").src = img.src;
}

function closeImg() {
  document.getElementById("lightbox").style.display = "none";
}

/* ---------------------------
   LOVE COUNTER
---------------------------- */
let loveCounterTimer = null;

function getTogetherSince() {
  const value = window.baobao?.couple?.together_since;
  return value ? new Date(`${value}T00:00:00`) : null;
}

function updateLoveCounter() {

  clearInterval(loveCounterTimer);

  const startDate = getTogetherSince();
  const counter = document.getElementById("loveDays");

  if (!startDate) {
    if (counter) {
      counter.innerHTML = "";
    }
    return;
  }

  function refreshCounter() {

    const now = new Date();

    const diff = now - startDate;

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));

    const hours = Math.floor(
      (diff % (1000 * 60 * 60 * 24)) /
      (1000 * 60 * 60)
    );

    const minutes = Math.floor(
      (diff % (1000 * 60 * 60)) /
      (1000 * 60)
    );

    const seconds = Math.floor(
      (diff % (1000 * 60)) /
      1000
    );

    const counter = document.getElementById("loveDays");

    if (counter) {

      counter.innerHTML = `
        <div class="love-days">${days} days together</div>
        <div class="love-clock">${hours}h ${minutes}m ${seconds}s</div>
      `;
    }

  }

  refreshCounter();

  loveCounterTimer = setInterval(refreshCounter, 1000);
}

/* ---------------------------
  Song Buttons
---------------------------- */

let songData = [];
let songSource = "file";
let selectedSongFile = null;

const SONG_AUDIO_TYPES = {
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/ogg": "ogg", "audio/webm": "webm"
};
const SONG_MAX_BYTES = 50 * 1024 * 1024;

// Songs start folded to a few rows (at most SONGS_FOLDED); "Show all"
// opens the rest and "Show fewer" folds them again.
const SONGS_FOLDED = 9;
let songsExpanded = false;
let currentSongId = null;

function renderSongButtons(songs) {
  const container = document.getElementById("songButtons");
  container.innerHTML = "";

  songs.forEach(song => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.songId = song.id;
    button.textContent = song.audio_path ? `🎧 ${song.title}` : song.title;
    button.onclick = () => showSong(song);
    container.appendChild(button);
  });
  markCurrentSong();
  updateSongToggle();
}

function markCurrentSong() {
  document.querySelectorAll("#songButtons button").forEach(button => {
    const on = currentSongId !== null && button.dataset.songId === String(currentSongId);
    button.classList.toggle("active-song", on);
    button.setAttribute("aria-pressed", String(on));
  });
}

function toggleSongList() {
  songsExpanded = !songsExpanded;
  updateSongToggle();
}

// Shows the toggle only when some songs are folded away.
function updateSongToggle() {
  const container = document.getElementById("songButtons");
  const toggle = document.getElementById("songToggle");
  if (!container || !toggle) return;
  const buttons = [...container.querySelectorAll("button")];
  container.classList.toggle("collapsed", !songsExpanded);
  let folded = 0;
  if (!songsExpanded) {
    const limit = container.getBoundingClientRect().bottom;
    folded = buttons.filter(button =>
      getComputedStyle(button).display === "none" ||
      button.getBoundingClientRect().bottom > limit + 1
    ).length;
  }
  toggle.hidden = !songsExpanded && folded === 0;
  toggle.setAttribute("aria-expanded", String(songsExpanded));
  toggle.textContent = songsExpanded ? "Show fewer" : `Show all ${buttons.length} songs`;
}

window.addEventListener("resize", () => {
  if (!songsExpanded) updateSongToggle();
});

// Existing YouTube songs play in the embed; uploaded tracks use the
// background player so they keep playing across pages.
function showSong(song) {
  const isTrack = Boolean(song.audio_path);
  const player = document.getElementById("youtubePlayer");
  currentSongId = song.id;
  markCurrentSong();
  document.getElementById("songViewer").classList.add("has-song");

  document.getElementById("trackPanel").hidden = !isTrack;
  player.hidden = isTrack;

  if (isTrack) {
    player.src = "";
    document.getElementById("nowPlaying").textContent = song.title;
    document.getElementById("trackPlayNow").onclick = () => playTrackNow(song.id);
    document.getElementById("trackDelete").onclick = () => deleteTrack(song);
  } else {
    // Two soundtracks at once would clash: pause background music for videos.
    if (typeof pauseMusic === "function") pauseMusic();
    player.src = `https://www.youtube.com/embed/${song.youtube_id}?autoplay=1`;
    document.getElementById("nowPlaying").textContent = "Now playing: " + song.title;
  }

  document.getElementById("lyricsTitle").textContent = song.title;

  // textContent (not innerHTML): lyrics are user-provided text.
  const lyrics = document.getElementById("lyricsContent");
  lyrics.textContent = song.lyrics || "No lyrics for this one yet.";
  lyrics.style.whiteSpace = "pre-line";
}

// Kept for any old links/callers.
function playYouTubeSong(song) {
  showSong(song);
}

function openUploadModal() {
  resetSongForm();
  document.getElementById("uploadModal").classList.add("active");
}

function closeUploadModal() {
  document.getElementById("uploadModal").classList.remove("active");
  resetSongForm();
}

function resetSongForm() {
  selectedSongFile = null;
  document.getElementById("songTitleInput").value = "";
  document.getElementById("youtubeUrlInput").value = "";
  document.getElementById("lyricsInput").value = "";
  document.getElementById("songFileInput").value = "";
  document.getElementById("songFileName").textContent = "No file selected";
  setSongSource("file");
}

function setSongSource(source) {
  songSource = source;
  const file = source === "file";
  document.getElementById("songFileSection").hidden = !file;
  document.getElementById("songLinkSection").hidden = file;
  document.getElementById("songFileTab").classList.toggle("active", file);
  document.getElementById("songLinkTab").classList.toggle("active", !file);
}

function songFileExtension(file) {
  return SONG_AUDIO_TYPES[file.type] || (file.name.split(".").pop() || "").toLowerCase();
}

function previewSongFile(event) {
  const file = event.target.files[0];
  selectedSongFile = null;
  document.getElementById("songFileName").textContent = "No file selected";
  if (!file) return;

  const extension = songFileExtension(file);
  if (!["mp3", "m4a", "aac", "wav", "ogg", "webm"].includes(extension)) {
    alert("Please choose an MP3, M4A/AAC, WAV, OGG or WEBM audio file.");
    event.target.value = "";
    return;
  }
  if (file.size > SONG_MAX_BYTES) {
    alert("The file must be 50 MB or smaller.");
    event.target.value = "";
    return;
  }
  selectedSongFile = file;
  document.getElementById("songFileName").textContent =
    `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
  const title = document.getElementById("songTitleInput");
  if (!title.value.trim()) title.value = file.name.replace(/\.[^.]+$/, "");
}

function audioDuration(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    const done = value => { URL.revokeObjectURL(url); resolve(value); };
    probe.preload = "metadata";
    probe.onloadedmetadata = () => done(Number.isFinite(probe.duration) ? Math.round(probe.duration) : null);
    probe.onerror = () => done(null);
    setTimeout(() => done(null), 4000);
    probe.src = url;
  });
}

async function deleteTrack(song) {
  if (!confirm(`Delete "${song.title}" for both of you? This removes the audio file too.`)) return;
  const { data, error } = await db.from("songs").delete().eq("id", song.id).select();
  if (error || !data?.length) {
    alert(error?.message || "Nothing was deleted.");
    return;
  }
  await db.storage.from("couple-media").remove([song.audio_path]);
  document.getElementById("trackPanel").hidden = true;
  document.getElementById("nowPlaying").textContent = "Select a song";
  document.getElementById("lyricsContent").textContent = "Select a song to view lyrics.";
  await loadSongs();
}

/* ---------------------------
   INIT
---------------------------- */
async function loadSongs() {
  const { data, error } = await db
    .from("songs")
    .select("*")
    .order("created_at", { ascending: false });

  if(error){

    console.log(error);

    alert(error.message);

    return;
}

  songData = data || [];
  renderSongButtons(songData);
  setHomeCount("homeSongsCount", songData.length);
  if (typeof loadMusic === "function") await loadMusic();

  if (!data.length) {
    document.getElementById("songButtons").innerHTML =
      `<p class="loading-text">No songs yet. Upload your first one!</p>`;
  }
}

// Called by app.js once a signed-in member's couple space is known.
// Row-level security scopes every query below to that couple.
async function loadCoupleContent() {
  // One failing section must not stop the others from rendering.
  const results = await Promise.allSettled([
    loadSongs(),
    loadDiaryEntries(),
    loadMemories(),
    loadVideos(),
    typeof loadExercise === "function" ? loadExercise() : null,
    typeof loadPet === "function" ? loadPet() : null,
    typeof loadCalendar === "function" ? loadCalendar() : null,
    typeof loadHealth === "function" ? loadHealth() : null,
    typeof loadFitness === "function" ? loadFitness() : null
  ]);
  results
    .filter(result => result.status === "rejected")
    .forEach(result => console.error("Could not load a section:", result.reason));

  updateRoadmap();
  updateLoveCounter();
  updateMonthsary();
}

function updateMonthsary() {

  const startDate = getTogetherSince();
  const targets = [
    document.getElementById("monthsaryText"),
    document.getElementById("homeMonthsary")
  ].filter(Boolean);

  if (!startDate) {
    targets.forEach(target => {
      target.innerText = "";
    });
    return;
  }

  const today = new Date();

  let months =
    (today.getFullYear() - startDate.getFullYear()) * 12 +
    (today.getMonth() - startDate.getMonth());

  // if current date hasn't reached the 6th yet
  if (today.getDate() < startDate.getDate()) {
    months--;
  }

  // minimum 1
  if (months < 1) {
    months = 1;
  }

  let suffix = "th";

  if (months % 10 === 1 && months % 100 !== 11) {
    suffix = "st";
  } else if (months % 10 === 2 && months % 100 !== 12) {
    suffix = "nd";
  } else if (months % 10 === 3 && months % 100 !== 13) {
    suffix = "rd";
  }

  targets.forEach(target => {
    target.innerText = `This is our ${months}${suffix} month together!`;
  });
}

async function saveSong() {
  const title = document.getElementById("songTitleInput").value.trim();
  const youtubeUrl = document.getElementById("youtubeUrlInput").value.trim();
  const lyrics = document.getElementById("lyricsInput").value.trim() || null;
  const button = document.getElementById("songSaveButton");

  if (!title) {
    alert("Please give the song a title.");
    return;
  }

  const payload = { couple_id: window.baobao.coupleId, title, lyrics };
  let uploadedPath = null;

  try {
    button.disabled = true;

    if (songSource === "file") {
      if (!selectedSongFile) {
        alert("Please choose an audio file.");
        return;
      }
      const file = selectedSongFile;
      const extension = songFileExtension(file);
      // Private couple folder: only the two of you can read or change it.
      uploadedPath = `${window.baobao.coupleId}/music/${crypto.randomUUID()}.${extension}`;
      button.textContent = "Uploading…";
      const contentType = file.type || `audio/${extension === "mp3" ? "mpeg" : extension}`;
      const { error: uploadError } = await db.storage
        .from("couple-media")
        .upload(uploadedPath, file, { contentType, cacheControl: "3600", upsert: false });
      if (uploadError) throw uploadError;
      Object.assign(payload, {
        audio_path: uploadedPath,
        audio_mime: contentType,
        audio_bytes: file.size,
        duration_seconds: await audioDuration(file)
      });
    } else {
      const youtubeId = extractYouTubeId(youtubeUrl);
      if (!youtubeId) {
        alert("Please paste a YouTube link.");
        return;
      }
      Object.assign(payload, { youtube_url: youtubeUrl, youtube_id: youtubeId });
    }

    button.textContent = "Saving…";
    const { error } = await db.from("songs").insert([payload]).select();
    if (error) throw error;

    closeUploadModal();
    await loadSongs();
  } catch (error) {
    // Don't leave an orphaned file behind if the song could not be saved.
    if (uploadedPath) await db.storage.from("couple-media").remove([uploadedPath]).catch(() => {});
    alert(error.message || "Could not save the song.");
  } finally {
    button.disabled = false;
    button.textContent = "Save Song";
  }
}

function extractYouTubeId(url) {
  const regex = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([^&?/]+)/;
  const match = url.match(regex);
  return match ? match[1] : "";
}

function openDiaryModal() {

    editingDiaryId = null;

    selectedMood = "";

    document.getElementById("diaryDateInput").value = "";
    document.getElementById("diaryNoteInput").value = "";
    document.getElementById("diaryAdditionalInput").value = "";

    document.getElementById("specialDayInput").checked = false;
    document.getElementById("specialDayTypeInput").style.display = "none";
    document.getElementById("diaryShareInput").checked = false;
    document.getElementById("diaryShareInput").closest(".checkbox-row").hidden = false;

    document.querySelectorAll(".mood").forEach(m=>{
        m.classList.remove("active");
    });

    document.getElementById("diaryModal").classList.add("active");
}

function closeDiaryModal() {
  document.getElementById("diaryModal").classList.remove("active");
  resetDiaryForm();
}

function openMemoryModal() {
  resetMemoryForm();
  document.getElementById("memoryModal").classList.add("active");
}

function closeMemoryModal() {
  document.getElementById("memoryModal").classList.remove("active");
  resetMemoryForm();
}

function resetMemoryForm() {
  memoryImageSource = "file";
  selectedMemoryFile = null;
  editingMemoryId = null;

  document.getElementById("memoryModalTitle").textContent = "Add Memory";
  document.getElementById("memorySourceLabel").textContent = "Choose image source";
  document.getElementById("memorySaveButton").textContent = "Save Memory";

  document.getElementById("memoryFileInput").value = "";
  document.getElementById("memoryImageInput").value = "";
  document.getElementById("memoryCaptionInput").value = "";
  document.getElementById("memoryDateInput").value = "";
  document.getElementById("memoryLocationInput").value = "";

  document.getElementById("memoryFileName").textContent =
    "No file selected";

  document.getElementById("memoryPreviewImage").src = "";
  document.getElementById("memoryPreviewImage").style.display = "none";
  document.getElementById("memoryPreviewPlaceholder").style.display =
    "block";

  setMemoryImageSource("file");
}

function setMemoryImageSource(source) {
  memoryImageSource = source;

  const fileSection = document.getElementById("memoryFileSection");
  const urlSection = document.getElementById("memoryUrlSection");
  const fileTab = document.getElementById("memoryFileTab");
  const urlTab = document.getElementById("memoryUrlTab");

  const usingFile = source === "file";

  fileSection.style.display = usingFile ? "block" : "none";
  urlSection.style.display = usingFile ? "none" : "block";

  fileTab.classList.toggle("active", usingFile);
  urlTab.classList.toggle("active", !usingFile);

  clearMemoryPreview();

  if (usingFile) {
    document.getElementById("memoryImageInput").value = "";
  } else {
    selectedMemoryFile = null;
    document.getElementById("memoryFileInput").value = "";
    document.getElementById("memoryFileName").textContent =
      "No file selected";
  }
}

function clearMemoryPreview() {
  const previewImage = document.getElementById("memoryPreviewImage");
  const placeholder = document.getElementById(
    "memoryPreviewPlaceholder"
  );

  previewImage.src = "";
  previewImage.style.display = "none";
  placeholder.style.display = "block";
}

function showMemoryPreview(source) {
  const previewImage = document.getElementById("memoryPreviewImage");
  const placeholder = document.getElementById(
    "memoryPreviewPlaceholder"
  );

  previewImage.src = source;
  previewImage.style.display = "block";
  placeholder.style.display = "none";
}

function previewMemoryFile(event) {
  const file = event.target.files[0];

  if (!file) {
    selectedMemoryFile = null;
    document.getElementById("memoryFileName").textContent =
      "No file selected";
    clearMemoryPreview();
    return;
  }

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
  ];

  if (!allowedTypes.includes(file.type)) {
    alert("Please select a JPG, PNG, WEBP, or GIF image.");
    event.target.value = "";
    selectedMemoryFile = null;
    clearMemoryPreview();
    return;
  }

  const maximumSize = 10 * 1024 * 1024;

  if (file.size > maximumSize) {
    alert("The image must be smaller than 10 MB.");
    event.target.value = "";
    selectedMemoryFile = null;
    clearMemoryPreview();
    return;
  }

  selectedMemoryFile = file;

  document.getElementById("memoryFileName").textContent = file.name;

  const temporaryUrl = URL.createObjectURL(file);
  showMemoryPreview(temporaryUrl);
}

function previewMemoryUrl() {
  const imageUrl = document
    .getElementById("memoryImageInput")
    .value
    .trim();

  if (!imageUrl) {
    clearMemoryPreview();
    return;
  }

  showMemoryPreview(imageUrl);
}

function openVideoModal() {
  resetVideoForm();
  document.getElementById("videoModal").classList.add("active");
}

function closeVideoModal() {
  document.getElementById("videoModal").classList.remove("active");
  resetVideoForm();
}

function resetVideoForm() {
  editingVideoId = null;

  document.getElementById("videoTitleInput").value = "";
  document.getElementById("videoDescriptionInput").value = "";
  document.getElementById("videoMonthInput").value = "";
  document.getElementById("videoYearInput").value = "";
  document.getElementById("videoDriveInput").value = "";
  document.getElementById("videoThumbnailInput").value = "";

  document.getElementById("videoModalTitle").textContent =
    "Add Monthly Video";

  document.getElementById("videoSaveButton").textContent =
    "Save Video";

  clearVideoThumbnailPreview();
}

function toggleSpecialDayType() {
  const checked = document.getElementById("specialDayInput").checked;
  const typeInput = document.getElementById("specialDayTypeInput");

  typeInput.style.display = checked ? "block" : "none";

  if (!checked) {
    typeInput.value = "Monthsary";
  }
}

async function loadDiaryEntries() {
  const { data, error } = await db
    .from("diary_entries")
    .select("*")
    .order("entry_date", { ascending: true });

  if (error) {
    console.error("Load diary error:", error);
    alert(error.message);
    return;
  }

  diaryData = data || [];

  renderDiaryCalendar();
  setHomeCount("homeDiaryCount", diaryData.length);

  if (selectedDiaryDate) {
    handleCalendarDateClick(selectedDiaryDate);
  }
}

function isMyDiaryEntry(entry) {
  return entry.author_id === window.baobao?.userId;
}

// Legacy entries (written before accounts) have no author and stay editable
// by both partners. Everything else is editable only by its author.
function canEditDiaryEntry(entry) {
  return !entry.author_id || isMyDiaryEntry(entry);
}

function diaryAuthorLabel(entry) {
  if (!entry.author_id) {
    return "💜 Written together (before accounts)";
  }

  const member = (window.baobao?.members || []).find(
    item => item.user_id === entry.author_id
  );

  const name = member
    ? `${member.avatar_emoji || ""} ${member.display_name}`.trim()
    : "Former member";

  return isMyDiaryEntry(entry) ? `${name} (you)` : name;
}

function renderDiaryCalendar() {
  const calendar = document.getElementById("diaryCalendar");
  const monthTitle = document.getElementById("calendarMonthTitle");

  if (!calendar || !monthTitle) {
    return;
  }

  calendar.innerHTML = "";

  const monthName = new Date(
    diaryCalendarYear,
    diaryCalendarMonth,
    1
  ).toLocaleDateString("en-SG", {
    month: "long",
    year: "numeric"
  });

  monthTitle.textContent = monthName;

  const firstDayOfMonth = new Date(
    diaryCalendarYear,
    diaryCalendarMonth,
    1
  ).getDay();

  const daysInMonth = new Date(
    diaryCalendarYear,
    diaryCalendarMonth + 1,
    0
  ).getDate();

  const previousMonthDays = new Date(
    diaryCalendarYear,
    diaryCalendarMonth,
    0
  ).getDate();

  // Previous month's trailing days
  for (let index = firstDayOfMonth - 1; index >= 0; index--) {
    const day = previousMonthDays - index;

    const date = new Date(
      diaryCalendarYear,
      diaryCalendarMonth - 1,
      day
    );

    calendar.appendChild(
      createCalendarDay(date, true)
    );
  }

  // Current month
  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(
      diaryCalendarYear,
      diaryCalendarMonth,
      day
    );

    calendar.appendChild(
      createCalendarDay(date, false)
    );
  }

  // Next month's leading days, so grid ends at 42 cells
  const currentCellCount = calendar.children.length;
  const remainingCells = 42 - currentCellCount;

  for (let day = 1; day <= remainingCells; day++) {
    const date = new Date(
      diaryCalendarYear,
      diaryCalendarMonth + 1,
      day
    );

    calendar.appendChild(
      createCalendarDay(date, true)
    );
  }
}

function createCalendarDay(date, outsideMonth) {
  const button = document.createElement("button");

  button.type = "button";
  button.className = "calendar-day";

  if (outsideMonth) {
    button.classList.add("outside-month");
  }

  const dateKey = formatDateKey(date);

  const entriesForDate = diaryData.filter(
    entry => entry.entry_date === dateKey
  );

  const hasEntry = entriesForDate.length > 0;

  const hasSpecialEntry = entriesForDate.some(
    entry => entry.is_special_day === true
  );

  const hasPartnerEntry = entriesForDate.some(
    entry => entry.author_id && !isMyDiaryEntry(entry)
  );

  const isToday =
    dateKey === formatDateKey(new Date());

  if (hasEntry) {
    button.classList.add("has-entry");
  }

  if (hasSpecialEntry) {
    button.classList.add("has-special-entry");
  }

  if (isToday) {
    button.classList.add("today");
  }

  button.innerHTML = `
    <span class="calendar-day-number">
      ${date.getDate()}
    </span>

    ${
      hasEntry
        ? `
          <span class="calendar-day-dots">
            <i class="${
              hasSpecialEntry
                ? "calendar-entry-dot special"
                : "calendar-entry-dot"
            }"></i>
            ${hasPartnerEntry ? `<i class="calendar-entry-dot partner"></i>` : ""}
          </span>
        `
        : ""
    }
  `;

  button.onclick = () => {
    if (outsideMonth) {
      diaryCalendarYear = date.getFullYear();
      diaryCalendarMonth = date.getMonth();
      renderDiaryCalendar();
    }

    handleCalendarDateClick(dateKey);
  };

  return button;
}

function formatDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function changeCalendarMonth(direction) {
  diaryCalendarMonth += direction;

  if (diaryCalendarMonth < 0) {
    diaryCalendarMonth = 11;
    diaryCalendarYear--;
  }

  if (diaryCalendarMonth > 11) {
    diaryCalendarMonth = 0;
    diaryCalendarYear++;
  }

  selectedDiaryId = null;
  clearDiaryPreview();
  renderDiaryCalendar();
}

function handleCalendarDateClick(dateKey) {
  const matchingEntries = diaryData.filter(
    entry => entry.entry_date === dateKey
  );

  document
    .querySelectorAll(".calendar-day")
    .forEach(day => {
      day.classList.remove("selected");
    });

  const clickedButton = Array.from(
    document.querySelectorAll(".calendar-day")
  ).find(button => {
    const dayNumber = button.querySelector(
      ".calendar-day-number"
    )?.textContent;

    if (!dayNumber) {
      return false;
    }

    const visibleDate = new Date(
      diaryCalendarYear,
      diaryCalendarMonth,
      Number(dayNumber)
    );

    return formatDateKey(visibleDate) === dateKey;
  });

  if (clickedButton) {
    clickedButton.classList.add("selected");
  }

  if (matchingEntries.length === 0) {
    clearDiaryPreview(dateKey);
    selectedDiaryDate = dateKey;
    return;
  }

  selectedDiaryDate = dateKey;

  // Show every visible entry for the day: mine first, then my partner's.
  const entries = matchingEntries
    .slice()
    .sort((a, b) => {
      const mineFirst = Number(isMyDiaryEntry(b)) - Number(isMyDiaryEntry(a));
      return mineFirst || new Date(a.created_at) - new Date(b.created_at);
    });

  showDiaryDate(dateKey, entries);
}

function showDiaryDate(dateKey, entries) {
  document.getElementById("diaryPreviewEmpty").style.display = "none";
  document.getElementById("diaryPreviewContent").style.display = "block";

  document.getElementById("previewDiaryDate").textContent =
    formatDate(dateKey);

  const list = document.getElementById("diaryPreviewList");
  list.innerHTML = "";

  entries.forEach(entry => {
    const card = document.createElement("article");
    card.className = "diary-entry-card";

    if (!isMyDiaryEntry(entry) && entry.author_id) {
      card.classList.add("partner-entry");
    }

    const visibility = !entry.author_id
      ? ""
      : entry.is_shared
        ? `<span class="visibility-badge shared">Shared</span>`
        : `<span class="visibility-badge">🔒 Private</span>`;

    card.innerHTML = `
      <div class="diary-preview-heading">
        <div>
          <p class="diary-author">${escapeHtml(diaryAuthorLabel(entry))}</p>
          <h2>${escapeHtml(entry.feeling || "No mood selected")}</h2>
        </div>
        <div class="diary-badges">
          ${visibility}
          ${entry.is_special_day
            ? `<span class="special-badge">${escapeHtml(entry.special_day_type || "Special Day")}</span>`
            : ""}
        </div>
      </div>

      <div class="diary-preview-section">
        <h3>Small Note</h3>
        <p>${escapeHtml(entry.note || "No note was written for this day.")}</p>
      </div>

      ${entry.additional_information
        ? `<div class="diary-preview-section">
             <h3>Additional Information</h3>
             <p>${escapeHtml(entry.additional_information)}</p>
           </div>`
        : ""}
    `;

    if (canEditDiaryEntry(entry)) {
      const actions = document.createElement("div");
      actions.className = "entry-actions";

      const editButton = document.createElement("button");
      editButton.type = "button";
      editButton.textContent = "✏ Edit";
      editButton.onclick = () => editDiary(entry.id);

      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "danger";
      deleteButton.textContent = "🗑 Delete";
      deleteButton.onclick = () => deleteDiary(entry.id);

      actions.append(editButton);

      // Only the author decides who can see their entry.
      if (isMyDiaryEntry(entry)) {
        const shareButton = document.createElement("button");
        shareButton.type = "button";
        shareButton.textContent = entry.is_shared ? "🔒 Make private" : "💞 Share with partner";
        shareButton.setAttribute("aria-pressed", String(entry.is_shared === true));
        shareButton.onclick = () => toggleDiarySharing(entry);
        actions.appendChild(shareButton);
      }

      actions.appendChild(deleteButton);
      card.appendChild(actions);
    }

    list.appendChild(card);
  });
}

function clearDiaryPreview(dateKey = "") {
  selectedDiaryId = null;
  selectedDiaryDate = null;

  const emptyState =
    document.getElementById("diaryPreviewEmpty");

  const content =
    document.getElementById("diaryPreviewContent");

  content.style.display = "none";
  emptyState.style.display = "grid";

  const heading = emptyState.querySelector("h2");
  const paragraph = emptyState.querySelector("p");

  if (dateKey) {
    heading.textContent = formatDate(dateKey);
    paragraph.textContent =
      "No diary entry was recorded on this date.";
  } else {
    heading.textContent = "Select a date";
    paragraph.textContent =
      "Dates containing diary entries are highlighted.";
  }
}

async function saveDiaryEntry() {

    const entryDate = document.getElementById("diaryDateInput").value;
    const note = document.getElementById("diaryNoteInput").value.trim();
    const additional = document.getElementById("diaryAdditionalInput").value.trim();

    const specialCheckbox = document.getElementById("specialDayInput");
    const specialTypeInput = document.getElementById("specialDayTypeInput");

    if (!entryDate) {
        alert("Please choose a date.");
        return;
    }

    const editingEntry = editingDiaryId
        ? diaryData.find(entry => entry.id === editingDiaryId)
        : null;
    const editingLegacy = Boolean(editingEntry && !editingEntry.author_id);

    if (!selectedMood && !editingLegacy) {
        alert("Please choose how you feel today.");
        return;
    }

    // One entry per person per day: picking a day you already wrote for
    // offers to update that entry instead.
    const myEntryThatDay = diaryData.find(entry =>
        isMyDiaryEntry(entry) && entry.entry_date === entryDate && entry.id !== editingDiaryId);
    if (myEntryThatDay) {
        if (editingDiaryId) {
            alert("You already have an entry on that day. Edit that one instead.");
            return;
        }
        if (!confirm("You already wrote for this day. Update that entry with this one?")) {
            return;
        }
        editingDiaryId = myEntryThatDay.id;
    }

    const payload = {
        couple_id: window.baobao.coupleId,
        is_shared: document.getElementById("diaryShareInput").checked,
        entry_date: entryDate,
        feeling: selectedMood,
        note,
        additional_information: additional,
        is_special_day: specialCheckbox.checked,
        special_day_type: specialCheckbox.checked
            ? specialTypeInput.value
            : null
    };

    // Legacy entries (author unknown) keep their existing sharing.
    if (editingLegacy) {
        delete payload.is_shared;
    }

    let result;

    if (editingDiaryId) {

        // UPDATE EXISTING ENTRY
        result = await db
            .from("diary_entries")
            .update(payload)
            .eq("id", editingDiaryId)
            .select();

    } else {

        // CREATE NEW ENTRY
        result = await db
            .from("diary_entries")
            .insert([payload])
            .select();

    }

    if (result.error) {
        alert(/diary_one_entry_per_author_day/.test(result.error.message)
            ? "You already have an entry on that day."
            : /diary_authored_needs_emotion/.test(result.error.message)
                ? "Please choose how you feel today."
                : result.error.message);
        return;
    }

    const savedEntry = result.data?.[0];

    if (editingDiaryId && !savedEntry) {
        alert("Nothing was saved. You can only edit your own diary entries.");
        return;
    }

    if (savedEntry) {
      selectedDiaryId = savedEntry.id;
      selectedDiaryDate = savedEntry.entry_date;

      const savedDate = new Date(
        `${savedEntry.entry_date}T00:00:00`
      );

      diaryCalendarYear = savedDate.getFullYear();
      diaryCalendarMonth = savedDate.getMonth();
    }

    editingDiaryId = null;
    closeDiaryModal();

    await loadDiaryEntries();

}

function resetDiaryForm() {
  editingDiaryId = null;
  selectedMood = "";

  document.getElementById("diaryDateInput").value = "";
  document.getElementById("diaryNoteInput").value = "";
  document.getElementById("diaryAdditionalInput").value = "";

  const specialCheckbox = document.getElementById("specialDayInput");
  const specialTypeInput = document.getElementById("specialDayTypeInput");

  specialCheckbox.checked = false;
  specialTypeInput.value = "Monthsary";
  specialTypeInput.style.display = "none";

  document.getElementById("diaryShareInput").checked = false;

  document.querySelectorAll(".mood").forEach(mood => {
    mood.classList.remove("active");
  });

  const modalTitle = document.getElementById("diaryModalTitle");
  const saveButton = document.getElementById("diarySaveButton");

  if (modalTitle) {
    modalTitle.textContent = "Add Diary Entry";
  }

  if (saveButton) {
    saveButton.textContent = "Save Entry";
  }
}

function selectMood(mood, element){

    selectedMood = mood;

    document.querySelectorAll(".mood").forEach(m=>{

        m.classList.remove("active");

    });

    if(element){

        element.classList.add("active");

    }

}

function editDiary(id) {
  const entry = diaryData.find(item => item.id === id);

  if (!entry) {
    alert("Diary entry not found.");
    return;
  }

  if (!canEditDiaryEntry(entry)) {
    alert("Only the person who wrote this entry can edit it.");
    return;
  }

  editingDiaryId = entry.id;
  document.getElementById("diaryShareInput").checked = entry.is_shared === true;
  // Legacy entries stay shared under the original rules; no toggle for them.
  document.getElementById("diaryShareInput").closest(".checkbox-row").hidden = !entry.author_id;
  selectedMood = entry.feeling || "";

  document.getElementById("diaryDateInput").value = entry.entry_date;
  document.getElementById("diaryNoteInput").value = entry.note || "";
  document.getElementById("diaryAdditionalInput").value =
    entry.additional_information || "";

  const specialCheckbox = document.getElementById("specialDayInput");
  const specialTypeInput = document.getElementById("specialDayTypeInput");

  specialCheckbox.checked = entry.is_special_day === true;
  specialTypeInput.value = entry.special_day_type || "Monthsary";
  specialTypeInput.style.display = specialCheckbox.checked
    ? "block"
    : "none";

  document.querySelectorAll(".mood").forEach(mood => {
    mood.classList.toggle(
      "active",
      mood.dataset.mood === selectedMood
    );
  });

  const modalTitle = document.getElementById("diaryModalTitle");
  const saveButton = document.getElementById("diarySaveButton");

  if (modalTitle) {
    modalTitle.textContent = "Edit Diary Entry";
  }

  if (saveButton) {
    saveButton.textContent = "Save Changes";
  }

  document.getElementById("diaryModal").classList.add("active");
}

async function toggleDiarySharing(entry) {
  const { data, error } = await db
    .from("diary_entries")
    .update({ is_shared: !entry.is_shared })
    .eq("id", entry.id)
    .select();

  if (error || !data?.length) {
    alert(error?.message || "Only the author can change who sees an entry.");
    return;
  }

  await loadDiaryEntries();
}

async function deleteDiary(id) {
  const confirmed = confirm("Delete this diary entry permanently?");

  if (!confirmed) {
    return;
  }

  const { data, error } = await db
    .from("diary_entries")
    .delete()
    .eq("id", id)
    .select();

  if (error) {
    console.error("Delete diary error:", error);
    alert(error.message);
    return;
  }

  if (!data || data.length === 0) {
    alert("Nothing was deleted. You can only delete your own diary entries.");
    return;
  }

  if (selectedDiaryId === id) {
  selectedDiaryId = null;
  clearDiaryPreview();
}

  await loadDiaryEntries();
}

async function uploadMemoryImage(file) {
  const extension =
    file.name.split(".").pop()?.toLowerCase() || "jpg";

  const uniqueFileName =
    `${Date.now()}-${crypto.randomUUID()}.${extension}`;

  // Folder = couple id: storage policies only let members of this couple
  // read or write here.
  const filePath = `${window.baobao.coupleId}/memories/${uniqueFileName}`;

  const { error: uploadError } = await db.storage
    .from("couple-media")
    .upload(filePath, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false
    });

  if (uploadError) {
    throw uploadError;
  }

  return filePath;
}

async function saveMemory() {
  const caption = document
    .getElementById("memoryCaptionInput")
    .value
    .trim();

  const memoryDate =
    document.getElementById("memoryDateInput").value;

  const location = document
    .getElementById("memoryLocationInput")
    .value
    .trim();

  const saveButton =
    document.getElementById("memorySaveButton");

  let imageUrl = "";
  let storagePath = null;
  const editing = memoryData.find(item => item.id === editingMemoryId) || null;
  const newUrl = document.getElementById("memoryImageInput").value.trim();
  // When editing, the photo only changes if a new file or link was given.
  const replacingImage = !editing || (memoryImageSource === "file" ? Boolean(selectedMemoryFile) : Boolean(newUrl));

  try {
    saveButton.disabled = true;
    saveButton.textContent = "Saving...";

    if (!replacingImage) {
      // keep the current photo
    } else if (memoryImageSource === "file") {
      if (!selectedMemoryFile) {
        alert("Please select an image from your computer.");
        return;
      }

      saveButton.textContent = "Uploading image...";

      storagePath = await uploadMemoryImage(selectedMemoryFile);
      // image_url keeps a non-empty value for older clients; the private
      // file is always opened through storage_path + a signed URL.
      imageUrl = `couple-media/${storagePath}`;
    } else {
      imageUrl = document
        .getElementById("memoryImageInput")
        .value
        .trim();

      if (!imageUrl) {
        alert("Please enter an image URL.");
        return;
      }

      try {
        new URL(imageUrl);
      } catch {
        alert("Please enter a valid image URL.");
        return;
      }
    }

    saveButton.textContent = "Saving memory...";

    const fields = { caption, memory_date: memoryDate || null, location };
    if (replacingImage) {
      fields.image_url = imageUrl;
      fields.storage_path = storagePath;
    }

    if (editing) {
      const { data, error } = await db.from("memories").update(fields).eq("id", editing.id).select();
      if (error) {
        throw error;
      }
      if (!data || data.length === 0) {
        throw new Error("Nothing was updated.");
      }
      // The old uploaded file is no longer used once the photo is replaced.
      if (replacingImage && editing.storage_path && editing.storage_path !== storagePath) {
        const { error: removeError } = await db.storage.from("couple-media").remove([editing.storage_path]);
        if (removeError) console.error("Remove old memory file error:", removeError);
      }
    } else {
      const { error } = await db
        .from("memories")
        .insert([{ couple_id: window.baobao.coupleId, ...fields }]);

      if (error) {
        throw error;
      }
    }

    closeMemoryModal();
    await loadMemories();
  } catch (error) {
    console.error("Save memory error:", error);
    alert(error.message || "Unable to save the memory.");
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = editingMemoryId ? "Save Changes" : "Save Memory";
  }
}

function getGoogleDriveFileId(url) {
  if (!url) {
    return "";
  }

  const patterns = [
    /\/file\/d\/([^/]+)/,
    /\/d\/([^/]+)/,
    /[?&]id=([^&]+)/,
    /\/uc\?.*id=([^&]+)/
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);

    if (match?.[1]) {
      return match[1];
    }
  }

  return "";
}

function getGoogleDriveThumbnailUrl(driveUrl) {
  const fileId = getGoogleDriveFileId(driveUrl);

  if (!fileId) {
    return "";
  }

  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`;
}

function getVideoThumbnail(video) {
  if (video.thumbnail_url?.trim()) {
    return video.thumbnail_url.trim();
  }

  return getGoogleDriveThumbnailUrl(video.drive_url);
}

function clearVideoThumbnailPreview() {
  const preview = document.getElementById("videoThumbnailPreview");
  const placeholder = document.getElementById(
    "videoThumbnailPlaceholder"
  );

  if (!preview || !placeholder) {
    return;
  }

  preview.src = "";
  preview.style.display = "none";
  placeholder.style.display = "block";
}

function previewVideoThumbnail() {
  const driveUrl = document
    .getElementById("videoDriveInput")
    .value
    .trim();

  const customThumbnail = document
    .getElementById("videoThumbnailInput")
    .value
    .trim();

  const thumbnailUrl =
    customThumbnail || getGoogleDriveThumbnailUrl(driveUrl);

  const preview = document.getElementById("videoThumbnailPreview");
  const placeholder = document.getElementById(
    "videoThumbnailPlaceholder"
  );

  if (!thumbnailUrl) {
    clearVideoThumbnailPreview();
    return;
  }

  preview.onload = () => {
    preview.style.display = "block";
    placeholder.style.display = "none";
  };

  preview.onerror = () => {
    preview.style.display = "none";
    placeholder.style.display = "block";
    placeholder.textContent =
      "Thumbnail unavailable. Check Google Drive sharing permissions.";
  };

  preview.src = thumbnailUrl;
}

async function loadVideos() {
  const container = document.getElementById("videoGrid");

  container.innerHTML =
    `<p class="loading-text">Loading videos...</p>`;

  const { data, error } = await db
    .from("monthly_videos")
    .select("*")
    .order("year", { ascending: false })
    .order("month", { ascending: false });

  if (error) {
    console.error("Load videos error:", error);

    container.innerHTML = `
      <p class="loading-text">
        ${error.message}
      </p>
    `;

    return;
  }

  videoData = data || [];
  container.innerHTML = "";
  setHomeCount("homeVideosCount", videoData.length);

  if (videoData.length === 0) {
    container.innerHTML = `
      <p class="loading-text">
        No videos uploaded yet.
      </p>
    `;

    return;
  }

  videoData.forEach(video => {
    const card = document.createElement("div");
    card.className = "video-card";

    const thumbnailUrl = getVideoThumbnail(video);

    card.innerHTML = `
      <div
        class="video-thumb"
        onclick="openVideoPreviewById('${video.id}')"
      >
        ${
          thumbnailUrl
            ? `
              <img
                src="${escapeHtmlAttribute(thumbnailUrl)}"
                alt="${escapeHtmlAttribute(video.title)}"
                onerror="showVideoPlaceholder(this)"
              >
              <div class="video-play-overlay">▶</div>
            `
            : `
              <div class="video-placeholder">🎥</div>
            `
        }
      </div>

      <h3>${escapeHtml(video.title)}</h3>

      <p>
        ${escapeHtml(getMonthName(video.month))}
        ${video.year || ""}
      </p>

      ${
        video.description
          ? `<p class="video-description">${escapeHtml(video.description)}</p>`
          : ""
      }

      <div class="video-actions">
        <button
          class="upload-btn"
          onclick="openVideoPreviewById('${video.id}')"
        >
          ▶ Watch
        </button>

        <button
          class="video-edit-btn"
          onclick="editVideo('${video.id}')"
        >
          ✏ Edit
        </button>

        <button
          type="button"
          class="danger video-delete-btn"
          onclick="deleteVideo('${video.id}')"
          aria-label="Delete video: ${escapeHtmlAttribute(video.title)}"
        >
          🗑 Delete
        </button>
      </div>
    `;

    container.appendChild(card);
  });
}

function editVideo(id) {
  const video = videoData.find(item => item.id === id);

  if (!video) {
    alert("Video could not be found.");
    return;
  }

  editingVideoId = video.id;

  document.getElementById("videoTitleInput").value =
    video.title || "";

  document.getElementById("videoDescriptionInput").value =
    video.description || "";

  document.getElementById("videoMonthInput").value =
    video.month || "";

  document.getElementById("videoYearInput").value =
    video.year || "";

  document.getElementById("videoDriveInput").value =
    video.drive_url || "";

  document.getElementById("videoThumbnailInput").value =
    video.thumbnail_url || "";

  document.getElementById("videoModalTitle").textContent =
    "Edit Monthly Video";

  document.getElementById("videoSaveButton").textContent =
    "Save Changes";

  previewVideoThumbnail();

  document.getElementById("videoModal").classList.add("active");
}

async function deleteVideo(id) {
  const video = videoData.find(item => item.id === id);

  if (!video) {
    alert("Video could not be found.");
    return;
  }

  if (!confirm(`Delete "${video.title}" from Videos for both of you? The file itself stays in Google Drive.`)) {
    return;
  }

  const { data, error } = await db
    .from("monthly_videos")
    .delete()
    .eq("id", id)
    .select();

  if (error) {
    alert(error.message);
    return;
  }

  if (!data || data.length === 0) {
    alert("Nothing was deleted.");
    return;
  }

  await loadVideos();
}

function showVideoPlaceholder(image) {
  const container = image.parentElement;

  container.innerHTML = `
    <div class="video-placeholder">🎥</div>
  `;
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeHtmlAttribute(value = "") {
  return escapeHtml(value);
}


async function saveVideo() {
  const title = document
    .getElementById("videoTitleInput")
    .value
    .trim();

  const description = document
    .getElementById("videoDescriptionInput")
    .value
    .trim();

  const month = Number(
    document.getElementById("videoMonthInput").value
  );

  const year = Number(
    document.getElementById("videoYearInput").value
  );

  const driveUrl = document
    .getElementById("videoDriveInput")
    .value
    .trim();

  const customThumbnail = document
    .getElementById("videoThumbnailInput")
    .value
    .trim();

  const saveButton =
    document.getElementById("videoSaveButton");

  if (!title) {
    alert("Please enter a video title.");
    return;
  }

  if (!driveUrl) {
    alert("Please enter a Google Drive video link.");
    return;
  }

  if (!getGoogleDriveFileId(driveUrl)) {
    alert(
      "This does not appear to be a valid Google Drive file link."
    );
    return;
  }

  if (!month || month < 1 || month > 12) {
    alert("Please enter a month from 1 to 12.");
    return;
  }

  if (!year || year < 2000) {
    alert("Please enter a valid year.");
    return;
  }

  const payload = {
    couple_id: window.baobao.coupleId,
    title,
    description,
    month,
    year,
    drive_url: driveUrl,

    // Store the automatic Drive thumbnail when no custom one is given.
    thumbnail_url:
      customThumbnail ||
      getGoogleDriveThumbnailUrl(driveUrl)
  };

  try {
    saveButton.disabled = true;
    saveButton.textContent = editingVideoId
      ? "Updating..."
      : "Saving...";

    let result;

    if (editingVideoId) {
      result = await db
        .from("monthly_videos")
        .update(payload)
        .eq("id", editingVideoId)
        .select();
    } else {
      result = await db
        .from("monthly_videos")
        .insert([payload])
        .select();
    }

    if (result.error) {
      throw result.error;
    }

    if (!result.data || result.data.length === 0) {
      throw new Error(
        editingVideoId
          ? "Nothing was updated. Check your Supabase UPDATE policy."
          : "The video was not saved."
      );
    }

    closeVideoModal();
    await loadVideos();
  } catch (error) {
    console.error("Save video error:", error);
    alert(error.message || "Unable to save the video.");
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = editingVideoId
      ? "Save Changes"
      : "Save Video";
  }
}

function openVideoPreviewById(id) {
  const video = videoData.find(item => item.id === id);

  if (!video) {
    alert("Video could not be found.");
    return;
  }

  openVideoPreview(video);
}

function openVideoPreview(video) {
  document.getElementById("previewVideoTitle").textContent = video.title;
  document.getElementById("previewVideoDescription").textContent = video.description || "";
  document.getElementById("previewVideoFrame").src = getGoogleDrivePreviewUrl(video.drive_url);
  document.getElementById("videoPreviewModal").classList.add("active");
}

function closeVideoPreview() {
  document.getElementById("previewVideoFrame").src = "";
  document.getElementById("videoPreviewModal").classList.remove("active");
}

function getGoogleDrivePreviewUrl(url) {
  const match = url.match(/\/d\/([^/]+)/) || url.match(/id=([^&]+)/);
  const fileId = match ? match[1] : "";
  return fileId ? `https://drive.google.com/file/d/${fileId}/preview` : url;
}

function formatDate(dateString) {
  // "YYYY-MM-DD" is parsed as UTC by Date(); parse it as a local date so the
  // label never shifts by a day.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateString)
    ? new Date(`${dateString}T00:00:00`)
    : new Date(dateString);

  return date.toLocaleDateString("en-SG", {
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

function getMonthName(monthNumber) {
  if (!monthNumber) return "";
  return new Date(2026, monthNumber - 1).toLocaleString("en-SG", {
    month: "long"
  });
}

function toggleMobileSidebar() {
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("mobileSidebarBackdrop");

  const isOpen = sidebar.classList.toggle("mobile-open");
  backdrop.classList.toggle("active", isOpen);
}

function closeMobileSidebar() {
  document.getElementById("sidebar").classList.remove("mobile-open");
  document
    .getElementById("mobileSidebarBackdrop")
    .classList
    .remove("active");
}



