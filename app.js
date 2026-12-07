/* ---------------------------------------------------------------------------
   Baobao Universe app shell: sign-in, couple space setup/joining, Home and
   Our Space settings. Private pages only load after a signed-in member's
   couple space is known; the database enforces the same rules with RLS.
--------------------------------------------------------------------------- */

window.baobao = {
  userId: null,
  email: "",
  coupleId: null,
  couple: null,
  profile: null,
  members: [],
  activeInvite: null
};

const INVITE_STORAGE_KEY = "baobao.pendingInvite";
let authMode = "signin";
let contentLoadedFor = null;

/* ---------------------------- helpers ---------------------------- */

function $(id) {
  return document.getElementById(id);
}

function safeStorage(action, key, value) {
  try {
    if (action === "get") return localStorage.getItem(key);
    if (action === "set") return localStorage.setItem(key, value);
    if (action === "remove") return localStorage.removeItem(key);
  } catch {
    return null;
  }
}

function setStatus(id, message, isError = false) {
  const element = $(id);
  if (!element) return;
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

function friendlyError(error) {
  const message = error?.message || String(error || "Something went wrong.");
  if (/Invalid login credentials/i.test(message)) return "That email and password don't match.";
  if (/Email not confirmed/i.test(message)) return "Please confirm your email first. Check your inbox for the link.";
  return message;
}

function showGate(name) {
  ["bootScreen", "authScreen", "setupScreen"].forEach(id => {
    $(id).classList.toggle("active", id === name);
  });
  document.body.classList.toggle("signed-out", Boolean(name));
}

function setBusy(form, busy) {
  form?.querySelectorAll("button, input, select").forEach(element => {
    element.disabled = busy;
  });
}

/* ------------------------- invite links ------------------------- */

// Invite links look like  https://site/#invite=TOKEN . The token is kept in
// the fragment (never sent to the web server) and remembered locally until
// the person finishes signing in, then removed from the address bar.
function captureInviteFromUrl() {
  const match = location.hash.match(/(?:^#|&)invite=([A-Za-z0-9_-]{20,})/);
  if (!match) return;
  safeStorage("set", INVITE_STORAGE_KEY, JSON.stringify({ token: match[1], savedAt: Date.now() }));
  history.replaceState(null, "", location.pathname + location.search);
}

function getPendingInvite() {
  try {
    const saved = JSON.parse(safeStorage("get", INVITE_STORAGE_KEY) || "null");
    if (!saved?.token) return null;
    // Links expire server-side after at most 7 days; forget stale ones.
    if (Date.now() - saved.savedAt > 7 * 24 * 60 * 60 * 1000) {
      safeStorage("remove", INVITE_STORAGE_KEY);
      return null;
    }
    return saved.token;
  } catch {
    return null;
  }
}

function rememberInvite(token) {
  safeStorage("set", INVITE_STORAGE_KEY, JSON.stringify({ token, savedAt: Date.now() }));
}

// Pulls the token out of a pasted invite link (or a bare token).
function inviteTokenFrom(text) {
  const value = String(text || "").trim();
  const fromLink = value.match(/invite=([A-Za-z0-9_-]{20,})/);
  if (fromLink) return fromLink[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(value) ? value : null;
}

// The invite also travels with the account (set at sign-up), so it still
// works when the confirmation email opens in another browser or app.
function adoptInviteFromAccount(user) {
  const token = user?.user_metadata?.pending_invite;
  if (token && !getPendingInvite() && inviteTokenFrom(token)) rememberInvite(token);
}

let quietUserUpdate = false;

async function forgetInvite() {
  safeStorage("remove", INVITE_STORAGE_KEY);
  try {
    const { data } = await db.auth.getSession();
    if (data.session?.user?.user_metadata?.pending_invite && db.auth.updateUser) {
      quietUserUpdate = true;
      const { error } = await db.auth.updateUser({ data: { pending_invite: null } });
      if (error) quietUserUpdate = false;
    }
  } catch {}
}

async function discardInvite() {
  await forgetInvite();
  renderSetup();
}

function usePastedInvite() {
  const token = inviteTokenFrom($("pasteInvite").value);
  if (!token) {
    setStatus("setupStatus", "That doesn't look like an invite link. Copy the whole link your partner sent.", true);
    return;
  }
  rememberInvite(token);
  $("pasteInvite").value = "";
  renderSetup();
}

const INVITE_PROBLEMS = {
  invalid: "This invite link isn't valid. Ask your partner to make a new one (Our Space → Invite your partner).",
  used: "This invite link has already been used. Ask your partner to make a new one.",
  expired: "This invite link has expired (they last 3 days). Ask your partner to make a new one.",
  full: "That couple space already has two people in it."
};

/* ------------------------------ auth ----------------------------- */

function setAuthMode(mode) {
  authMode = mode;
  const signUp = mode === "signup";
  $("authTabSignIn").classList.toggle("active", !signUp);
  $("authTabSignUp").classList.toggle("active", signUp);
  $("authTabSignIn").setAttribute("aria-selected", String(!signUp));
  $("authTabSignUp").setAttribute("aria-selected", String(signUp));
  $("authSubmit").textContent = signUp ? "Create account" : "Sign in";
  $("authPassword").autocomplete = signUp ? "new-password" : "current-password";
  setStatus("authStatus", "");
}

function redirectUrl() {
  return location.origin + location.pathname + backendQuery();
}

async function submitAuth(event) {
  event.preventDefault();
  const form = $("authForm");
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;

  setBusy(form, true);
  setStatus("authStatus", authMode === "signup" ? "Creating your account…" : "Signing in…");

  try {
    if (authMode === "signup") {
      const pending = getPendingInvite();
      const { data, error } = await db.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: redirectUrl(), data: pending ? { pending_invite: pending } : {} }
      });
      if (error) throw error;
      if (!data.session) {
        setStatus("authStatus", "Check your email to confirm your account, then come back here to sign in.");
        return false;
      }
    } else {
      const { error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
    setStatus("authStatus", "");
  } catch (error) {
    setStatus("authStatus", friendlyError(error), true);
  } finally {
    setBusy(form, false);
  }
  return false;
}

async function sendMagicLink() {
  const email = $("authEmail").value.trim();
  if (!email) {
    setStatus("authStatus", "Enter your email first.", true);
    $("authEmail").focus();
    return;
  }
  setStatus("authStatus", "Sending a sign-in link…");
  const pending = getPendingInvite();
  const { error } = await db.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: redirectUrl(), data: pending ? { pending_invite: pending } : {} }
  });
  setStatus(
    "authStatus",
    error ? friendlyError(error) : "Check your email for a sign-in link. You can close this tab.",
    Boolean(error)
  );
}

async function signOut() {
  await db.auth.signOut();
  // onAuthStateChange takes care of the rest.
}

/* --------------------------- couple space --------------------------- */

async function loadSpace() {
  const { data, error } = await db.rpc("get_my_space");
  if (error) throw error;

  const space = data || {};
  Object.assign(window.baobao, {
    userId: space.user_id,
    couple: space.couple || null,
    coupleId: space.couple?.id || null,
    profile: space.profile || null,
    members: space.members || [],
    activeInvite: space.active_invite || null
  });
  return window.baobao;
}

function timezoneOptions(select, selected) {
  let zones = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = ["Asia/Singapore", "UTC"];
  }
  if (selected && !zones.includes(selected)) zones.unshift(selected);
  select.innerHTML = "";
  zones.forEach(zone => {
    const option = document.createElement("option");
    option.value = zone;
    option.textContent = zone.replaceAll("_", " ");
    option.selected = zone === selected;
    select.appendChild(option);
  });
}

function browserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Singapore";
  } catch {
    return "Asia/Singapore";
  }
}

async function previewInvite(token) {
  const { data, error } = await db.rpc("preview_couple_invite", { p_token: token });
  return error ? null : data;
}

async function renderSetup() {
  const invite = getPendingInvite();
  $("switchForm").hidden = true;
  $("joinForm").hidden = !invite;
  $("createSpaceForm").hidden = Boolean(invite);
  $("setupTitle").textContent = invite ? "Join your partner" : "Your couple space";
  $("setupSubtitle").textContent = invite
    ? "One step left and you'll share a universe."
    : "Create a private space, then invite your partner.";
  $("joinNote").textContent = "💌 You're joining your partner's space with an invite link.";
  timezoneOptions($("setupTimezone"), browserTimezone());
  setStatus("setupStatus", "");
  showGate("setupScreen");

  if (!invite) return;
  const preview = await previewInvite(invite);
  if (getPendingInvite() !== invite || !preview) return;
  if (preview.status === "ok") {
    const who = preview.inviter_name ? `${preview.inviter_name}'s` : "your partner's";
    $("joinNote").textContent = `💌 You're joining ${who} space “${preview.couple_name}”.`;
  } else if (INVITE_PROBLEMS[preview.status]) {
    await forgetInvite();
    $("joinForm").hidden = true;
    $("createSpaceForm").hidden = false;
    $("setupTitle").textContent = "Your couple space";
    setStatus("setupStatus", INVITE_PROBLEMS[preview.status], true);
  }
}

// Signed in and already in a space, with an invite link open: explain, and
// if this person is alone in their own space, offer to move to their
// partner's (their own space is deleted; the database double-checks).
async function offerInviteSwitch(token) {
  const preview = await previewInvite(token);
  const mine = window.baobao.couple?.name || "your space";
  const form = $("switchForm");
  let text;
  let canSwitch = false;
  if (!preview) {
    text = "Couldn't check this invite link right now. Try opening it again.";
  } else if (preview.status === "same_space") {
    text = "This is the invite link for your own space. Send it to your partner: opening it here does nothing.";
  } else if (preview.status !== "ok") {
    text = INVITE_PROBLEMS[preview.status] || "This invite link can't be used.";
  } else if ((preview.my_space?.members || 0) > 1) {
    text = `You already share “${mine}” with someone, so this invite can't be used on this account.`;
  } else {
    const who = preview.inviter_name || "Your partner";
    text = `${who} invited you to “${preview.couple_name}”, but this account already has its own space, “${mine}”, with just you in it. ` +
      `To join ${who}, your own space and everything in it (songs, photos, diary, exercises, calendar links…) will be deleted, and you'll move into theirs.`;
    canSwitch = true;
  }
  if (!canSwitch) await forgetInvite();

  $("setupTitle").textContent = canSwitch ? "Join your partner?" : "About that invite link";
  $("setupSubtitle").textContent = "";
  $("switchText").textContent = text;
  $("switchJoin").hidden = !canSwitch;
  $("switchNameLabel").hidden = !canSwitch;
  $("switchName").hidden = !canSwitch;
  $("switchName").required = canSwitch;
  $("switchName").value = window.baobao.profile?.display_name || "";
  $("switchStay").textContent = canSwitch ? `Stay in “${mine}”` : `OK, go to “${mine}”`;
  $("joinForm").hidden = true;
  $("createSpaceForm").hidden = true;
  form.hidden = false;
  setStatus("setupStatus", "");
  showGate("setupScreen");
  return true;
}

async function submitSwitch(event) {
  event.preventDefault();
  const form = $("switchForm");
  const token = getPendingInvite();
  if (!token) return stayInMySpace();
  if (!confirm("Delete your own space and everything in it, and join your partner? This can't be undone.")) return false;
  setBusy(form, true);
  setStatus("setupStatus", "Joining…");
  try {
    const { error } = await db.rpc("switch_to_partner_space", {
      p_token: token,
      p_display_name: $("switchName").value.trim()
    });
    if (error) throw error;
    await forgetInvite();
    contentLoadedFor = null;
    await enterApp({ landOn: 5 });
  } catch (error) {
    setStatus("setupStatus", friendlyError(error), true);
  } finally {
    setBusy(form, false);
  }
  return false;
}

async function stayInMySpace() {
  await forgetInvite();
  await enterApp();
  return false;
}

async function submitCreateSpace(event) {
  event.preventDefault();
  const form = $("createSpaceForm");
  setBusy(form, true);
  setStatus("setupStatus", "Creating your space…");
  try {
    const { error } = await db.rpc("create_couple", {
      p_name: $("setupSpaceName").value.trim(),
      p_timezone: $("setupTimezone").value,
      p_display_name: $("setupName").value.trim(),
      p_together_since: $("setupTogetherSince").value || null
    });
    if (error) throw error;
    await enterApp({ landOn: 6 });
  } catch (error) {
    setStatus("setupStatus", friendlyError(error), true);
  } finally {
    setBusy(form, false);
  }
  return false;
}

async function submitJoin(event) {
  event.preventDefault();
  const form = $("joinForm");
  const token = getPendingInvite();
  if (!token) {
    renderSetup();
    return false;
  }
  setBusy(form, true);
  setStatus("setupStatus", "Joining…");
  try {
    const { error } = await db.rpc("accept_couple_invite", {
      p_token: token,
      p_display_name: $("joinName").value.trim()
    });
    if (error) throw error;
    await forgetInvite();
    await enterApp({ landOn: 5 });
  } catch (error) {
    setStatus("setupStatus", friendlyError(error), true);
  } finally {
    setBusy(form, false);
  }
  return false;
}

/* ------------------------------ app ------------------------------ */

async function enterApp({ landOn = 5 } = {}) {
  await loadSpace();

  if (!window.baobao.coupleId) {
    await renderSetup();
    return;
  }

  // An invite link opened while already in a space: explain instead of
  // silently dropping it (and offer to switch if this space is just me).
  const pendingInvite = getPendingInvite();
  if (pendingInvite) {
    await offerInviteSwitch(pendingInvite);
    return;
  }

  showGate(null);
  renderShell();
  renderHome();
  renderSpaceSettings();
  showPage(landOn);

  // Load the shared pages once per couple (not on every token refresh).
  if (contentLoadedFor !== window.baobao.coupleId) {
    contentLoadedFor = window.baobao.coupleId;
    await loadCoupleContent();
  }

}

function memberLabel(member) {
  return `${member.avatar_emoji || "🐻"} ${member.display_name || "Partner"}`;
}

function renderShell() {
  const { couple, profile, email } = window.baobao;
  $("sidebarCoupleName").textContent = couple?.name || "Couple Diary";
  $("sidebarUser").textContent = profile
    ? `${profile.avatar_emoji || "🐻"} ${profile.display_name}`
    : email;
}

function renderMembers(container) {
  container.innerHTML = "";
  window.baobao.members.forEach(member => {
    const chip = document.createElement("div");
    chip.className = "member-chip";
    chip.textContent = memberLabel(member) + (member.is_me ? " (you)" : "");
    container.appendChild(chip);
  });
}

function renderHome() {
  const { couple, profile, members } = window.baobao;
  const partner = members.find(member => !member.is_me);

  $("homeGreeting").textContent = `Welcome home, ${profile?.display_name || "baobao"}`;
  $("homeCoupleLine").textContent = partner
    ? `${couple.name} · you and ${partner.display_name}`
    : couple.name;
  renderMembers($("homeMembers"));
  $("homeInviteCta").hidden = members.length >= 2;
}

function renderSpaceSettings() {
  const { couple, profile, members, activeInvite, email } = window.baobao;

  $("profileName").value = profile?.display_name || "";
  $("profileEmoji").value = profile?.avatar_emoji || "🐻";
  $("profileEmail").textContent = email ? `Signed in as ${email}` : "";

  $("spaceName").value = couple?.name || "";
  timezoneOptions($("spaceTimezone"), couple?.timezone || browserTimezone());
  $("spaceTogetherSince").value = couple?.together_since || "";

  renderMembers($("spaceMembers"));
  $("invitePanel").hidden = members.length >= 2;
  if (typeof loadWidgetStatus === "function") loadWidgetStatus();

  if (!activeInvite) {
    $("inviteResult").hidden = true;
  } else if ($("inviteResult").hidden) {
    setStatus(
      "inviteStatus",
      `An invite link is active until ${new Date(activeInvite.expires_at).toLocaleString()}. ` +
      "Links are only shown once; create a new one if you lost it."
    );
  }
}

async function saveMyProfile(event) {
  event.preventDefault();
  setStatus("profileStatus", "Saving…");
  const { error } = await db.rpc("upsert_my_profile", {
    p_display_name: $("profileName").value.trim(),
    p_avatar_emoji: $("profileEmoji").value.trim() || null
  });
  if (error) {
    setStatus("profileStatus", friendlyError(error), true);
    return false;
  }
  await loadSpace();
  renderShell();
  renderHome();
  renderSpaceSettings();
  renderDiaryCalendar();
  setStatus("profileStatus", "Saved.");
  return false;
}

async function saveCoupleSettings(event) {
  event.preventDefault();
  setStatus("spaceStatus", "Saving…");
  const { data, error } = await db
    .from("couples")
    .update({
      name: $("spaceName").value.trim(),
      timezone: $("spaceTimezone").value,
      together_since: $("spaceTogetherSince").value || null
    })
    .eq("id", window.baobao.coupleId)
    .select();
  if (error || !data?.length) {
    setStatus("spaceStatus", friendlyError(error || "Nothing was saved."), true);
    return false;
  }
  await loadSpace();
  renderShell();
  renderHome();
  updateLoveCounter();
  updateMonthsary();
  setStatus("spaceStatus", "Saved.");
  return false;
}

async function createInviteLink() {
  setStatus("inviteStatus", "Creating a link…");
  const { data, error } = await db.rpc("create_couple_invite", { p_valid_hours: 72 });
  if (error) {
    setStatus("inviteStatus", friendlyError(error), true);
    return;
  }
  const invite = data?.[0];
  $("inviteLink").value = `${redirectUrl()}#invite=${invite.token}`;
  $("inviteResult").hidden = false;
  window.baobao.activeInvite = { id: invite.invite_id, expires_at: invite.expires_at };
  setStatus(
    "inviteStatus",
    `Send this link to your partner privately. It works once and expires ${new Date(invite.expires_at).toLocaleString()}. ` +
    "They open it, then sign up or sign in. If the link opens somewhere else, they can paste it on the “Your couple space” screen."
  );
}

async function copyInviteLink() {
  const link = $("inviteLink").value;
  try {
    await navigator.clipboard.writeText(link);
    setStatus("inviteStatus", "Copied! Send it to your partner privately.");
  } catch {
    $("inviteLink").select();
    setStatus("inviteStatus", "Select the link and copy it.");
  }
}

async function revokeInviteLink() {
  const invite = window.baobao.activeInvite;
  if (!invite) return;
  const { error } = await db.rpc("revoke_couple_invite", { p_invite_id: invite.id });
  if (error) {
    setStatus("inviteStatus", friendlyError(error), true);
    return;
  }
  window.baobao.activeInvite = null;
  $("inviteResult").hidden = true;
  $("inviteLink").value = "";
  setStatus("inviteStatus", "Invite link cancelled.");
}

function resetPrivateViews() {
  contentLoadedFor = null;
  Object.assign(window.baobao, {
    userId: null, email: "", coupleId: null, couple: null,
    profile: null, members: [], activeInvite: null
  });
  // Clear anything private that was rendered for the previous account.
  if (typeof exerciseOverview !== "undefined") exerciseOverview = null;
  if (typeof exerciseStats !== "undefined") exerciseStats = null;
  if (typeof stopMusic === "function") {
    stopMusic();
    renderMusicChooser.initialised = false;
  }
  if (typeof songData !== "undefined") songData = [];
  if (typeof resetCalendar === "function") resetCalendar();
  if (typeof resetWidgetCard === "function") resetWidgetCard();
  if (typeof petData !== "undefined") {
    petData = null;
    if ($("petMain")) $("petMain").hidden = true;
    if ($("petPartner")) $("petPartner").hidden = true;
    if ($("petPairBox")) $("petPairBox").hidden = true;
  }
  ["songButtons", "scrapbook", "videoGrid", "diaryCalendar", "diaryPreviewList", "lyricsContent",
   "exerciseBoards", "myExerciseList", "statsCompare", "statsPeople", "petDevices", "petKeepsakes", "bgTrackList"]
    .forEach(id => { if ($(id)) $(id).innerHTML = ""; });
  if (typeof diaryData !== "undefined") diaryData = [];
  if ($("youtubePlayer")) $("youtubePlayer").src = "";
  $("inviteResult").hidden = true;
  $("inviteLink").value = "";
}

/* ------------------------------ boot ------------------------------ */

async function handleSession(session) {
  if (!session) {
    resetPrivateViews();
    $("authInviteNote").hidden = !getPendingInvite();
    showGate("authScreen");
    return;
  }

  window.baobao.email = session.user?.email || "";
  adoptInviteFromAccount(session.user);
  try {
    await enterApp();
  } catch (error) {
    console.error("Could not open the couple space:", error);
    showGate("authScreen");
    setStatus("authStatus", friendlyError(error), true);
  }
}

async function bootApp() {
  captureInviteFromUrl();

  // supabase.js declares `db` with const, so it is not a window property.
  if (typeof db === "undefined" || !db?.auth) {
    showGate("authScreen");
    setStatus("authStatus", "Could not load the sign-in service. Check your connection and refresh.", true);
    return;
  }

  let currentUserId;
  db.auth.onAuthStateChange((event, session) => {
    const nextUserId = session?.user?.id || null;
    // Token refreshes keep the same user; avoid reloading everything.
    if (event === "TOKEN_REFRESHED" && nextUserId === currentUserId) return;
    if (event === "INITIAL_SESSION") return;
    // Clearing the invite saved on the account is not worth a reload.
    if (event === "USER_UPDATED" && quietUserUpdate) { quietUserUpdate = false; return; }
    if (nextUserId === currentUserId && event !== "USER_UPDATED") return;
    currentUserId = nextUserId;
    // Defer: Supabase recommends not awaiting other calls inside this callback.
    setTimeout(() => handleSession(session), 0);
  });

  // An invite link opened in a tab where the site is already open only
  // changes the #fragment (no reload), so pick it up here too.
  window.addEventListener("hashchange", async () => {
    if (!/(?:^#|&)invite=/.test(location.hash)) return;
    captureInviteFromUrl();
    const { data: now } = await db.auth.getSession();
    await handleSession(now.session);
  });

  const { data } = await db.auth.getSession();
  currentUserId = data.session?.user?.id || null;
  await handleSession(data.session);
}

document.addEventListener("DOMContentLoaded", bootApp);
