import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

class MemoryStorage {
  #data = new Map();

  getItem(key) {
    return this.#data.has(key) ? this.#data.get(key) : null;
  }

  setItem(key, value) {
    this.#data.set(key, String(value));
  }

  removeItem(key) {
    this.#data.delete(key);
  }

  clear() {
    this.#data.clear();
  }
}

const local = new MemoryStorage();
const session = new MemoryStorage();

globalThis.window = {
  localStorage: local,
  addEventListener() {},
  setInterval() {},
};
globalThis.sessionStorage = session;
Object.defineProperty(globalThis, "location", {
  configurable: true,
  value: {
    href: "https://1234.discordsays.com/",
    hostname: "1234.discordsays.com",
    search: "",
  },
});
globalThis.document = {
  querySelector: () => null,
  documentElement: { classList: { add() {} } },
  addEventListener() {},
  visibilityState: "visible",
};

session.setItem(
  "audio-birdle-activity-auth",
  JSON.stringify({
    user: { id: "1", username: "birder" },
    accessToken: "token",
    guildId: "g",
    channelId: "c",
    at: Date.now(),
  }),
);

const activity = await import("../../sitegen/static/js/core/activity.js");
const state = await import("../../sitegen/static/js/core/gameState.js");
const sync = await import("../../sitegen/static/js/core/boardSync.js");
const { getTodayString } = await import("../../sitegen/static/js/core/dates.js");

await activity.whenActivityReady();

const today = getTodayString();
let calls = [];
let resultStatus = 200;
let sessionCount = 0;

globalThis.fetch = async (url, options = {}) => {
  calls.push({ url, options });
  if (url === "/api/session") {
    sessionCount += 1;
    return new Response(
      JSON.stringify({ messageId: `m-${sessionCount}` }),
      { status: 200 },
    );
  }
  if (url === "/api/result") {
    return new Response(
      JSON.stringify(resultStatus === 200 ? { ok: true } : { error: "test" }),
      { status: resultStatus },
    );
  }
  throw new Error(`Unexpected request: ${url}`);
};

function completeGame(region, date, mode, guess) {
  const key = state.gameKey(region, date, mode);
  state.ensureDailyGame(region, date, mode);
  state.processGuess(key, {
    birdId: "amerob",
    textInput: "American Robin",
    timestamp: 1,
    ...guess,
  });
  return state.getDailyGame(key);
}

beforeEach(() => {
  calls = [];
  resultStatus = 200;
  state.resetAll();
});

afterEach(() => {
  resultStatus = 200;
});

test("a completed result posts once and is marked acknowledged", async () => {
  const game = completeGame("us", today, "normal", {
    correct: true,
    taxonomicScore: { order: true, family: true, genus: true, species: true },
  });

  assert.deepEqual(await sync.syncBoardResult(game), { ok: true });

  const result = calls.find((call) => call.url === "/api/result");
  assert.ok(result, "the result request was sent");
  const body = JSON.parse(result.options.body);
  assert.deepEqual(body, {
    guildId: "g",
    channelId: "c",
    date: today,
    mode: "normal",
    region: "us",
    won: true,
    maxGuesses: 4,
    guesses: [
      {
        correct: true,
        taxonomicScore: { order: true, family: true, genus: true },
      },
    ],
  });
  assert.equal(body.guesses[0].birdId, undefined);
  assert.equal(body.guesses[0].textInput, undefined);

  const key = state.gameKey("us", today, "normal");
  assert.equal(state.getDailyGame(key).boardResultSent, true);
  const persisted = JSON.parse(local.getItem("discord-1:audio-birdle-game"));
  assert.equal(persisted.state.dailyGames[key].boardResultSent, true);

  // A second call is a no-op; the outbox entry is gone.
  await sync.syncBoardResult(game);
  assert.equal(calls.filter((call) => call.url === "/api/result").length, 1);
});

test("a failed result stays local and reconciles on the next pass", async () => {
  const game = completeGame("ca", today, "normal", {
    correct: true,
    taxonomicScore: { order: true, family: true, genus: true },
  });
  const key = state.gameKey("ca", today, "normal");

  resultStatus = 500;
  assert.equal(await sync.syncBoardResult(game), null);
  assert.equal(state.getDailyGame(key).boardResultSent, false);

  resultStatus = 200;
  assert.equal(await sync.reconcileBoardResults(), 1);
  assert.equal(state.getDailyGame(key).boardResultSent, true);
  assert.equal(calls.filter((call) => call.url === "/api/result").length, 2);
  assert.equal(calls.filter((call) => call.url === "/api/session").length, 1);
});

test("normal and hard results use their own board sessions", async () => {
  completeGame("gb", today, "normal", {
    correct: true,
    taxonomicScore: { order: true, family: true, genus: true },
  });
  completeGame("gb", today, "hard", {
    correct: true,
    taxonomicScore: { order: true, family: true, genus: true },
  });

  assert.equal(await sync.reconcileBoardResults(), 2);

  const sessions = calls.filter((call) => call.url === "/api/session");
  const results = calls.filter((call) => call.url === "/api/result");
  assert.equal(sessions.length, 2);
  assert.equal(results.length, 2);
  assert.deepEqual(
    new Set(results.map((call) => JSON.parse(call.options.body).mode)),
    new Set(["normal", "hard"]),
  );
});

test("a closing Activity sends the result with keepalive", async () => {
  const game = completeGame("de", today, "normal", {
    correct: true,
    taxonomicScore: { order: true, family: true, genus: true },
  });

  assert.deepEqual(await sync.syncBoardResult(game, { keepalive: true }), {
    ok: true,
  });

  const result = calls.find((call) => call.url === "/api/result");
  assert.equal(result.options.keepalive, true);
});

test("outside an Activity nothing is queued or sent", async () => {
  const game = completeGame("mx", today, "normal", {
    correct: true,
    taxonomicScore: { order: true, family: true, genus: true },
  });

  const previous = globalThis.location;
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: {
      href: "https://audio-birdle.sechostlab.com/",
      hostname: "audio-birdle.sechostlab.com",
      search: "",
    },
  });
  try {
    assert.equal(await sync.syncBoardResult(game), null);
    assert.equal(await sync.reconcileBoardResults(), 0);
    assert.equal(calls.length, 0);
  } finally {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: previous,
    });
  }
});

test("results outside the Worker date window are not replayed", async () => {
  const game = completeGame("fr", "2020-01-01", "normal", {
    correct: true,
    taxonomicScore: { order: true, family: true, genus: true },
  });

  assert.equal(await sync.syncBoardResult(game), null);
  assert.equal(await sync.reconcileBoardResults(), 0);
  assert.equal(calls.length, 0);
});
