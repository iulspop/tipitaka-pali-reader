// Trusted, versioned deployment history is supplied separately from client data.
// Only known client digests can enter the release dimension.
export function deployments(env) {
  let history = env.READER_DEPLOYMENTS ?? [];
  if (typeof history === "string") history = JSON.parse(history);
  if (!Array.isArray(history) || history.length > 256)
    throw Error("deployment history");
  let previous = 0;
  return history.map(({ build, at, rollback = false }) => {
    if (
      typeof build !== "string" ||
      !/^[a-f0-9]{16}$/.test(build) ||
      !Number.isSafeInteger(at) ||
      at <= previous ||
      typeof rollback !== "boolean"
    )
      throw Error("invalid deployment");
    previous = at;
    return { build, at, rollback };
  });
}
export function clientRelease(env, build, now) {
  const registered = deployments(env);
  if (!registered.length && !build && env.STAGE === "test")
    return env.RELEASE || "local";
  // During the brief interval between publishing the reader and recording
  // its deployment, intake may recognize one pre-verified artifact digest.
  // This never creates a publication event or changes the service release.
  const until = Number(env.READER_CANDIDATE_UNTIL);
  if (env.STAGE === "production" && typeof build === "string" &&
      /^[a-f0-9]{16}$/.test(build) && build === env.READER_CANDIDATE &&
      Number.isSafeInteger(until) && until > now && until - now <= 900000)
    return build;
  return registered.some((d) => d.build === build && d.at <= now)
    ? build
    : "unknown";
}
