import { createServer } from "node:http";
import { ZodError } from "zod";
import { emptyGameState, recoverGameEvents, recoveryRequestSchema } from "./game_event_replay.js";
import { InfraiError, infraiFromEnvironment } from "./infrai_client.js";

const state = emptyGameState();
const infrai = infraiFromEnvironment();

function send(response: import("node:http").ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  if (request.method !== "POST" || request.url !== "/recover") {
    send(response, 404, { error: "Route not found" });
    return;
  }

  try {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const input = recoveryRequestSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    send(response, 200, await recoverGameEvents(input, infrai, state));
  } catch (error) {
    if (error instanceof ZodError || error instanceof SyntaxError) {
      send(response, 400, { error: "Invalid recovery request" });
    } else if (error instanceof InfraiError && error.status < 500) {
      send(response, error.status, { error: error.message, code: error.code });
    } else {
      send(response, 502, { error: "Recovery request could not be completed" });
    }
  }
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`Game recovery service listening on http://localhost:${port}`));
