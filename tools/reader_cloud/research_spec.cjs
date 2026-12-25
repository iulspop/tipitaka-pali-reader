module.exports = function spec(service) {
  const responses = Object.fromEntries(
    Object.entries({
      200: "Reader evidence",
      400: "Invalid selector or parameters",
      404: "Unresolved reference",
      409: "Ambiguous, stale selection or release changed",
      413: "Narrow the range or request fewer evidence layers. Use the text alternate for a single oversized row.",
      429: "Request limit",
      503: "Release unavailable",
    }).map(([code, description]) => [code, { description }]),
  );
  const query = (name) => ({ name, in: "query", schema: { type: "string" } });
  const paths = {};
  if (service?.research)
    paths["/api/v1/locate"] = {
      get: {
        description:
          "Search Dhp verses in source order, by q or exact dictionary lemma. Up to 50 results per revision-bound page.",
        parameters: ["q", "lemma", "lang", "marks", "cursor"].map(query),
        responses,
      },
    };
  for (const ext of ["json", "md"]) {
    for (const key of ["{key}", "vol/{key}", "chanting/{key}"]) {
      paths["/text/" + key + "/{language}." + ext] = {
        get: {
          summary: "Inclusive passage range",
          parameters: ["key", "language"]
            .map((name) => ({ ...query(name), in: "path", required: true }))
            .concat(
              ["from", "to", "before", "after", "script", "revision"].map(
                query,
              ),
            ),
          responses,
        },
      };
    }
    if (service?.research)
      paths["/api/v1/research" + (ext === "md" ? ".md" : "")] = {
        get: {
          description:
            "Use one of ref or url. At most 32 rows and 64 KiB. Follow evidence[0].next for a work. Include one level of gloss, story or repetition.",
          parameters: [
            "ref",
            "url",
            "include",
            "script",
            "lang",
            "revision",
            "cursor",
          ].map(query),
          responses,
        },
      };
  }
  if (service?.research)
    paths["/api/v1/verify"] = {
      post: {
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["quote"],
                oneOf: [{ required: ["url"] }, { required: ["ref"] }],
                properties: Object.fromEntries(
                  [
                    "quote",
                    "url",
                    "ref",
                    "script",
                    "lang",
                    "marks",
                    "revision",
                  ].map((k) => [k, { type: "string" }]),
                ),
              },
            },
          },
        },
        responses,
      },
    };
  return paths;
};
