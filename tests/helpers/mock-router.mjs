// Scriptable stand-in for the BetterFetch router (https://betterfetch.co/api/v1/*).
import http from "node:http";

/**
 * Responders are plain objects `{ status, body, headers, contentType }`,
 * `{ destroy: true }` to drop the connection (a network error for the client),
 * or functions `({ body, headers }) => responder`.
 * `respond(route, ...responders)` queues them; the last one repeats.
 */
export async function startMockRouter() {
  const routes = new Map();
  const requests = [];

  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    const route = `${req.method} ${(req.url || "/").split("?")[0]}`;
    requests.push({ route, headers: req.headers, body });

    const queue = routes.get(route);
    let responder = queue ? (queue.length > 1 ? queue.shift() : queue[0]) : undefined;
    if (typeof responder === "function") responder = await responder({ body, headers: req.headers });
    if (!responder) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ detail: "Not Found" }));
      return;
    }
    if (responder.destroy) {
      req.socket.destroy();
      return;
    }
    res.writeHead(responder.status ?? 200, {
      "content-type": responder.contentType ?? "application/json",
      ...(responder.headers ?? {}),
    });
    const payload = responder.body ?? {};
    res.end(typeof payload === "string" ? payload : JSON.stringify(payload));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    respond(route, ...responders) {
      routes.set(route, responders);
    },
    reset() {
      routes.clear();
      requests.length = 0;
    },
    requestsTo(route) {
      return requests.filter((r) => r.route === route);
    },
    close() {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
