// Operator-only client. Keep credentials out of the reader and command history.
import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const [action = "list", thread, id, path] = process.argv.slice(2);
const endpoint = new URL("/api/feedback", process.env.TPR_READER_ORIGIN);
if (
  endpoint.protocol !== "https:" &&
  !(
    endpoint.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(endpoint.hostname)
  )
)
  throw Error("Use HTTPS or localhost");
if (!process.env.INBOX_SECRET) throw Error("Set INBOX_SECRET");
async function request(input) {
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.INBOX_SECRET,
    },
    body: JSON.stringify(input),
  });
  if (!response.ok)
    throw Error("Inbox request failed (" + response.status + ")");
  return response.json();
}
if (action === "list") {
  const rows = [];
  let cursor;
  do {
    const page = await request({ action, cursor });
    rows.push(...page.threads);
    cursor = page.cursor;
  } while (cursor);
  console.log(
    JSON.stringify(
      rows.sort((a, b) => b.updated.localeCompare(a.updated)),
      null,
      2,
    ),
  );
} else if (action === "read" && thread) {
  console.log(
    JSON.stringify((await request({ action, thread })).messages, null, 2),
  );
} else if (action === "reply" && thread) {
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const part of process.stdin) text += part;
  if (!text.trim()) throw Error("Provide the reply on stdin");
  const key = id || randomUUID();
  console.error("Reply ID", key);
  await request({ action: "send", thread, id: key, text });
  console.log("Sent");
} else if (action === "media" && thread && id && path) {
  const { data } = await request({ action, thread, id });
  await writeFile(path, Buffer.from(data, "base64"), {
    flag: "wx",
    mode: 0o600,
  });
} else
  throw Error(
    "Use list, read THREAD, reply THREAD [RETRY_ID] or media THREAD MESSAGE_ID NEW_FILE",
  );
