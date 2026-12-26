import { buildApp } from "./app.ts";

// Loopback only: nothing else on the network can reach this API.
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 3000);

const app = buildApp({ logger: true });
await app.listen({ host, port });
