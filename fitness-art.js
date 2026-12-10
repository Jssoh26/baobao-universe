/* ---------------------------------------------------------------------------
   Baobao Fit art: Xiaobaobao from the original sprite sheet, dressed with
   pixel overlays. Nothing here redraws the bear, his face or his mouth
   (see extension/STYLE-GUIDE.md):

   * backgrounds, auras and accessories are separate pixel SVG layers in
     front of or behind the sprite;
   * outfits ("styles") are a colour layer masked by the sprite sheet itself
     at the same frame, clipped to the torso and multiplied, so the outline,
     shading and body shape always stay his own;
   * forms show as a podium, an emblem, a little more size and livelier
     idle motion: never as a different body.
--------------------------------------------------------------------------- */

const FIT_SPRITE = "assets/xiaobaobao-main.webp";
const FIT_IDLE_FRAMES = 6;   // row 0 of the sheet
const FIT_REST_FRAME = 3;    // row 0, frame 3: eyes closed
const fitReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const FIT_FORM_LOOK = {
  normal:    { emoji: "🌱", scale: 1.00, bob: 0, podium: ["#c9a27a", "#8a6a48"] },
  fit:       { emoji: "🏃", scale: 1.04, bob: 1, podium: ["#8fd18f", "#4e8f4e"] },
  buff:      { emoji: "💪", scale: 1.08, bob: 1, podium: ["#7fb2ff", "#3f6fbf"] },
  strong:    { emoji: "🏋️", scale: 1.12, bob: 2, podium: ["#c58cff", "#7a4bb8"] },
  legendary: { emoji: "👑", scale: 1.16, bob: 2, podium: ["#ffd65a", "#b88a14"] }
};

const FIT_ITEM_EMOJI = {
  style_classic: "🐻", style_cosy: "🧶", style_slim: "🧥", style_sporty: "🎽",
  bg_park: "🌳", bg_gym: "🏋️", bg_beach: "🏖️", bg_mountain: "⛰️", bg_stars: "🌌",
  headband: "🎗️", cap: "🧢", crown: "👑", halo: "😇", towel: "🧺", medal: "🥇",
  wristbands: "🔴", dumbbell: "🏋️", aura_spark: "✨", aura_wave: "🌊", aura_flame: "🔥", aura_gold: "🌟"
};

/* ------------------------------ pixel helpers ------------------------------ */

function fitPx(x, y, w, h, fill) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
}

// A filled block with a 1px outline (draws the outline then the fill).
function fitBlock(x, y, w, h, fill, line) {
  return fitPx(x - 1, y - 1, w + 2, h + 2, line) + fitPx(x, y, w, h, fill);
}

function fitSvg(viewBox, body, cls = "", extra = "") {
  return `<svg class="${cls}" viewBox="${viewBox}" shape-rendering="crispEdges" aria-hidden="true" focusable="false" ${extra}>${body}</svg>`;
}

/* ------------------------------ backgrounds (160×100) ------------------------------ */

const FIT_BACKGROUNDS = {
  bg_park: () =>
    fitPx(0, 0, 160, 100, "#bfe6ff") + fitPx(0, 40, 160, 30, "#d6f0ff") +
    fitPx(126, 10, 12, 12, "#ffe680") + fitPx(124, 12, 16, 8, "#ffe680") + fitPx(128, 8, 8, 16, "#ffe680") +
    fitPx(18, 16, 22, 5, "#fff") + fitPx(22, 12, 12, 4, "#fff") + fitPx(70, 22, 18, 4, "#fff") + fitPx(74, 19, 9, 3, "#fff") +
    fitPx(8, 46, 10, 26, "#7a5236") + fitPx(0, 30, 26, 18, "#5fae55") + fitPx(4, 26, 18, 6, "#6fc163") +
    fitPx(140, 50, 8, 22, "#7a5236") + fitPx(132, 36, 24, 16, "#5fae55") + fitPx(136, 32, 16, 6, "#6fc163") +
    fitPx(0, 70, 160, 30, "#7cc56b") + fitPx(0, 70, 160, 2, "#6ab35a") +
    [12, 34, 58, 104, 122, 146].map((x, i) => fitPx(x, 80 + (i % 3) * 5, 2, 2, ["#ff8fb1", "#fff", "#ffd65a"][i % 3])).join(""),
  bg_gym: () =>
    fitPx(0, 0, 160, 100, "#ddd6ee") + fitPx(0, 56, 160, 2, "#c4bbd9") +
    fitPx(14, 12, 30, 22, "#9fd0f5") + fitPx(28, 12, 2, 22, "#ddd6ee") + fitPx(14, 22, 30, 2, "#ddd6ee") +
    fitPx(112, 18, 3, 52, "#5d5870") + fitPx(146, 18, 3, 52, "#5d5870") + fitPx(112, 30, 37, 3, "#5d5870") +
    fitPx(112, 50, 37, 3, "#5d5870") + fitPx(117, 25, 6, 10, "#3b374a") + fitPx(138, 25, 6, 10, "#3b374a") +
    fitPx(118, 45, 5, 9, "#e2545f") + fitPx(138, 45, 5, 9, "#e2545f") +
    fitPx(0, 72, 160, 28, "#8a7a9a") + fitPx(36, 78, 88, 14, "#6c8bd1") + fitPx(36, 78, 88, 2, "#8aa6e6"),
  bg_beach: () =>
    fitPx(0, 0, 160, 100, "#a8dcff") + fitPx(0, 30, 160, 26, "#c4e8ff") +
    fitPx(24, 14, 14, 14, "#fff2a8") + fitPx(22, 16, 18, 10, "#fff2a8") +
    fitPx(0, 56, 160, 16, "#4fb6df") + fitPx(0, 56, 160, 2, "#7ccbea") +
    [10, 40, 76, 110, 140].map(x => fitPx(x, 62, 8, 1, "#e9f8ff")).join("") +
    fitPx(0, 72, 160, 28, "#f3dfa2") + fitPx(0, 72, 160, 2, "#fff6d6") +
    fitPx(130, 40, 3, 34, "#8a6a48") + fitPx(118, 36, 28, 6, "#ff8f8f") + fitPx(122, 32, 20, 4, "#ffb3b3") +
    fitPx(20, 86, 4, 3, "#f7c6d9") + fitPx(96, 90, 3, 2, "#fff"),
  bg_mountain: () =>
    fitPx(0, 0, 160, 100, "#a9d3ff") + fitPx(0, 36, 160, 40, "#c7e2ff") +
    `<polygon points="0,74 34,30 64,74" fill="#7a8fb0"/><polygon points="34,30 42,40 26,40" fill="#fff"/>` +
    `<polygon points="44,74 96,18 150,74" fill="#5f7398"/><polygon points="96,18 108,32 84,32" fill="#fff"/>` +
    `<polygon points="110,74 140,40 172,74" fill="#7a8fb0"/>` +
    fitPx(0, 72, 160, 28, "#79b86a") + fitPx(0, 72, 160, 2, "#8fcf7f") +
    fitPx(92, 12, 2, 8, "#5f4a3a") + fitPx(94, 12, 8, 5, "#ff6b6b"),
  bg_stars: () =>
    fitPx(0, 0, 160, 100, "#1d1838") + fitPx(0, 50, 160, 22, "#2a2350") +
    fitPx(128, 10, 12, 12, "#fff3c4") + fitPx(126, 12, 16, 8, "#fff3c4") + fitPx(130, 8, 8, 16, "#fff3c4") +
    fitPx(131, 12, 3, 3, "#e8dca8") + fitPx(136, 17, 2, 2, "#e8dca8") +
    [[12, 10], [30, 26], [52, 8], [70, 34], [88, 16], [108, 40], [20, 46], [146, 30], [60, 52], [118, 58]]
      .map(([x, y], i) => fitPx(x, y, i % 3 ? 1 : 2, i % 3 ? 1 : 2, i % 2 ? "#fff" : "#ffe68a")).join("") +
    fitPx(0, 72, 160, 28, "#3b3266") + fitPx(0, 72, 160, 2, "#5a4c94")
};

/* ------------------------------ accessories (sprite box, 96×104) ------------------------------ */
// Coordinates follow frame 0 of the idle row: head top ≈ y 23, forehead
// y 32–37, eyes y ≈ 49, collar y 60–72, paws x 13–21 / 75–83 at y 67–82.

const FIT_ACCESSORIES = {
  headband: () =>
    fitBlock(19, 32, 58, 4, "#e94f64", "#7a1f2e") + fitPx(19, 33, 58, 1, "#ffd0d7"),
  cap: () =>
    fitBlock(32, 17, 32, 3, "#3f7be0", "#1d3c78") + fitBlock(29, 20, 38, 9, "#3f7be0", "#1d3c78") +
    fitBlock(58, 27, 28, 3, "#2f63bd", "#1d3c78") + fitPx(30, 20, 36, 1, "#6f9df0") + fitPx(46, 22, 4, 3, "#fff"),
  crown: () =>
    fitBlock(34, 18, 28, 6, "#f5c542", "#8a6a12") + fitBlock(34, 13, 4, 5, "#f5c542", "#8a6a12") +
    fitBlock(46, 11, 4, 7, "#f5c542", "#8a6a12") + fitBlock(58, 13, 4, 5, "#f5c542", "#8a6a12") +
    fitPx(35, 19, 26, 1, "#fff0b0") + fitPx(47, 20, 3, 3, "#e2545f") + fitPx(39, 21, 2, 2, "#5fb3ff") + fitPx(55, 21, 2, 2, "#5fb3ff"),
  halo: () =>
    `<ellipse cx="48" cy="11" rx="15" ry="3.5" fill="none" stroke="#ffe68a" stroke-width="2.4" shape-rendering="auto"/>` +
    `<ellipse cx="48" cy="11" rx="15" ry="3.5" fill="none" stroke="#fff8d6" stroke-width="0.8" shape-rendering="auto"/>`,
  towel: () =>
    // Draped round the neck over the collar, one end hanging down the chest.
    fitBlock(24, 58, 48, 4, "#bfe3ff", "#4f7fae") + fitPx(24, 59, 48, 1, "#ffffff") +
    fitBlock(58, 62, 7, 15, "#bfe3ff", "#4f7fae") + fitPx(58, 72, 7, 1, "#ffffff") + fitPx(58, 74, 7, 1, "#ffffff"),
  medal: () =>
    fitPx(41, 62, 4, 4, "#3f7be0") + fitPx(43, 66, 4, 4, "#3f7be0") + fitPx(45, 70, 3, 4, "#3f7be0") +
    fitPx(51, 62, 4, 4, "#e2545f") + fitPx(49, 66, 4, 4, "#e2545f") + fitPx(48, 70, 3, 4, "#e2545f") +
    fitBlock(44, 74, 9, 9, "#f5c542", "#8a6a12") + fitPx(47, 76, 3, 5, "#fff0b0") + fitPx(45, 78, 7, 1, "#fff0b0"),
  wristbands: () =>
    fitBlock(14, 72, 6, 3, "#e94f64", "#7a1f2e") + fitPx(14, 73, 6, 1, "#ffd0d7") +
    fitBlock(76, 72, 6, 3, "#e94f64", "#7a1f2e") + fitPx(76, 73, 6, 1, "#ffd0d7"),
  dumbbell: () =>
    fitBlock(70, 77, 22, 2, "#8c8c99", "#3b3b46") + fitBlock(70, 72, 4, 12, "#4a4a58", "#24242c") +
    fitBlock(88, 72, 4, 12, "#4a4a58", "#24242c") + fitPx(71, 73, 1, 10, "#7a7a8a") + fitPx(89, 73, 1, 10, "#7a7a8a")
};

/* ------------------------------ auras (behind the bear, 140×140) ------------------------------ */

const FIT_AURAS = {
  aura_spark: () => [[18, 40], [116, 30], [24, 96], [112, 92], [70, 10], [6, 70], [130, 64]]
    .map(([x, y], i) => `<g class="fit-twinkle" style="animation-delay:${i * 0.3}s">${fitPx(x, y + 2, 6, 2, "#ffe066")}${fitPx(x + 2, y, 2, 6, "#ffe066")}</g>`).join(""),
  aura_wave: () => [52, 60, 68].map((r, i) =>
    `<circle class="fit-ripple" style="animation-delay:${i * 0.6}s" cx="70" cy="76" r="${r}" fill="none" stroke="#7fd3ff" stroke-width="2" stroke-dasharray="4 4" shape-rendering="auto"/>`).join(""),
  aura_flame: () => [[12, 112], [26, 96], [108, 96], [122, 112]].map(([x, y], i) =>
    `<g class="fit-flicker" style="animation-delay:${i * 0.2}s">` +
    fitPx(x, y, 10, 8, "#ff7a2e") + fitPx(x + 1, y - 6, 8, 6, "#ff8a3d") + fitPx(x + 2, y - 11, 6, 5, "#ffb347") +
    fitPx(x + 4, y - 15, 2, 4, "#ffd166") + fitPx(x + 3, y - 4, 4, 9, "#ffe066") + `</g>`).join(""),
  aura_gold: () =>
    `<circle cx="70" cy="74" r="58" fill="url(#fitGoldGlow)" shape-rendering="auto"/>` +
    `<defs><radialGradient id="fitGoldGlow"><stop offset="0.55" stop-color="#ffd65a" stop-opacity="0.55"/><stop offset="1" stop-color="#ffd65a" stop-opacity="0"/></radialGradient></defs>` +
    [[20, 34], [118, 26], [12, 92], [124, 98], [68, 4]].map(([x, y], i) =>
      `<g class="fit-twinkle" style="animation-delay:${i * 0.4}s">${fitPx(x, y + 3, 8, 2, "#fff3b0")}${fitPx(x + 3, y, 2, 8, "#fff3b0")}</g>`).join("")
};

/* ------------------------------ building a stage ------------------------------ */

const fitArtStages = new Set();
let fitArtTimer = 0;

// The bear is sized from the stage's height (Normal ≈ 64% of it), so the
// tallest form with a crown or halo still fits on any screen.
function fitArtFit(handle) {
  const height = handle.host.clientHeight;
  if (height > 0) handle.figure.style.setProperty("--fit-base", ((height * 0.64) / 104).toFixed(3));
}
const fitArtResize = typeof ResizeObserver === "function"
  ? new ResizeObserver(entries => entries.forEach(entry => {
    fitArtStages.forEach(handle => { if (handle.host === entry.target) fitArtFit(handle); });
  }))
  : null;

// Builds the layers inside `host` once and returns a handle.
function fitArtCreate(host, { size = "large", label = "Xiaobaobao" } = {}) {
  host.classList.add("fit-stage", `fit-stage-${size}`);
  host.innerHTML = `
    <div class="fit-bg"></div>
    <div class="fit-stars" aria-hidden="true"></div>
    <div class="fit-podium" aria-hidden="true"></div>
    <div class="fit-figure">
      <div class="fit-aura"></div>
      <div class="fit-sprite" role="img" aria-label="${uiEscape(label)}"></div>
      <div class="fit-style" aria-hidden="true"></div>
      <div class="fit-acc"></div>
      <span class="fit-zz" aria-hidden="true" hidden>Z</span>
    </div>
    <span class="fit-emblem" aria-hidden="true"></span>`;
  const handle = {
    host,
    bg: host.querySelector(".fit-bg"),
    stars: host.querySelector(".fit-stars"),
    podium: host.querySelector(".fit-podium"),
    figure: host.querySelector(".fit-figure"),
    aura: host.querySelector(".fit-aura"),
    sprite: host.querySelector(".fit-sprite"),
    style: host.querySelector(".fit-style"),
    acc: host.querySelector(".fit-acc"),
    zz: host.querySelector(".fit-zz"),
    emblem: host.querySelector(".fit-emblem"),
    frame: 0,
    tick: 0,
    look: FIT_FORM_LOOK.normal,
    resting: false,
    key: ""
  };
  fitArtStages.add(handle);
  fitArtFit(handle);
  fitArtResize?.observe(host);
  return handle;
}

// view: { form: {key, name}, equipped: {...}, ascensions, rest_today }
function fitArtApply(handle, view, label) {
  if (!handle || !view) return;
  const equipped = view.equipped || {};
  const formKey = view.form?.key || "normal";
  const key = JSON.stringify([formKey, equipped, view.ascensions, view.rest_today]);
  if (label) handle.sprite.setAttribute("aria-label", label);
  if (key === handle.key) return;
  handle.key = key;

  const look = FIT_FORM_LOOK[formKey] || FIT_FORM_LOOK.normal;
  handle.look = look;
  handle.resting = Boolean(view.rest_today);
  handle.host.dataset.form = formKey;
  handle.figure.style.setProperty("--fit-scale", look.scale);
  handle.podium.style.setProperty("--podium-top", look.podium[0]);
  handle.podium.style.setProperty("--podium-side", look.podium[1]);
  handle.emblem.textContent = `${look.emoji} ${view.form?.name || "Normal"}`;

  const bg = FIT_BACKGROUNDS[equipped.background] || FIT_BACKGROUNDS.bg_park;
  handle.bg.innerHTML = fitSvg("0 0 160 100", bg(), "", 'preserveAspectRatio="xMidYMax slice"');

  const style = equipped.style && equipped.style !== "style_classic" ? equipped.style : "";
  handle.style.className = `fit-style ${style ? `fit-${style.replace("_", "-")}` : ""}`;
  handle.style.hidden = !style;

  const accessories = ["head", "neck", "paws"].map(slot => FIT_ACCESSORIES[equipped[slot]]?.() || "").join("");
  handle.acc.innerHTML = accessories ? fitSvg("0 0 96 104", accessories, "", 'overflow="visible"') : "";

  const aura = FIT_AURAS[equipped.aura];
  handle.aura.innerHTML = aura ? fitSvg("0 0 140 140", aura(), "", 'overflow="visible"') : "";

  const stars = Math.max(0, Number(view.ascensions) || 0);
  handle.stars.textContent = stars ? "★".repeat(Math.min(stars, 5)) + (stars > 5 ? `×${stars}` : "") : "";
  handle.stars.title = stars ? `Ascended ${stars} time${stars === 1 ? "" : "s"}` : "";

  handle.zz.hidden = !handle.resting;
  fitArtDraw(handle);
}

function fitArtDraw(handle) {
  const column = handle.resting ? FIT_REST_FRAME : (fitReducedMotion.matches ? 0 : handle.frame);
  const position = `${-column * 96}px 0px`;
  handle.sprite.style.backgroundPosition = position;
  handle.style.style.webkitMaskPosition = position;
  handle.style.style.maskPosition = position;
  let lift = 0;
  if (!fitReducedMotion.matches) {
    if (handle.resting) lift = handle.tick % 8 < 4 ? 0 : 1;
    else if (handle.look.bob) lift = -((handle.tick % 4 === 1 || handle.tick % 4 === 2) ? handle.look.bob : 0);
  }
  handle.figure.style.setProperty("--fit-lift", `${lift}px`);
  if (!handle.zz.hidden) handle.zz.textContent = "Z".repeat((Math.floor(handle.tick / 6) % 3) + 1);
}

function fitArtStep() {
  let any = false;
  fitArtStages.forEach(handle => {
    if (!handle.host.isConnected || !handle.host.offsetParent) return;
    any = true;
    handle.tick += 1;
    if (!handle.resting && handle.tick % 2 === 0) handle.frame = (handle.frame + 1) % FIT_IDLE_FRAMES;
    fitArtDraw(handle);
  });
  return any;
}

// Animates while a stage is visible (about 6 updates a second), then stops.
function fitArtStart() {
  if (fitArtTimer || fitReducedMotion.matches) return;
  fitArtTimer = setInterval(() => {
    if (!fitArtStep()) {
      clearInterval(fitArtTimer);
      fitArtTimer = 0;
    }
  }, 170);
}

// A happy hop for level-ups and finished challenges (whole-body motion only).
function fitArtCelebrate(handle) {
  if (!handle || fitReducedMotion.matches) return;
  handle.figure.classList.remove("fit-hop");
  void handle.figure.offsetWidth;
  handle.figure.classList.add("fit-hop");
}

// A small preview of one wardrobe item, for the wardrobe grid.
function fitArtItemPreview(item) {
  if (item.slot === "background" && FIT_BACKGROUNDS[item.key]) {
    return fitSvg("0 0 160 100", FIT_BACKGROUNDS[item.key](), "fit-item-art", 'preserveAspectRatio="xMidYMid slice"');
  }
  return `<span class="fit-item-emoji" aria-hidden="true">${FIT_ITEM_EMOJI[item.key] || "🎁"}</span>`;
}

fitReducedMotion.addEventListener?.("change", () => fitArtStages.forEach(fitArtDraw));
