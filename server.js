const express = require("express");
const { execFile } = require("child_process");
const net = require("net");
const path = require("path");

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));

const recent = [
  { host: "shop-printer.club", status: "up", detail: "1 packet, 12 ms" },
  { host: "booth-cam.club", status: "down", detail: "no reply" }
];

// A host is a hostname or an IPv4/IPv6 literal: letters, digits, dot, hyphen,
// colon, underscore only. Rejecting everything else removes shell metacharacters
// (;, |, &, $, backticks, spaces, newlines), and refusing a leading "-" stops the
// value from being read by ping as an option.
function isValidHost(host) {
  return /^[A-Za-z0-9._:-]{1,253}$/.test(host) && !host.startsWith("-");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function page(error, result) {
  const rows = recent
    .map(
      (row) => `<tr><td>${escapeHtml(row.host)}</td><td>${escapeHtml(row.status)}</td><td>${escapeHtml(row.detail)}</td></tr>`
    )
    .join("");
  const card = result
    ? `<article class="card"><p class="status">${escapeHtml(result.status)}</p><h2>${escapeHtml(result.host)}</h2><pre>${escapeHtml(result.detail)}</pre></article>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Reach</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <div class="shell">
    <header class="top">
      <a class="brand" href="/"><span class="mark">Rh</span><span><strong>Reach</strong><em>Is the host up?</em></span></a>
    </header>
    <main>
      <section class="hero">
        <h1>One host. One reply.</h1>
        <p class="lede">Reach pings a club host and keeps the reply. No account.</p>
      </section>
      <form method="post" action="/" class="stack">
        <label><span>Host</span><input name="host" placeholder="shop-printer.club" required></label>
        <button type="submit">Check</button>
      </form>
      ${error ? `<p class="flash">${escapeHtml(error)}</p>` : ""}
      ${card}
      <h2 class="section">Recent checks</h2>
      <table>
        <thead><tr><th>Host</th><th>Status</th><th>Reply</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </main>
    <footer>Reach is unofficial. It only pings what you type.</footer>
  </div>
</body>
</html>`;
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/", (_req, res) => {
  res.type("html").send(page(null, null));
});

// Reachability check without ICMP privileges: try a short TCP connection to a
// couple of common ports. The host is passed to net.connect as a parameter, so
// (like execFile) there is no shell and nothing can be injected.
function tcpCheck(host, done) {
  const ports = [443, 80];
  let i = 0;
  const tryNext = () => {
    if (i >= ports.length) return done("down", "no reply (no TCP response on 443 or 80)");
    const port = ports[i++];
    const sock = net.connect({ host, port });
    let settled = false;
    const finish = (ok, msg) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      ok ? done("up", msg) : tryNext();
    };
    sock.setTimeout(2000);
    sock.on("connect", () => finish(true, `reachable — TCP port ${port} open`));
    sock.on("timeout", () => finish(false));
    sock.on("error", () => finish(false));
  };
  tryNext();
}

app.post("/", (req, res) => {
  const host = String(req.body.host || "").trim();
  if (!host) {
    return res.status(400).type("html").send(page("Host is required.", null));
  }
  if (!isValidHost(host)) {
    return res.status(400).type("html").send(page("Enter a valid hostname or IP address.", null));
  }

  let sent = false;
  const reply = (status, detail) => {
    if (sent) return;
    sent = true;
    res.type("html").send(page(null, { host, status, detail: String(detail).slice(0, 800) }));
  };

  // execFile runs ping directly with an argument array — no shell — so the host
  // is always a single literal argument and can never be a shell command. Where
  // the host cannot run ping (ICMP is often not permitted on cloud hosts), fall
  // back to the TCP check instead of failing.
  try {
    execFile("ping", ["-c", "1", "-W", "2", host], { timeout: 4000 }, (err, stdout, stderr) => {
      if (err && (err.code === "ENOENT" || err.code === "EPERM" || err.code === "EACCES")) {
        return tcpCheck(host, reply);
      }
      const detail = stdout || stderr || (err && err.message) || "no reply";
      reply(err ? "down" : "up", detail);
    });
  } catch (e) {
    // Some environments throw EPERM synchronously when ping cannot be spawned.
    tcpCheck(host, reply);
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () => {
  console.log(`Reach listening on ${port}`);
});