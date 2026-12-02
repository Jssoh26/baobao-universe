// pet-sync: the server side of Xiaobaobao. The website (Supabase user JWT)
// and linked Chrome extensions (device token) both send care actions here.
// The server is authoritative: each action is applied once (by action_id) on
// top of the latest saved state, with optimistic version checks so
// simultaneous actions from several tabs/devices never overwrite each other.
import {
  applyPetAction, newPetState, petView, stateFromExtensionProfile, validateAction,
} from "./pet-rules.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-device-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const STATUS_FOR = {
  BAD_CODE: 400, NO_COUPLE: 409, DEVICE_REVOKED: 401, ALREADY_DECIDED: 409, NO_CLOUD_PET: 409,
  CHOICE_REQUIRED: 409, PET_CHANGED: 409,
};

function httpError(status, message, code = undefined) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export function createPetSyncHandler({ rpc, authenticateUser, now = () => Date.now(), log = console }) {
  async function call(name, args) {
    try {
      return await rpc(name, args);
    } catch (error) {
      if (error.code === "P0001" && STATUS_FOR[error.message]) {
        throw httpError(STATUS_FOR[error.message], error.hint || error.message, error.message);
      }
      throw error;
    }
  }

  async function identify(request, body) {
    const deviceToken = request.headers.get("x-device-token");
    if (deviceToken) {
      const device = await call("pet_device_auth", { p_token: deviceToken });
      return { userId: device.user_id, deviceId: device.device_id, importDecided: device.import_decided };
    }
    const auth = request.headers.get("authorization") || "";
    const jwt = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const userId = jwt ? await authenticateUser(jwt) : null;
    if (!userId) throw httpError(401, "Please sign in again.");
    return { userId, deviceId: null, importDecided: true };
  }

  function describe(snapshot, { forDevice }) {
    const at = now();
    const pet = snapshot?.pet;
    const out = {
      today: snapshot?.today ?? null,
      pet: pet ? { version: pet.version, name: pet.name, view: petView(pet.state, at) } : null,
    };
    if (forDevice && pet) {
      // What the extension stores locally as companionProfile / accessory.
      out.life = pet.state.life;
      out.accessory = pet.state.accessory;
    }
    if (!forDevice) {
      const partner = snapshot?.partner;
      out.display_name = snapshot?.display_name ?? null;
      out.partner = partner
        ? { display_name: partner.display_name, pet: partner.pet ? { name: partner.pet.name, view: petView(partner.pet.state, at) } : null }
        : null;
    }
    return out;
  }

  async function snapshot(userId) {
    const snap = await call("pet_get", { p_user_id: userId });
    if (!snap) throw httpError(409, "Join a couple space first.");
    return snap;
  }

  async function applyOne(who, action) {
    const problem = validateAction(action);
    if (problem) throw httpError(400, problem);
    for (let attempt = 0; attempt < 8; attempt++) {
      const snap = await snapshot(who.userId);
      if (!snap.pet) throw httpError(409, "Adopt Xiaobaobao on the Pet page first.", "NO_PET");
      const { state, result } = applyPetAction(snap.pet.state, action, { now: now(), today: snap.today });
      let commit;
      try {
        commit = await call("pet_commit", {
          p_user_id: who.userId, p_action_id: action.action_id, p_type: action.type,
          p_expected_version: snap.pet.version, p_state: state, p_result: result, p_device_id: who.deviceId,
        });
      } catch (error) {
        if (error.code === "40001") { await pause(5 + Math.random() * 20); continue; }
        throw error;
      }
      if (commit.status === "applied" || commit.status === "duplicate") {
        return { action_id: action.action_id, status: commit.status, version: commit.version, result: commit.result };
      }
      await pause(Math.min(80, 5 * 2 ** attempt) * Math.random());
    }
    throw httpError(503, "Xiaobaobao is busy, please try again.");
  }

  async function handle(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "POST") return json({ error: "Use POST." }, 405);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON." }, 400);
    }

    try {
      if (body.op === "pair") {
        if (typeof body.code !== "string") throw httpError(400, "Enter the pairing code.");
        const paired = await call("pet_pair", { p_code: body.code, p_device_name: String(body.device_name || "Chrome").slice(0, 60) });
        const snap = await snapshot(paired.user_id);
        return json({ device_id: paired.device_id, token: paired.token, needs_choice: true, ...describe(snap, { forDevice: true }) });
      }

      const who = await identify(request, body);
      const forDevice = Boolean(who.deviceId);

      switch (body.op) {
        case "state": {
          return json({ import_decided: who.importDecided, ...describe(await snapshot(who.userId), { forDevice }) });
        }
        case "adopt": {
          if (forDevice) throw httpError(400, "Adopt from the website.");
          await call("pet_create", { p_user_id: who.userId, p_state: newPetState(now()), p_source: "web" });
          return json(describe(await snapshot(who.userId), { forDevice }));
        }
        case "import": {
          if (!forDevice) throw httpError(400, "Imports come from the extension.");
          const choice = body.choice;
          if (!["imported", "start_fresh", "keep_cloud", "use_extension"].includes(choice)) throw httpError(400, "Choose an option.");
          const state = choice === "imported" || choice === "use_extension"
            ? stateFromExtensionProfile(body.profile, body.accessory, now())
            : newPetState(now());
          await call("pet_import_decide", {
            p_device_id: who.deviceId, p_choice: choice, p_state: state,
            p_expected_version: Number.isSafeInteger(body.expected_version) ? body.expected_version : null,
          });
          return json({ import_decided: true, ...describe(await snapshot(who.userId), { forDevice }) });
        }
        case "action": {
          if (forDevice && !who.importDecided) {
            throw httpError(409, "Choose which Xiaobaobao to keep first.", "CHOICE_REQUIRED");
          }
          const actions = Array.isArray(body.actions) ? body.actions : [body.action];
          if (!actions.length || actions.length > 50) throw httpError(400, "Send 1–50 actions.");
          const results = [];
          for (const action of actions) results.push(await applyOne(who, action));
          return json({ results, ...describe(await snapshot(who.userId), { forDevice }) });
        }
        case "unlink": {
          if (!forDevice) throw httpError(400, "Unlink devices from the Pet page.");
          await call("pet_unlink_device", { p_device_id: who.deviceId });
          return json({ unlinked: true });
        }
        default:
          throw httpError(400, "Unknown operation.");
      }
    } catch (error) {
      if (error.status) return json({ error: error.message, code: error.code }, error.status);
      log.error("pet-sync failed", error?.message);
      return json({ error: "Something went wrong. Your care will be retried." }, 500);
    }
  }

  return handle;
}

