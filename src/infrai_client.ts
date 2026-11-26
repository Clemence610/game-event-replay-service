import { scheduler } from "node:timers/promises";

const BASE_URL = "https://api.infrai.cc";

type InfraiEnvelope<T> = {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string; [key: string]: unknown };
  metadata?: unknown;
};

export class InfraiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(
    message: string,
    status: number,
    code: string,
    details: unknown,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class InfraiClient {
  private readonly apiKey: string;
  private readonly fetcher: typeof fetch;

  constructor(
    apiKey: string,
    fetcher: typeof fetch = fetch,
  ) {
    this.apiKey = apiKey;
    this.fetcher = fetcher;
  }

  async deliveryHistory(webhookId: string): Promise<unknown> {
    return this.request("GET", `/v1/account/webhooks/deliveries/${encodeURIComponent(webhookId)}`);
  }

  async redrive(queue: string, messageId: string): Promise<unknown> {
    return this.request("POST", `/v1/queue/dlq/redrive/${encodeURIComponent(queue)}`, {
      queue,
      message_id: messageId,
      idempotency_key: `game-recovery:${queue}:${messageId}`,
    });
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetcher(`${BASE_URL}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: "application/json",
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (cause) {
        if (attempt === 3) throw cause;
        await scheduler.wait(250 * 2 ** attempt);
        continue;
      }

      const envelope = (await response.json()) as InfraiEnvelope<T>;
      if (!envelope.ok) {
        if (response.status === 429 && attempt < 3) {
          const retryAfter = Number(response.headers.get("retry-after"));
          await scheduler.wait(Number.isFinite(retryAfter) ? retryAfter * 1_000 : 250 * 2 ** attempt);
          continue;
        }
        const code = envelope.error?.code ?? "INFRAI_REQUEST_REJECTED";
        throw new InfraiError(envelope.error?.message ?? code, response.status, code, envelope.error);
      }
      if (response.status >= 500) {
        throw new InfraiError("Infrai transport response", response.status, "INFRAI_TRANSPORT", envelope);
      }
      return envelope.data as T;
    }
    throw new Error("Retry sequence ended unexpectedly");
  }
}

export function infraiFromEnvironment(fetcher: typeof fetch = fetch): InfraiClient {
  const key = process.env.INFRAI_API_KEY;
  if (!key) throw new Error("INFRAI_API_KEY is required");
  return new InfraiClient(key, fetcher);
}
