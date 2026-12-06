// Phase 3 end-to-end tests: the real pet-sync handler on the local test
// database, called by "the website" (user JWTs) and by the REAL extension
// background scripts running in a sandbox. Run after supabase/tests/run.sh.
import test from "node:test";
import assert from "node:assert/strict";
import { createPetSyncHandler } from "../../supabase/functions/_shared/pet-sync.mjs";
import { applyPetAction, newPetState, petView } from "../../supabase/functions/_shared/pet-rules.mjs";
import { XiaobaobaoLife } from "../../supabase/functions/_shared/xiaobaobao-life.mjs";
import { createHarness } from "../telegram/harness.mjs";
import { createExtension } from "./extension-sandbox.mjs";

const h = createHarness();
let clock = Date.parse("2026-12-03T02:00:00Z");
const now = () => clock;
const advance = (ms) => { clock += ms; };
const MIN = 60000;

// Website identity: the test JWT is "jwt:<email>"; the handler trusts only the
// user id derived from it, never ids in the request body.
const handler = createPetSyncHandler({
  rpc: h.rpc,
  now,
  authenticateUser: async (jwt) => (jwt.startsWith("jwt:") ? h.user(jwt.slice(4)) : null),
  log: { error() {} },
});
const URL_ = "https://example.supabase.co/functions/v1/pet-sync";

async function web(email, op, body = {}) {
  const response = await handler(new Request(URL_, {
    method: "POST", headers: { authorization: `Bearer jwt:${email}`, "content-type": "application/json" },
    body: JSON.stringify({ op, ...body }),
  }));
  const data = await response.json();
  if (!response.ok) { const e = new Error(data.error); e.status = response.status; e.code = data.code; throw e; }
  return data;
}
const feedOnWeb = (email, food = "burger", id = crypto.randomUUID()) =>
  web(email, "action", { action: { action_id: id, type: "feed", food } });
const pairCode = async (email) => (await h.webRpc(email, "create_pet_pair_code")).code;

test.after(() => h.end());

test("care rules: the server runs the extension's own life.js", () => {
  const state = newPetState(clock);
  const { state: fed, result } = applyPetAction(state, { action_id: "a".repeat(8), type: "feed", food: "burger" }, { now: clock, today: "2026-12-03" });
  const local = XiaobaobaoLife.transition(state.life, { type: "feed", food: "burger" }, clock);
  assert.equal(fed.life.friendship, local.state.friendship);
  assert.equal(result.event, "favorite");
  assert.deepEqual(result.unlocked, ["first_snack"]);
  // No penalty for time away: a week later nothing has dropped.
  const later = petView(fed, clock + 7 * 24 * 60 * MIN);
  assert.equal(later.profile.friendship, fed.life.friendship);
  assert.equal(later.profile.happiness, fed.life.happiness);
});

test("setup: two partners and a second couple", async () => {
  await h.webRpc("pia@t", "create_couple", { p_name: "Pets", p_timezone: "Asia/Singapore", p_display_name: "Pia" });
  const token = (await h.asUser("pia@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("pete@t", "accept_couple_invite", { p_token: token, p_display_name: "Pete" });
  await h.webRpc("zoe@t", "create_couple", { p_name: "Other", p_timezone: "UTC", p_display_name: "Zoe" });
});

let pia; // Pia's Chrome
test("pairing: code from the Pet page links the extension once; import of the local pet", async () => {
  // Pia's browser already has a well-loved local pet.
  let local = XiaobaobaoLife.normalize(null, clock, () => 0.5);
  for (let i = 0; i < 4; i++) local = XiaobaobaoLife.transition(local, { type: "feed", food: "onigiri" }, clock + i * MIN).state;
  pia = createExtension({ handler, initialStorage: { companionProfile: local, accessory: "bow", position: { x: 0.2, y: 0.4 }, quiet: true, automaticOrigins: ["https://example.com/*"] } });

  // Not linked: no network traffic at all.
  await pia.life("feed", { food: "apple" });
  await pia.idle();
  assert.equal(pia.sandbox.requests.length, 0, "an unlinked extension never contacts the server");

  await assert.rejects(pia.sync("pair", { code: "WRONGCOD" }), /invalid, used or expired/);
  const code = await pairCode("pia@t");
  const paired = await pia.sync("pair", { code, deviceName: "Pia's Chrome" });
  assert.equal(paired.cloudPet, null, "no cloud pet yet");
  await assert.rejects(createExtension({ handler }).sync("pair", { code }), /invalid, used or expired/, "codes are single-use");

  // Until a choice is made nothing is synced.
  await pia.life("cuddle");
  await pia.idle();
  assert.equal(pia.storage().cloudQueue.length, 0);

  const before = pia.storage().companionProfile;
  await pia.sync("choose", { choice: "imported" });
  const cloud = await web("pia@t", "state");
  assert.equal(cloud.pet.view.profile.friendship, before.friendship, "imported pet keeps its friendship");
  assert.ok(before.friendship > 12, "the local pet had earned friendship");
  assert.equal(cloud.pet.view.profile.snacks, before.snacks, "imported pet keeps its snacks");
  assert.equal(cloud.pet.view.accessory, "bow", "imported accessory");
  assert.ok(cloud.pet.view.keepsakes.find((k) => k.key === "first_snack").unlocked_at, "past care counts toward keepsakes");
  await assert.rejects(pia.sync("choose", { choice: "imported" }), /Already chosen/, "the import is one-time");

  // Only the pet left the browser.
  const sent = JSON.stringify(pia.sandbox.requests.map((r) => r.body));
  assert.ok(!/automaticOrigins|example\.com|position|quiet/.test(sent), "permissions, position and preferences stay local");
  assert.ok(pia.storage().profileBeforeSync, "a local backup is kept");
  assert.equal(pia.storage().position.x, 0.2);
});

test("feeding both ways: website → Chrome and Chrome → website", async () => {
  const before = (await web("pia@t", "state")).pet.view.profile.snacks;
  await feedOnWeb("pia@t", "burger");
  advance(30 * 1000);
  const viaPopup = await pia.life("get"); // the popup always refreshes from the cloud
  assert.equal(viaPopup.profile.snacks, before + 1, "website feeding shows in Chrome");

  advance(2 * MIN);
  const local = await pia.life("feed", { food: "onigiri" }, { fromTab: true });
  assert.equal(local.event, "favorite", "Chrome reacts immediately");
  await pia.idle();
  const cloud = await web("pia@t", "state");
  assert.equal(cloud.pet.view.profile.snacks, before + 2, "Chrome feeding shows on the website");
  assert.equal(pia.storage().cloudQueue.length, 0, "queue drained");
  assert.equal(pia.storage().companionProfile.snacks, before + 2, "Chrome keeps the server's state");
});

test("partners: separate pets; nobody can change the other's", async () => {
  await assert.rejects(feedOnWeb("pete@t"), /Adopt Xiaobaobao/);
  const adopted = await web("pete@t", "adopt");
  assert.ok(adopted.pet, "Pete adopts his own pet");
  assert.equal(adopted.partner.display_name, "Pia");
  const piaSnacks = adopted.partner.pet.view.profile.snacks;

  await feedOnWeb("pete@t", "carrot");
  const piaAfter = await web("pia@t", "state");
  assert.equal(piaAfter.pet.view.profile.snacks, piaSnacks, "Pete's care never reaches Pia's pet");
  assert.equal(piaAfter.partner.pet.view.profile.snacks, 1, "Pia sees Pete's pet read-only");

  // Direct database writes are refused for both partners and the other couple.
  await assert.rejects(h.asUser("pete@t", "update public.pets set state = '{}'::jsonb"), /permission denied/);
  await assert.rejects(h.asUser("pete@t", "select public.pet_commit($1, 'abcdefgh', 'feed', 1, '{}'::jsonb, '{}'::jsonb)", [await h.user("pia@t")]), /permission denied/);
  await assert.rejects(h.asUser("zoe@t", "select public.pet_get($1)", [await h.user("pia@t")]), /permission denied/);
  const zoeSees = await h.asUser("zoe@t", "select count(*)::int n from public.pets");
  assert.equal(zoeSees[0].n, 0, "the other couple cannot read our pets");
  const peteSees = await h.asUser("pete@t", "select count(*)::int n from public.pets");
  assert.equal(peteSees[0].n, 2, "partners can read each other's pets");
  await assert.rejects(web("zoe@t", "state").then((s) => { if (JSON.stringify(s).includes("Pia")) throw Error("leak"); throw Error("isolated"); }), /isolated/);
});

test("existing cloud pet: explicit choice between cloud and browser", async () => {
  // Pete has a cloud pet; his old Chrome also has a local one.
  const local = XiaobaobaoLife.normalize({ friendship: 61, snacks: 40, energy: 70 }, clock);
  const pete = createExtension({ handler, initialStorage: { companionProfile: local, accessory: "scarf" } });
  const paired = await pete.sync("pair", { code: await pairCode("pete@t") });
  assert.equal(paired.cloudPet.profile.snacks, 1, "the extension is shown the cloud pet");
  await assert.rejects(pete.sync("choose", { choice: "imported" }), /already exists: choose/);

  // Keep cloud: the browser adopts the cloud pet, its own is backed up locally.
  await pete.sync("choose", { choice: "keep_cloud" });
  assert.equal(pete.storage().companionProfile.snacks, 1);
  assert.equal(pete.storage().profileBeforeSync.profile.snacks, 40);
  await pete.sync("unlink");

  // Link again and choose the browser's pet this time (from the backup we restore first).
  const second = createExtension({ handler, initialStorage: { companionProfile: local, accessory: "scarf" } });
  await second.sync("pair", { code: await pairCode("pete@t") });
  await second.sync("choose", { choice: "use_extension" });
  const cloud = await web("pete@t", "state");
  assert.equal(cloud.pet.view.profile.snacks, 40);
  assert.equal(cloud.pet.view.accessory, "scarf");
  const archived = await h.pool.query("select count(*)::int n from public.pet_archives where user_id = $1", [await h.user("pete@t")]);
  assert.equal(archived.rows[0].n, 1, "the replaced cloud pet is archived, not lost");
});

test("offline: care is kept, sent once in order, and newer cloud progress is preserved", async () => {
  advance(5 * MIN);
  pia.sandbox.online = false;
  await pia.life("feed", { food: "apple" }, { fromTab: true });
  advance(2 * MIN);
  await pia.life("cuddle", {}, { fromTab: true });
  await pia.idle();
  assert.equal(pia.storage().cloudQueue.length, 2, "two actions waiting");
  assert.match((await pia.sync("status")).lastError, /Offline/);

  // Meanwhile Pia feeds on the website (newer progress in the cloud).
  advance(MIN);
  const webFeed = await feedOnWeb("pia@t", "bun");
  const cloudBefore = webFeed.pet.view.profile.snacks;

  // Back online, but the reply to the first attempt is lost: the server
  // applied the batch, the extension did not hear back and retries it.
  pia.sandbox.online = true;
  pia.sandbox.dropResponses = 1;
  const queued = pia.storage().cloudQueue.map((a) => a.action_id);
  const firstOnline = pia.sandbox.requests.length;
  advance(MIN);
  await pia.sync("now");
  const sends = pia.sandbox.requests.slice(firstOnline).filter((r) => r.body.op === "action" && r.body.actions.some((a) => queued.includes(a.action_id)));
  assert.equal(sends.length, 2, "the batch reached the server twice (lost reply, then retry)");
  const cloud = await web("pia@t", "state");
  assert.equal(cloud.pet.view.profile.snacks, cloudBefore + 1, "the offline feed counts exactly once despite the retry");
  assert.equal(cloud.pet.view.counters.cuddles >= 1, true);
  const applied = await h.pool.query("select count(*)::int n from public.pet_actions where action_id = any($1)", [queued]);
  assert.equal(applied.rows[0].n, 2, "each queued action recorded once");
  assert.equal(pia.storage().cloudQueue.length, 0);
  assert.equal(pia.storage().companionProfile.snacks, cloud.pet.view.profile.snacks, "Chrome converges on the server");

  // Restart while offline with something queued, then come back online.
  pia.sandbox.online = false;
  await pia.life("feed", { food: "berries" }, { fromTab: true });
  await pia.idle();
  pia.sandbox.online = true;
  await pia.startup();
  await pia.idle();
  assert.equal(pia.storage().cloudQueue.length, 0, "queued care is sent after a restart");
  assert.equal((await web("pia@t", "state")).pet.view.profile.snacks, cloud.pet.view.profile.snacks + 1);
});

test("simultaneous care from several tabs, the website and a second browser applies each action once", async () => {
  const start = (await web("pia@t", "state")).pet.view.profile.snacks;
  const second = createExtension({ handler, name: "laptop" });
  await second.sync("pair", { code: await pairCode("pia@t") });
  await second.sync("choose", { choice: "keep_cloud" });

  const sameId = crypto.randomUUID();
  await Promise.all([
    pia.life("feed", { food: "apple" }, { fromTab: true }),
    pia.life("feed", { food: "carrot" }, { fromTab: true }),
    second.life("feed", { food: "bun" }, { fromTab: true }),
    feedOnWeb("pia@t", "burger"),
    feedOnWeb("pia@t", "burger", sameId),
    feedOnWeb("pia@t", "burger", sameId), // a retried website click
    feedOnWeb("pia@t", "burger", sameId),
  ]);
  await Promise.all([pia.idle(), second.idle()]);
  await pia.sync("now");
  await second.sync("now");
  const cloud = await web("pia@t", "state");
  assert.equal(cloud.pet.view.profile.snacks, start + 5, "3 browser feeds + 2 distinct website feeds, none lost or doubled");
  assert.equal(pia.storage().companionProfile.snacks, start + 5);
  assert.equal(second.storage().companionProfile.snacks, start + 5);

  // Wardrobe follows the pet across devices.
  await second.life("wear", { accessory: "headphones" });
  await second.idle();
  assert.equal((await web("pia@t", "state")).pet.view.accessory, "headphones");
  await pia.life("get");
  assert.equal(pia.storage().accessory, "headphones");
});

test("revocation: from the website or the extension; the pet stays on the computer", async () => {
  const devices = await h.asUser("pia@t", "select id, name, revoked_at from public.pet_devices where revoked_at is null order by created_at");
  assert.equal(devices.length, 2);
  const tokenColumn = h.asUser("pia@t", "select token_hash from public.pet_devices");
  await assert.rejects(tokenColumn, /permission denied/, "device token hashes are never readable");
  await assert.rejects(h.webRpc("pete@t", "revoke_pet_device", { p_device_id: devices[0].id }), /not found/, "a partner cannot revoke your device");

  await h.webRpc("pia@t", "revoke_pet_device", { p_device_id: devices[0].id });
  const snacks = pia.storage().companionProfile.snacks;
  await pia.life("feed", { food: "apple" }, { fromTab: true });
  await pia.idle();
  assert.equal((await pia.sync("status")).linked, false, "a revoked browser unlinks itself");
  assert.equal(pia.storage().companionProfile.snacks, snacks + 1, "he stays and keeps working locally");
  const requestsAfter = pia.sandbox.requests.length;
  await pia.life("feed", { food: "apple" }, { fromTab: true });
  await pia.idle();
  assert.equal(pia.sandbox.requests.length, requestsAfter, "no more traffic after unlinking");
  const restore = await pia.send({ type: "xb-profile-import", profile: pia.storage().companionProfile });
  assert.equal(restore.ok, true, "local backup restore works again once unlinked");
});

test("care rules, growth and unlocks through the API", async () => {
  await web("zoe@t", "adopt");
  const ids = [];
  const act = async (type, extra = {}) => {
    const id = crypto.randomUUID(); ids.push(id);
    return web("zoe@t", "action", { action: { action_id: id, type, ...extra } });
  };
  let s = await act("nap");
  assert.equal(s.pet.view.profile.mood, "sleeping");
  advance(MIN);
  s = await act("wake");
  assert.equal(s.pet.view.profile.asleep, false);
  for (let i = 0; i < 5; i++) { advance(MIN); s = await act("play"); }
  assert.ok(s.pet.view.keepsakes.find((k) => k.key === "playmate").unlocked_at, "5 plays unlock Playmate");
  advance(MIN);
  s = await act("cuddle");
  const friendship = s.pet.view.profile.friendship;
  s = await act("cuddle"); // within the care cooldown
  assert.equal(s.pet.view.profile.friendship, friendship, "care gains keep the extension's 1-minute cooldown");
  await assert.rejects(act("wear", { accessory: "sombrero" }), /Unknown accessory/);
  await assert.rejects(web("zoe@t", "action", { action: { action_id: "x", type: "feed" } }), /action_id/);

  // Time away: no losses.
  advance(30 * 24 * 60 * MIN);
  const away = await web("zoe@t", "state");
  assert.equal(away.pet.view.profile.friendship, friendship);
  assert.ok(away.pet.view.keepsakes.find((k) => k.key === "playmate").unlocked_at, "unlocks are never taken away");
  assert.equal(away.pet.view.growth.title, "Tiny cub");
  assert.ok(away.pet.view.growth.next.at === 20);
});
