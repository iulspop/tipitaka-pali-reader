// The issuer comes only from configuration. Never fetch a key URL from a token.
const unpack = (s) =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
const parse = (s) => JSON.parse(new TextDecoder().decode(unpack(s)));
export async function identity(request, env, lookup) {
  try {
    const issuer = env.ACCESS_ISSUER;
    if (
      !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
      !env.ACCESS_AUD ||
      new URL(request.url).origin !== "https://" + env.ADMIN_HOST
    )
      return null;
    const token = request.headers.get("Cf-Access-Jwt-Assertion") || "";
    const parts = token.split(".");
    if (parts.length !== 3 || token.length > 16000) return null;
    const header = parse(parts[0]),
      payload = parse(parts[1]),
      now = Date.now() / 1000;
    if (
      header.alg !== "RS256" ||
      typeof header.kid !== "string" ||
      !header.kid ||
      payload.type !== "app" ||
      typeof payload.sub !== "string" ||
      payload.iss !== issuer ||
      ![payload.aud].flat().includes(env.ACCESS_AUD) ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= now ||
      (payload.nbf != null &&
        (!Number.isFinite(payload.nbf) || payload.nbf > now))
    )
      return null;
    const keys = await fetch(issuer + "/cdn-cgi/access/certs", {
      cf: { cacheEverything: true, cacheTtl: 300 },
      redirect: "manual",
    });
    if (!keys.ok) return null;
    const jwk = (await keys.json()).keys.find(
      (k) => k.kid === header.kid && k.kty === "RSA",
    );
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    if (
      !(await crypto.subtle.verify(
        key.algorithm.name,
        key,
        unpack(parts[2]),
        new TextEncoder().encode(parts[0] + "." + parts[1]),
      ))
    )
      return null;
    const principals = JSON.parse(env.ACCESS_ROLES);
    // Access application tokens use an empty sub for service tokens.
    // Never promote a service client into an interactive role (or vice versa).
    const service = payload.sub === "";
    if (
      service &&
      (!Array.isArray(payload.aud) ||
        payload.aud.length !== 1 ||
        typeof payload.common_name !== "string" ||
        !payload.common_name ||
        payload.service_token_status === false ||
        (payload.service_token_id != null &&
          payload.service_token_id !== payload.common_name))
    )
      return null;
    if (
      !service &&
      (payload.service_token_status === true || payload.service_token_id)
    )
      return null;
    const subject = service
      ? "service:" + payload.common_name
      : "sub:" + payload.sub;
    if (!Object.hasOwn(principals, subject)) {
      if (service || !lookup || typeof payload.email !== "string") return null;
      return await lookup(subject, payload.email);
    }
    const role = principals[subject];
    if (
      service
        ? role !== "agent"
        : !["owner", "support", "analyst", "operator"].includes(role)
    )
      return null;
    // A valid assertion can expire during key lookup or a later report read.
    // Keep the verified deadline internal to the request.
    if (service) {
      const assertionExpires = Math.floor(payload.exp * 1000);
      if (!Number.isSafeInteger(assertionExpires) || assertionExpires <= Date.now())
        return null;
      return { role, subject, assertionExpires };
    }
    return { role, subject };
  } catch {
    return null;
  }
}
