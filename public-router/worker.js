const UPSTREAM = "https://shiftsroutes.griphilgaming.workers.dev";

const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    const target = new URL(incoming.pathname + incoming.search, UPSTREAM);
    const headers = new Headers(request.headers);

    // Do not forward hop-by-hop or origin-host headers to the upstream Worker.
    for (const name of HOP_BY_HOP) headers.delete(name);
    headers.delete("host");
    headers.delete("content-length");

    // Never trust a client-supplied origin credential. The bridge attaches
    // its own secret binding, which the upstream Worker validates.
    headers.delete("x-shiftsroute-origin-secret");
    const originSecret = env?.SHIFTSROUTE_ORIGIN_SECRET;
    if (typeof originSecret !== "string" || originSecret.length < 32) {
      return new Response(JSON.stringify({
        ok: false,
        error: "ShiftsRoute origin bridge is not configured",
      }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    headers.set("x-shiftsroute-origin-secret", originSecret);
    headers.set("x-forwarded-host", incoming.host);
    headers.set("x-forwarded-proto", incoming.protocol.slice(0, -1));

    const clientIp = request.headers.get("cf-connecting-ip");
    if (clientIp) headers.set("x-forwarded-for", clientIp);

    const init = {
      method: request.method,
      headers,
      redirect: "manual",
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
    }

    try {
      const upstreamResponse = await fetch(new Request(target, init));
      const responseHeaders = new Headers(upstreamResponse.headers);
      responseHeaders.set("x-shiftsroute-upstream", "shiftsroutes");
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders,
      });
    } catch (error) {
      console.error("shiftsRoute upstream request failed", error);
      return new Response(JSON.stringify({
        ok: false,
        error: "ShiftsRoute upstream is temporarily unavailable",
      }), {
        status: 502,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }
  },
};