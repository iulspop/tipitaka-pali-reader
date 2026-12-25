import {
  startRegistration,
  startAuthentication,
} from "@simplewebauthn/browser";
const button = document.querySelector("button")!;
const invite = location.pathname === "/join" ? location.hash.slice(1) : "";
const setup = location.pathname === "/setup";
if (invite) history.replaceState(null, "", "/join");
if (invite || setup) {
  document.getElementById("message")!.textContent =
    (invite ? "Accept your invitation. " : "") +
    "Create a passkey for " +
    location.hostname +
    ".";
  button.querySelector("span")!.textContent = "Create a passkey";
}
async function post(path: string, data: object) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error();
  return r.json();
}
button.onclick = async () => {
  const label = button.querySelector("span")!;
  const action = label.textContent;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  label.textContent = invite || setup ? "Creating passkey…" : "Signing in…";
  const alert = document.querySelector('[role="alert"]')!;
  alert.textContent = "";
  try {
    const { options, id, register } = await post(
      setup ? "/setup" : "/auth/start",
      { invite },
    );
    const response = register
      ? await startRegistration({ optionsJSON: options })
      : await startAuthentication({ optionsJSON: options });
    if ((await post("/auth/finish", { id, response })).ok) {
      // Reload the protected page so a shared investigation survives login.
      // Never carry enrollment tokens or setup URLs into the dashboard.
      if (location.pathname === "/" && location.hash.startsWith("#experience?"))
        location.reload();
      else location.replace("/");
    } else throw Error();
  } catch {
    alert.textContent = invite
      ? "Couldn’t register. Try again or request a new invitation."
      : setup
        ? "Already registered? Open the dashboard to sign in."
        : "Couldn’t sign in. Choose the passkey you saved for TPR Admin and try again.";
    label.textContent = action;
    button.removeAttribute("aria-busy");
    button.disabled = false;
  }
};
