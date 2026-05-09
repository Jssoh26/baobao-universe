/* ---------------------------
   STATE
---------------------------- */
let currentPage = 1;
const totalPages = 4;

let playMode = "once";
let currentIndex = -1;
let currentLyrics = "";

/* ---------------------------
   PAGE NAVIGATION
---------------------------- */

function showPage(page) {

  // remove active from all
  document.querySelectorAll(".section").forEach(sec => {

    sec.classList.remove("active");

    // fully disable hidden pages
    sec.setAttribute("aria-hidden", "true");

    if ("inert" in sec) {
      sec.inert = true;
    }

  });

  // activate target page
  const activePage = document.getElementById("page" + page);

  activePage.classList.add("active");

  activePage.removeAttribute("aria-hidden");

  if ("inert" in activePage) {
    activePage.inert = false;
  }

  // reset scroll INSIDE page
  activePage.scrollTop = 0;

  currentPage = page;

  updateRoadmap();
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

function goTo(page) {
  showPage(page);
}

/* ---------------------------
   ROADMAP
---------------------------- */

function updateRoadmap() {
  document.querySelectorAll(".road-item").forEach((item, index) => {
    item.classList.remove("active");
    if (index + 1 === currentPage) {
      item.classList.add("active");
    }
  });
}

/* ---------------------------
   SONG LIST
---------------------------- */

const songList = [
  {file: "songs/Oh Sabrina.mp3", title: "Oh Sabrina"},
  {file: "songs/Baobao's Universe (Sabrina).mp3", title: "Baobao Universe (Sabrina)"},
  {file: "songs/Baobao's Universe.mp3", title: "Baobao Universe"},
  {file: "songs/Baobao's Universe Extended.mp3", title: "Baobao's Universe Extended"},
  {file: "songs/Era of the baobaos.mp3", title: "Era of the baobaos"},
  {file: "songs/University of Baobao.mp3", title: "University of Baobao"},
  {file: "songs/Cosmic Baobao.mp3", title: "Cosmic Baobao"},
  {file: "songs/Roxbrina (rap).mp3", title: "Roxbrina"},
  {file: "songs/Sabrina's World.mp3", title: "Sabrina World"},
  {file: "songs/Bobular Baobao.mp3", title: "Bobular Baobao"},
  {file: "songs/Vibing in Baobao World.mp3", title: "Vibing in Baobao World"},
  {file: "songs/Whoops I dropped it - Baobao Galaxy.mp3", title: "Whoops I dropped it - Baobao Galaxy"},
  {file: "songs/Lazy Baobao.mp3", title: "Lazy Baobao"},
  {file: "songs/Luckin to Lockin.mp3", title: "Luckin to Lockin"}
];

/* ---------------------------
   PLAY MODE
---------------------------- */

function setMode(mode) {
  playMode = mode;
}

/* ---------------------------
   PLAY SONG
---------------------------- */

function playSong(file, title, btn) {
  const player = document.getElementById("player");
  const lyricsBox = document.getElementById("lyrics");
  const wasVisible = lyricsBox.style.display === "block";

  document.querySelectorAll(".song-buttons button").forEach(button => {
    button.classList.remove("active-song");
  });

  const matchingButton = [...document.querySelectorAll(".song-buttons button")]
    .find(button => button.dataset.file === file);

  if (matchingButton) {
    matchingButton.classList.add("active-song");
  }

  player.src = file;

  document.getElementById("nowPlaying").innerText =
    "Now playing: " + title;

  player.play();


  const titleEl = document.getElementById("songTitle");
    if (titleEl) {
  titleEl.innerText = title;
}

  currentLyrics = (typeof lyricsData !== "undefined" && lyricsData[file]) 
    ? lyricsData[file] 
    : "No lyrics found";

  if (!lyricsData[file]) {
    console.warn("Missing lyrics for:", file);
  }

  

  lyricsBox.style.display = "none";
  lyricsBox.style.opacity = 0;

  if (wasVisible) {
    toggleLyrics();
  }

  currentIndex = songList.findIndex(song => song.file === file);
}

/* ---------------------------
   LYRICS
---------------------------- */

function toggleLyrics() {
  const box = document.getElementById("lyrics");

  if (box.style.display === "block") {
    box.style.opacity = 0;

    setTimeout(() => {
      box.style.display = "none";
    }, 400);

  } else {
    // box.innerText = currentLyrics || "Please choose a song first 💕";
    const currentSong =
    document.getElementById("songTitle").innerText;

  box.innerHTML = `
  <div class="lyrics-song-title">${currentSong}</div>
  <div class="lyrics-content">${
    (currentLyrics || "Please choose a song first 💕")
      .replace(/\n/g, "<br>")
  }</div>
  `;
    box.scrollTop = 0;
    box.style.opacity = 0;
    box.style.display = "block";
    box.style.opacity =1;

    setTimeout(() => {
      box.style.opacity = 1;
    }, 50);

    
  }
}

/* ---------------------------
   SCRAPBOOK DATA
---------------------------- */

const images = [
  {file: "images/baobao kiss baobao sleep.jpg", caption: "Baobao kissing sleepy Baobao"},
  {file: "images/buy baby cactus.jpg", caption: "Buying a baby cactus together"},
  {file: "images/baobao tie ribbon.jpg", caption: "Baobao tying a ribbon"},
  {file: "images/first meeting after CNY.jpg", caption: "First meeting after CNY"},
  {file: "images/hall_huggies.jpg", caption: "Hugging in the hall"},
  {file: "images/helpful baobao.jpg", caption: "Helpful Baobao"},
  {file: "images/hold hand first date.jpg", caption: "Holding hands on our first date"},
  {file: "images/hug dog dog.jpg", caption: "Hugging dog dog"},
  {file: "images/tian deng.jpg", caption: "Tian Deng moment"},
  {file: "images/a kiss b4 better lunch.jpg", caption: "A kiss before a better lunch"},
  {file: "images/ai shen helmet.jpg", caption: "Ai Shen helmet"},
  {file: "images/bakwa.jpg", caption: "First time “bakwa bao”"},
  {file: "images/baobao dabao nasilemak.jpg", caption: "Dabao nasi lemak"},
  {file: "images/baobao fav place in ntu.jpg", caption: "Favourite place in NTU"},
  {file: "images/baobao sp jacket.jpg", caption: "SP jacket moment"},
  {file: "images/baobao universe spaceship.jpg", caption: "Baobao Universe spaceship"},
  {file: "images/bbt while waiting for pasta express.jpg", caption: "BBT waiting for pasta express"},
  {file: "images/better lunch with ginger tea.jpg", caption: "Better lunch with ginger tea"},
  {file: "images/dinner at tama.jpg", caption: "Dinner at Tama"},
  {file: "images/dry hair shocked.jpg", caption: "Dry hair shocked"},
  {file: "images/first date scenary.jpg", caption: "First date scenery"},
  {file: "images/first day motor and condo.jpg", caption: "First day motor & condo"},
  {file: "images/first firework.jpg", caption: "First firework"},
  {file: "images/going to asrjc for lit night.jpg", caption: "ASRJC lit night"},
  {file: "images/hall 16 dinner.jpg", caption: "Hall 16 dinner"},
  {file: "images/hall16 better lunch.jpg", caption: "Hall 16 lunch"},
  {file: "images/heartshape cheek.jpg", caption: "Heart-shaped cheek"},
  {file: "images/heartshape cheeks.jpg", caption: "Heart-shaped cheeks"},
  {file: "images/ice kacang and wanton mee.jpg", caption: "Ice kacang & wanton mee"},
  {file: "images/kiss kiss in hall.jpg", caption: "Kiss in hall"},
  {file: "images/LinkedIn.jpg", caption: "LinkedIn moment"},
  {file: "images/nice weather in ns.jpg", caption: "Nice weather in NS"},
  {file: "images/nie breakfast.jpg", caption: "NIE breakfast"},
  {file: "images/pasta express day.jpg", caption: "Pasta express day"},
  {file: "images/valentines.jpg", caption: "Valentine’s Day"},
  {file: "images/ya fan.jpg", caption: "Ya fan moment"}
];

/* ---------------------------
   LOAD SCRAPBOOK
---------------------------- */

function loadScrapbook() {
  const container = document.getElementById("scrapbook");
  container.innerHTML = ""; // clear first

  images.forEach(img => {
    const div = document.createElement("div");
    div.className = "note";

    div.innerHTML = `
  <img src="${img.file}" onclick="openImg(this)">
  <div class="caption">${img.caption}</div>
`;

    container.appendChild(div);
  });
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
function updateLoveCounter() {

  const startDate = new Date("2026-02-06T00:00:00");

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
        <div>${days} days</div>
        <div style="font-size:20px; margin-top:8px;">
          ${hours}h ${minutes}m ${seconds}s
        </div>
      `;
    }

  }

  refreshCounter();

  setInterval(refreshCounter, 1000);
}


/* ---------------------------
   INIT
---------------------------- */

window.onload = () => {

  loadScrapbook();

  updateRoadmap();

  updateLoveCounter();

  updateMonthsary();

  showPage(1);

  const player = document.getElementById("player");

  player.addEventListener("ended", () => {

    if (playMode === "once") return;

    let nextIndex;

    if (playMode === "shuffle") {

      nextIndex =
        Math.floor(Math.random() * songList.length);

    } else {

      nextIndex = currentIndex + 1;

      if (nextIndex >= songList.length) return;

    }

    playSong(
      songList[nextIndex].file,
      songList[nextIndex].title
    );

  });

};

function togglePlayPause() {
  const player = document.getElementById("player");

  if (!player.src) return;

  if (player.paused) {
    player.play();
  } else {
    player.pause();
  }
}

function previousSong() {

  if (songList.length === 0) return;

  currentIndex--;

  if (currentIndex < 0) {
    currentIndex = songList.length - 1;
  }

  const song = songList[currentIndex];

  playSong(song.file, song.title, null);
}

function nextSongManual() {

  if (songList.length === 0) return;

  currentIndex++;

  if (currentIndex >= songList.length) {
    currentIndex = 0;
  }

  const song = songList[currentIndex];

  playSong(song.file, song.title, null);
}

function updateMonthsary() {

  const startDate = new Date("2026-02-06");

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

  document.getElementById("monthsaryText").innerText =
    `This is our ${months}${suffix} month together!`;
}