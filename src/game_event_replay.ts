import { z } from "zod";
import { scheduler } from "node:timers/promises";
import type { InfraiClient } from "./infrai_client.js";

const eventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("player_asset.created"),
    player_id: z.string().min(1),
    asset_id: z.string().min(1),
    sku: z.string().min(1),
  }),
  z.object({
    type: z.literal("live_event.started"),
    event_id: z.string().min(1),
    title: z.string().min(1),
  }),
  z.object({
    type: z.literal("moderation_queue.enqueued"),
    case_id: z.string().min(1),
    player_id: z.string().min(1),
    reason: z.string().min(1),
  }),
]);

const deliverySchema = z.object({
  id: z.string().min(1),
  event: eventSchema,
});

const historySchema = z.union([
  z.array(deliverySchema),
  z.object({ items: z.array(deliverySchema) }).transform((value) => value.items),
  z.object({ deliveries: z.array(deliverySchema) }).transform((value) => value.deliveries),
]);

export const recoveryRequestSchema = z.object({
  webhook_id: z.string().min(1),
  dlq: z.object({
    queue: z.string().min(1),
    message_ids: z.array(z.string().min(1)).max(100),
    rate_per_second: z.number().positive().max(20),
  }),
});

export type RecoveryRequest = z.infer<typeof recoveryRequestSchema>;

export type GameState = {
  appliedDeliveryIds: Set<string>;
  playerAssets: Map<string, { playerId: string; sku: string }>;
  liveEvents: Map<string, { title: string; status: "live" }>;
  moderationCases: Map<string, { playerId: string; reason: string; status: "queued" }>;
};

export function emptyGameState(): GameState {
  return {
    appliedDeliveryIds: new Set(),
    playerAssets: new Map(),
    liveEvents: new Map(),
    moderationCases: new Map(),
  };
}

export function applyMissedDeliveries(rawHistory: unknown, state: GameState) {
  const deliveries = historySchema.parse(rawHistory);
  let applied = 0;
  let duplicates = 0;

  for (const delivery of deliveries) {
    if (state.appliedDeliveryIds.has(delivery.id)) {
      duplicates += 1;
      continue;
    }
    const event = delivery.event;
    if (event.type === "player_asset.created") {
      state.playerAssets.set(event.asset_id, { playerId: event.player_id, sku: event.sku });
    } else if (event.type === "live_event.started") {
      state.liveEvents.set(event.event_id, { title: event.title, status: "live" });
    } else {
      state.moderationCases.set(event.case_id, {
        playerId: event.player_id,
        reason: event.reason,
        status: "queued",
      });
    }
    state.appliedDeliveryIds.add(delivery.id);
    applied += 1;
  }

  return { applied, duplicates };
}

export async function recoverGameEvents(
  input: RecoveryRequest,
  infrai: InfraiClient,
  state: GameState,
  sleep: (milliseconds: number) => Promise<unknown> = (milliseconds) => scheduler.wait(milliseconds),
) {
  const history = await infrai.deliveryHistory(input.webhook_id);
  const replay = applyMissedDeliveries(history, state);
  const interval = 1_000 / input.dlq.rate_per_second;

  for (const [index, messageId] of input.dlq.message_ids.entries()) {
    await infrai.redrive(input.dlq.queue, messageId);
    if (index < input.dlq.message_ids.length - 1) await sleep(interval);
  }

  return {
    ...replay,
    redriven: input.dlq.message_ids.length,
    state: {
      player_assets: state.playerAssets.size,
      live_events: state.liveEvents.size,
      moderation_cases: state.moderationCases.size,
    },
  };
}
