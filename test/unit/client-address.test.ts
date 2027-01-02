import { afterEach, describe, expect, test } from "bun:test";
import { isIP } from "node:net";

import type { BaseApp } from "astro/app";

import {
  applyForwardedOrigin,
  applyImageEndpointOrigin,
  applyTrustedHost,
  createAppHandler,
  defaultServerPort,
  markImageRequest,
  redirectsImageSourceAway,
  resolveClientAddress,
} from "../../src/serve-app.ts";
import type { Options } from "../../src/types.ts";

describe("trusted proxies", () => {
  test("ignores forged forwarding headers from an untrusted peer", () => {
    const request = new Request("https://example.com", {
      headers: { "x-forwarded-for": "203.0.113.1" },
    });
    expect(resolveClientAddress(request, "198.51.100.1", [])).toBe(
      "198.51.100.1",
    );
  });

  test.each([
    ["a forged client", "203.0.113.1"],
    ["a trusted proxy as the last hop", "203.0.113.1, 10.0.0.1"],
  ])("ignores %s from a peer outside the list", (_, forwarded) => {
    const request = new Request("https://example.com", {
      headers: { "x-forwarded-for": forwarded },
    });
    expect(resolveClientAddress(request, "198.51.100.1", ["10.0.0.1"])).toBe(
      "198.51.100.1",
    );
  });

  test("selects the last untrusted hop behind a trusted proxy chain", () => {
    const request = new Request("https://example.com", {
      headers: {
        "x-forwarded-for": "192.0.2.99, 203.0.113.8, 10.0.0.2",
      },
    });
    expect(
      resolveClientAddress(request, "10.0.0.1", ["10.0.0.1", "10.0.0.2"]),
    ).toBe("203.0.113.8");
  });

  const proxies = ["10.0.0.1", "10.0.0.2", "fd00::2"];

  test.each([
    ["an invalid entry further left", "x, 203.0.113.8", "203.0.113.8"],
    ["an empty entry further left", ", 203.0.113.8", "203.0.113.8"],
    [
      "several trusted hops",
      "x, 203.0.113.8, fd00::2, 10.0.0.2",
      "203.0.113.8",
    ],
    ["an IPv6 client", "x, 2001:db8::8, fd00::2", "2001:db8::8"],
    ["an invalid last entry", "203.0.113.8, x", "10.0.0.1"],
    ["an empty last entry", "203.0.113.8,", "10.0.0.1"],
    [
      "an invalid entry before a trusted hop",
      "203.0.113.8, x, 10.0.0.2",
      "10.0.0.1",
    ],
    [
      "an empty entry before a trusted hop",
      "203.0.113.8, , 10.0.0.2",
      "10.0.0.1",
    ],
    ["only trusted entries", "10.0.0.2, fd00::2, 10.0.0.1", "10.0.0.1"],
    ["an empty header", "", "10.0.0.1"],
  ])("resolves the client address with %s", (_, forwarded, expected) => {
    const request = new Request("https://example.com", {
      headers: { "x-forwarded-for": forwarded },
    });
    expect(resolveClientAddress(request, "10.0.0.1", proxies)).toBe(expected);
  });

  // A server that listens on `::` sees IPv4 peers as `::ffff:a.b.c.d`.
  test.each([
    ["an IPv4-mapped peer", "::ffff:10.0.1.5", "10.0.1.5"],
    ["a mapped entry for an IPv4 peer", "10.0.1.5", "::ffff:10.0.1.5"],
    ["a mapped entry in hexadecimal", "10.0.1.5", "::FFFF:0A00:0105"],
    ["a mapped entry in full", "::ffff:10.0.1.5", "0:0:0:0:0:ffff:a00:105"],
    ["an uppercase IPv6 entry", "fd00::2", "FD00::2"],
    ["an uncompressed IPv6 entry", "fd00::2", "fd00:0:0:0:0:0:0:0002"],
    // Bun's URL parser rejects `::` with four groups and a dotted ending.
    ["a dotted ending", "fd00:1:2:3::a00:105", "fd00:1:2:3::10.0.1.5"],
    ["a dotted peer", "fd00:1:2:3::10.0.1.5", "fd00:1:2:3::a00:105"],
    ["an address with a zone", "fe80::1%eth0", "fe80::1%eth0"],
  ])("trusts %s", (_, address, listed) => {
    const resolve = (
      forwarded: string,
      peer: string,
      listedProxies: string[],
    ) =>
      resolveClientAddress(
        new Request("https://example.com", {
          headers: { "x-forwarded-for": forwarded },
        }),
        peer,
        listedProxies,
      );
    expect(resolve("203.0.113.9", address, [listed])).toBe("203.0.113.9");
    expect(
      resolve(`203.0.113.9, ${address}`, "192.0.2.1", ["192.0.2.1", listed]),
    ).toBe("203.0.113.9");
  });

  test.each([
    ["another mapped address", "::ffff:10.0.1.6", "10.0.1.5"],
    ["an IPv4-compatible address", "::10.0.1.5", "10.0.1.5"],
    ["an IPv4-translated address", "::ffff:0:10.0.1.5", "10.0.1.5"],
    ["a NAT64 address", "64:ff9b::10.0.1.5", "10.0.1.5"],
    ["a mapped address with a zone", "::ffff:10.0.1.5%eth0", "10.0.1.5"],
    ["the same address in another zone", "fe80::1%eth1", "fe80::1%eth0"],
    ["a zone when none is listed", "fe80::1%eth0", "fe80::1"],
  ])("does not trust %s", (_, address, listed) => {
    const request = new Request("https://example.com", {
      headers: { "x-forwarded-for": `203.0.113.9, ${address}` },
    });
    expect(resolveClientAddress(request, address, [listed])).toBe(address);
    expect(
      resolveClientAddress(request, "192.0.2.1", ["192.0.2.1", listed]),
    ).toBe(address);
  });

  test("accepts every valid address in the list and the header", () => {
    const groups = ["1", "2", "3", "4", "5", "6"];
    const dotted = [`${groups.join(":")}:10.0.1.5`];
    for (let left = 0; left <= 5; left += 1) {
      for (let right = 0; left + right <= 5; right += 1) {
        const tail = [...groups.slice(0, right), "10.0.1.5"].join(":");
        dotted.push(`${groups.slice(0, left).join(":")}::${tail}`);
      }
    }
    for (const address of dotted) {
      expect(isIP(address)).toBe(6);
      const request = new Request("https://example.com", {
        headers: { "x-forwarded-for": address },
      });
      const hex = address.replace("10.0.1.5", "a00:105");
      expect(resolveClientAddress(request, "192.0.2.1", ["192.0.2.1"])).toBe(
        address,
      );
      expect(resolveClientAddress(request, "192.0.2.1", [address])).toBe(
        "192.0.2.1",
      );
      expect(
        resolveClientAddress(request, "192.0.2.1", ["192.0.2.1", hex]),
      ).toBe("192.0.2.1");
    }
  });

  test("reports addresses as they were received", () => {
    const request = new Request("https://example.com", {
      headers: { "x-forwarded-for": "::ffff:203.0.113.9" },
    });
    expect(resolveClientAddress(request, "::ffff:192.0.2.1", [])).toBe(
      "::ffff:192.0.2.1",
    );
    expect(resolveClientAddress(request, "::ffff:10.0.1.5", ["10.0.1.5"])).toBe(
      "::ffff:203.0.113.9",
    );
  });

  test("falls back to the peer when the forwarding chain is malformed", () => {
    const request = new Request("https://example.com", {
      headers: { "x-forwarded-for": "not-an-ip" },
    });
    expect(resolveClientAddress(request, "10.0.0.1", ["10.0.0.1"])).toBe(
      "10.0.0.1",
    );
  });
});

describe("forwarded origin", () => {
  test("upgrades the request scheme from X-Forwarded-Proto", () => {
    const request = new Request("http://cringe-o-meter.com/_image", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(applyForwardedOrigin(request).url).toBe(
      "https://cringe-o-meter.com/_image",
    );
  });

  test("applies proto without a trusted proxy allowlist", () => {
    const request = new Request(
      "http://cringe-o-meter.com/_image?href=%2F_astro%2Flogo.png",
      { headers: { "x-forwarded-proto": "https" } },
    );
    expect(applyForwardedOrigin(request).url).toBe(
      "https://cringe-o-meter.com/_image?href=%2F_astro%2Flogo.png",
    );
  });

  test("uses the first hop and ignores X-Forwarded-Host", () => {
    const request = new Request("http://cringe-o-meter.com/_image", {
      headers: {
        "x-forwarded-proto": "https, http",
        "x-forwarded-host": "evil.example",
      },
    });
    expect(applyForwardedOrigin(request).url).toBe(
      "https://cringe-o-meter.com/_image",
    );
  });

  test("leaves the request unchanged without a valid forwarded protocol", () => {
    const request = new Request("http://cringe-o-meter.com/_image", {
      headers: { "x-forwarded-proto": "ftp" },
    });
    expect(applyForwardedOrigin(request)).toBe(request);
  });

  test("preserves the request body after rewriting the scheme", async () => {
    const request = new Request("http://cringe-o-meter.com/api/echo", {
      method: "POST",
      headers: { "x-forwarded-proto": "https" },
      body: "request body",
    });
    const incoming = applyForwardedOrigin(request);
    expect(incoming.url).toBe("https://cringe-o-meter.com/api/echo");
    expect(await incoming.text()).toBe("request body");
  });
});

describe("image endpoint origin", () => {
  const imageRequest = (url: string) =>
    new Request(url, {
      headers: {
        cookie: "session=1",
        "x-forwarded-host": "example.com",
        "x-forwarded-proto": "https",
      },
    });
  const server = new URL("http://evil.example:9999/");

  test("loads sources from this server when the Host is not trusted", () => {
    const result = applyImageEndpointOrigin(
      imageRequest("https://evil.example:9999/_image?href=%2Fa.png&w=1"),
      server,
      "0.0.0.0",
      4321,
      false,
    );
    // The listening protocol and address, not X-Forwarded-Proto or Host.
    expect(result.url).toBe("http://127.0.0.1:4321/_image?href=%2Fa.png&w=1");
    expect(result.headers.get("cookie")).toBe("session=1");
    // Astro must not re-apply forwarded origin headers to the rewritten URL.
    expect(result.headers.get("x-forwarded-host")).toBeNull();
    expect(result.headers.get("x-forwarded-proto")).toBeNull();
  });

  test("keeps a Host listed in security.allowedDomains", () => {
    const request = imageRequest("https://example.com/_image?href=%2Fa.png");
    expect(
      applyImageEndpointOrigin(request, server, "0.0.0.0", 4321, true),
    ).toBe(request);
  });

  test("maps listening hosts to addresses the server can reach", () => {
    const origin = (host: string | boolean) =>
      new URL(
        applyImageEndpointOrigin(
          imageRequest("http://evil.example/_image"),
          server,
          host,
          8080,
          false,
        ).url,
      ).host;
    expect(origin(false)).toBe("localhost:8080");
    expect(origin(true)).toBe("127.0.0.1:8080");
    expect(origin("::")).toBe("[::1]:8080");
    expect(origin("10.0.0.5")).toBe("10.0.0.5:8080");
    expect(origin("fd00::5")).toBe("[fd00::5]:8080");
  });
});

describe("Host validation", () => {
  test("replaces every Host when it is not trusted", () => {
    const result = applyTrustedHost(
      new Request("https://example.com/"),
      false,
      8080,
    );
    expect(result.url).toBe("https://localhost:8080/");
  });

  test("keeps a trusted Host", () => {
    const request = new Request("https://example.com/path?q=1");
    expect(applyTrustedHost(request, true, 8080)).toBe(request);
  });

  test("keeps the request when replacing an untrusted Host", () => {
    const request = new Request("https://evil.example:9999/path?q=1", {
      method: "POST",
      body: "body",
    });
    const result = applyTrustedHost(request, false, 8080);
    expect(result.url).toBe("https://localhost:8080/path?q=1");
    expect(result.method).toBe("POST");
  });

  test("still tells the app that the visitor left", () => {
    const visitor = new AbortController();
    const { signal } = applyTrustedHost(
      new Request("https://evil.example/", { signal: visitor.signal }),
      false,
      8080,
    );
    visitor.abort();
    expect(signal.aborted).toBe(true);
  });
});

describe("default server port", () => {
  const original = process.env.PORT;
  afterEach(() => {
    if (original === undefined) delete process.env.PORT;
    else process.env.PORT = original;
  });

  test("prefers PORT, which the server listens on, over server.port", () => {
    process.env.PORT = "4578";
    expect(defaultServerPort(4321)).toBe(4578);
  });

  test("falls back to server.port without a usable PORT", () => {
    for (const value of [undefined, "", "0", "abc", "70000"]) {
      if (value === undefined) delete process.env.PORT;
      else process.env.PORT = value;
      expect(defaultServerPort(4321)).toBe(4321);
    }
  });
});

describe("image endpoint requests", () => {
  const url = "http://localhost:4321/_image?href=%2Fa.png";

  test("carry the resolved client address instead of the client's header", () => {
    const request = new Request(url, {
      headers: { cookie: "a=1", "x-forwarded-for": "203.0.113.9" },
    });
    const marked = markImageRequest(request, "198.51.100.1");
    expect(marked.url).toBe(url);
    expect(marked.headers.get("x-forwarded-for")).toBe("198.51.100.1");
    expect(marked.headers.get("cookie")).toBe("a=1");
    expect(request.headers.get("x-forwarded-for")).toBe("203.0.113.9");
  });

  test("carry no address when it is unknown", () => {
    const request = new Request(url, {
      headers: { "x-forwarded-for": "203.0.113.9" },
    });
    expect(
      markImageRequest(request, undefined).headers.has("x-forwarded-for"),
    ).toBe(false);
  });

  test("may not be redirected to another site", () => {
    const siteUrl = new URL("http://127.0.0.1:4321/avatar.png");
    const request = markImageRequest(new Request(siteUrl), undefined);
    const redirects = (location: string, status = 302, from = request) =>
      redirectsImageSourceAway(
        from,
        new Response(null, { status, headers: { location } }),
        siteUrl,
      );
    expect(redirects("https://images.example.com/a.png")).toBe(true);
    expect(redirects("//images.example.com/a.png", 308)).toBe(true);
    expect(redirects("http://127.0.0.1:9999/a.png")).toBe(true);
    expect(redirects("/a.png")).toBe(false);
    expect(redirects("http://")).toBe(false);
    expect(redirects("https://images.example.com/a.png", 201)).toBe(false);
    // Other requests are redirected as before.
    expect(
      redirects("https://images.example.com/a.png", 302, new Request(siteUrl)),
    ).toBe(false);
  });

  test.each([
    ["https://example.com/moved.png", "/_image", 302],
    ["http:other.example/moved.png", "/_image", 400],
    ["https://other.example/moved.png", "/_image", 400],
    // The adapter's own endpoint never requests a source from the site.
    ["https://other.example/moved.png", undefined, 302],
  ])(
    "behind an HTTPS proxy, a source redirected to %s with endpoint route %s gets %i",
    async (location, imageEndpointRoute, status) => {
      const logged: string[] = [];
      const handle = createAppHandler(
        {
          adapterLogger: { warn: (message: string) => logged.push(message) },
          getAllowedDomains: () => [{ hostname: "example.com" }],
          match: () => ({ type: "endpoint", route: "/avatar.png" }),
          render: async () =>
            new Response(null, { status: 302, headers: { location } }),
        } as unknown as BaseApp,
        {
          client: "../client",
          host: "127.0.0.1",
          ...(imageEndpointRoute ? { imageEndpointRoute } : {}),
          port: 4321,
          server: "src",
          trustedProxies: new Array<string>(),
        } as Options,
      );
      const source = new Request("http://example.com/avatar.png", {
        headers: { "x-forwarded-proto": "https" },
      });
      const response = await handle(markImageRequest(source, undefined));
      expect(response.status).toBe(status);
      expect(logged).toHaveLength(status === 400 ? 1 : 0);
    },
  );

  test("are refused when an image endpoint sent them", async () => {
    const rendered: Request[] = [];
    const handle = createAppHandler(
      {
        getAllowedDomains: () => undefined,
        match: () => ({ type: "endpoint", route: "/_image" }),
        async render(request: Request) {
          rendered.push(request);
          return new Response("image");
        },
      } as unknown as BaseApp,
      {
        client: "../client",
        host: "127.0.0.1",
        imageEndpointRoute: "/_image",
        port: 4321,
        server: "src",
        trustedProxies: new Array<string>(),
      } as Options,
    );
    const first = await handle(new Request(url), {
      clientAddress: "198.51.100.1",
    });
    expect(first.status).toBe(200);
    const sent = rendered[0]!;
    expect(sent.headers.get("x-forwarded-for")).toBe("198.51.100.1");

    // The generic endpoint passes those headers on to its own request.
    const second = await handle(new Request(url, { headers: sent.headers }));
    expect(second.status).toBe(400);
    expect(second.headers.get("cache-control")).toBe("no-store");
    expect(rendered).toHaveLength(1);
  });
});
