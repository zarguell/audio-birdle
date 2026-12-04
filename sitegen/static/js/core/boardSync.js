/**
 * Durable Discord board reconciliation.
 *
 * The completed daily game in `audio-birdle-game` is the outbox: it is written
 * before the board request and survives a closed Activity. A result is only
 * marked `boardResultSent` after the Worker acknowledges it, so a lost response,
 * a dropped connection, or a page closed mid-post is replayed on the next
 * launch, reconnect, visibility change, or page hide.
 *
 * `/api/result` upserts by `(guild, date, mode, discord_id)` and edits the same
 * board message, so replaying an already-recorded result is safe.
 */
import {
  isActivity,
  postBoardResult,
  startBoardSession,
} from "./activity.js";
import { getDailyGame, getAllGames, gameKey, setDailyGame } from "./gameState.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 30_000;

/**
 * Match the Worker's `dateWithinOneDay` window. A date outside it is rejected
 * with 400, so it must not be retried forever.
 */
function dateWithinWindow(date, now = Date.now()) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    return false;
  }
  const [year, month, day] = date.split("-").map(Number);
  const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
  const todayNumber = Math.floor(now / DAY_MS);
  return Math.abs(dayNumber - todayNumber) <= 1;
}

function pendingGames(now = Date.now()) {
  return Object.values(getAllGames()).filter(
    (game) =>
      game?.completed &&
      !game.boardResultSent &&
      dateWithinWindow(game.date, now),
  );
}

function markBoardResultSent(game) {
  const key = gameKey(game.region, game.date, game.mode);
  const current = getDailyGame(key);
  if (!current?.completed || current.boardResultSent) {
    return;
  }
  setDailyGame(key, { ...current, boardResultSent: true });
}

async function syncOne(game, { keepalive = false } = {}) {
  if (!game?.completed || game.boardResultSent || !isActivity()) {
    return null;
  }

  const key = gameKey(game.region, game.date, game.mode);
  const current = getDailyGame(key) ?? game;
  if (
    !current.completed ||
    current.boardResultSent ||
    !dateWithinWindow(current.date)
  ) {
    return null;
  }

  const session = await startBoardSession({
    date: current.date,
    mode: current.mode,
    region: current.region,
  });
  if (!session || typeof session.messageId !== "string" || !session.messageId) {
    return null;
  }

  const payload = await postBoardResult(current, {
    messageId: session.messageId,
    keepalive,
  });
  if (payload) {
    markBoardResultSent(current);
  }
  return payload;
}

let chain = Promise.resolve();

/** Serialize board calls: the Activity module keeps one current session. */
function serialize(task) {
  const run = chain.then(task, task);
  chain = run.catch(() => {});
  return run;
}

/**
 * Send one completed daily game to its board. Resolves the Worker payload, or
 * `null` when it did not run or did not succeed. Never throws.
 */
export function syncBoardResult(game, options = {}) {
  return serialize(() => syncOne(game, options));
}

/**
 * Replay every completed game the Worker has not acknowledged. Safe to call on
 * every page load; it returns immediately outside an Activity.
 */
export async function reconcileBoardResults() {
  if (!isActivity()) {
    return 0;
  }

  let sent = 0;
  for (const game of pendingGames()) {
    const payload = await syncBoardResult(game);
    if (payload) {
      sent += 1;
    }
  }
  return sent;
}

/**
 * Last-gasp delivery. `keepalive` lets the request outlive the document when
 * the board session is already open; otherwise the game survives for the next
 * launch. Never awaited.
 */
export function flushBoardResultsOnHide() {
  if (!isActivity()) {
    return;
  }
  for (const game of pendingGames()) {
    void syncBoardResult(game, { keepalive: true });
  }
}

let initialized = false;

/** Install the retry triggers once, then reconcile immediately. */
export function initBoardSync() {
  if (initialized) {
    return;
  }
  initialized = true;

  globalThis.window?.addEventListener?.("online", () => {
    void reconcileBoardResults();
  });
  globalThis.window?.addEventListener?.("pagehide", flushBoardResultsOnHide);
  globalThis.document?.addEventListener?.("visibilitychange", () => {
    if (globalThis.document?.visibilityState === "visible") {
      void reconcileBoardResults();
    } else {
      flushBoardResultsOnHide();
    }
  });
  globalThis.window?.setInterval?.(() => {
    void reconcileBoardResults();
  }, RETRY_INTERVAL_MS);

  void reconcileBoardResults();
}
