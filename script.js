/* ---------------------------
   STATE
---------------------------- */
let currentPage = 1;
const totalPages = 6;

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
   PLAY MODE
---------------------------- */

function setMode(mode) {
  playMode = mode;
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
  Song Buttons
---------------------------- */

function renderSongButtons(songs) {
  const container = document.getElementById("songButtons");
  container.innerHTML = "";

  songs.forEach(song => {
    const button = document.createElement("button");
    button.textContent = song.title;

    button.onclick = () => playYouTubeSong(song);

    container.appendChild(button);
  });
}

function playYouTubeSong(song) {
  document.getElementById("youtubePlayer").src =
    `https://www.youtube.com/embed/${song.youtube_id}?autoplay=1`;

  document.getElementById("nowPlaying").textContent =
    "Now playing: " + song.title;

  document.getElementById("lyricsTitle").textContent = song.title;

  document.getElementById("lyricsContent").innerHTML =
    song.lyrics.replace(/\n/g, "<br>");
}

function openUploadModal() {
  document.getElementById("uploadModal").classList.add("active");
}

function closeUploadModal() {
  document.getElementById("uploadModal").classList.remove("active");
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

  renderSongButtons(data);
}

window.onload = async () => {
  await loadSongs();

  loadScrapbook();
  updateRoadmap();
  updateLoveCounter();
  updateMonthsary();

  showPage(1);
};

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

async function saveSong() {
  const title = document.getElementById("songTitleInput").value.trim();
  const youtubeUrl = document.getElementById("youtubeUrlInput").value.trim();
  const lyrics = document.getElementById("lyricsInput").value.trim();

  if (!title || !youtubeUrl || !lyrics) {
    alert("Please fill in all fields.");
    return;
  }

  const youtubeId = extractYouTubeId(youtubeUrl);

  const { data, error } = await db
    .from("songs")
    .insert([
        {
            title,
            youtube_url: youtubeUrl,
            youtube_id: youtubeId,
            lyrics
        }
    ])
    .select();

console.log(data);
console.log(error);

if(error){

    alert(error.message);

    return;
}

alert("Song saved successfully!");

document.getElementById("songTitleInput").value = "";
document.getElementById("youtubeUrlInput").value = "";
document.getElementById("lyricsInput").value = "";

closeUploadModal();
loadSongs();}

function extractYouTubeId(url) {
  const regex = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([^&?/]+)/;
  const match = url.match(regex);
  return match ? match[1] : "";
}