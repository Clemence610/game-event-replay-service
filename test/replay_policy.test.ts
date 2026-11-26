import assert from "node:assert/strict";
import test from "node:test";
import { applyMissedDeliveries, emptyGameState } from "../src/game_event_replay.js";

test("replay applies each game transition once", () => {
  const state = emptyGameState();
  const history = {
    deliveries: [
      { id: "delivery-1", event: { type: "player_asset.created", player_id: "player-7", asset_id: "skin-4", sku: "NEON_SKIN" } },
      { id: "delivery-2", event: { type: "live_event.started", event_id: "raid-9", title: "Midnight Raid" } },
      { id: "delivery-3", event: { type: "moderation_queue.enqueued", case_id: "case-2", player_id: "player-7", reason: "asset-name" } },
    ],
  };

  assert.deepEqual(applyMissedDeliveries(history, state), { applied: 3, duplicates: 0 });
  assert.deepEqual(applyMissedDeliveries(history, state), { applied: 0, duplicates: 3 });
  assert.equal(state.playerAssets.get("skin-4")?.sku, "NEON_SKIN");
  assert.equal(state.liveEvents.get("raid-9")?.status, "live");
  assert.equal(state.moderationCases.get("case-2")?.status, "queued");
});

test("replay accepts the delivery history response shape", () => {
  const state = emptyGameState();

  assert.deepEqual(
    applyMissedDeliveries({ items: [], next_cursor: null, count: 0 }, state),
    { applied: 0, duplicates: 0 },
  );
});
