// Pure helpers for the Usage panel: no herdr imports, so node --test loads this file as is.

// Runs as `node -e COLLECT` where the agents run (WSL): reads each agent's own local record of its limits, no network.
export const COLLECT = `
const fs = require("fs"), path = require("path"), os = require("os");
const home = os.homedir();
const json = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };
const dirs = (p) => { try { return fs.readdirSync(p).sort().reverse(); } catch { return []; } };
const out = {};

// Claude: the cache the statusLine script (my-skills claude_statusline) rewrites while a Claude Code session runs.
const cache = path.join(os.tmpdir(), "claude", "statusline-usage-cache.json");
const cred = json(path.join(home, ".claude", ".credentials.json")), cfg = json(path.join(home, ".claude.json"));
out.claude = { at: mtime(cache), usage: json(cache), plan: cred?.claudeAiOauth?.subscriptionType ?? null, who: cfg?.oauthAccount?.emailAddress ?? null };

// Codex: the last rate_limits in the newest rollouts (sessions/YYYY/MM/DD/rollout-*.jsonl, names sort by time).
const sessions = path.join(home, ".codex", "sessions");
let codex = null, tried = 0;
search: for (const y of dirs(sessions)) for (const m of dirs(path.join(sessions, y))) for (const d of dirs(path.join(sessions, y, m))) {
  for (const f of dirs(path.join(sessions, y, m, d)).filter((f) => f.startsWith("rollout-"))) {
    if (++tried > 20) break search;
    const p = path.join(sessions, y, m, d, f);
    let text = "";
    try {
      const fd = fs.openSync(p, "r"), size = fs.fstatSync(fd).size, len = Math.min(size, 1 << 19), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd); text = buf.toString("utf8");
    } catch { continue; }
    const lines = text.split("\\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"rate_limits"')) continue;
      try {
        const e = JSON.parse(lines[i]), rl = e.payload?.rate_limits;
        if (rl?.primary || rl?.secondary) { codex = { at: Date.parse(e.timestamp) || mtime(p), limits: rl }; break search; }
      } catch {}
    }
  }
}
// Codex: or what LIVE last asked app-server, if newer than any rollout.
const live = json(path.join(os.tmpdir(), "codex", "usage-cache.json"));
if (live?.limits && !(codex?.at > live.at)) codex = live;
let claims = null;
try { claims = JSON.parse(Buffer.from(json(path.join(home, ".codex", "auth.json")).tokens.id_token.split(".")[1], "base64url").toString()); } catch {}
out.codex = { ...codex, plan: claims?.["https://api.openai.com/auth"]?.chatgpt_plan_type ?? null, who: claims?.email ?? null };

// agy: the \`agy usage --json\` output its statusLine script (my-skills agy_statusline) caches while agy runs.
const agy = path.join(os.tmpdir(), "agy", "statusline-usage-cache.json");
out.agy = { at: mtime(agy), usage: json(agy), who: json(path.join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token-unified"))?.id_token_email ?? null };
process.stdout.write(JSON.stringify(out));
`;

// Runs as `node -e LIVE` on Refresh, before COLLECT: asks agy and Codex for their limits now (network, ~8s)
// and writes them where COLLECT reads. Prints what failed, nothing when all went well.
export const LIVE = `
const fs = require("fs"), path = require("path"), os = require("os"), { spawn, execFile } = require("child_process");
const save = (dir, name, text) => {
  const d = path.join(os.tmpdir(), dir), f = path.join(d, name);
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(f + ".tmp", text); fs.renameSync(f + ".tmp", f);
};
const fail = [];
const agy = new Promise((done) => execFile("agy", ["usage", "--json"], { timeout: 20000 }, (e, out) => {
  try {
    if (e) throw e;
    const s = JSON.parse(out).status;
    if (s !== "SUCCESS") throw new Error("status " + s);
    save("agy", "statusline-usage-cache.json", out);
  } catch (e) { fail.push("agy: " + String(e.message).split("\\n")[0]); }
  done();
}));
const codex = new Promise((done) => {
  const p = spawn("codex", ["app-server"], { stdio: ["pipe", "pipe", "ignore"] });
  let over = false, buf = "";
  const stop = (err) => {
    if (over) return;
    over = true; clearTimeout(timer); p.kill();
    if (err) fail.push("codex: " + err);
    done();
  };
  const timer = setTimeout(() => stop("app-server timed out"), 20000);
  p.on("error", (e) => stop(e.message));
  p.on("close", () => stop("app-server exited"));
  p.stdin.on("error", () => {});
  const w = (x) => x && { used_percent: x.usedPercent, window_minutes: x.windowDurationMins, resets_at: x.resetsAt };
  p.stdout.on("data", (d) => {
    const lines = (buf + d).split("\\n");
    buf = lines.pop();
    for (const l of lines) {
      let m;
      try { m = JSON.parse(l); } catch { continue; }
      if (m.id !== 2) continue;
      const rl = m.result?.rateLimits;
      if (!rl) return stop(m.error?.message ?? "no rateLimits");
      save("codex", "usage-cache.json", JSON.stringify({ at: Date.now(), limits: { primary: w(rl.primary), secondary: w(rl.secondary) } }));
      return stop();
    }
  });
  p.stdin.write([
    { id: 1, method: "initialize", params: { clientInfo: { name: "herdr-agent-usage", version: "0" } } },
    { method: "initialized" },
    { id: 2, method: "account/rateLimits/read" },
  ].map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n").join(""));
});
Promise.all([agy, codex]).then(() => process.stdout.write(fail.join("; ")));
`;

const label = (minutes) => (minutes % 1440 === 0 ? `${minutes / 1440}d` : `${Math.round(minutes / 60)}h`);

// A window whose reset time has passed has rolled over: nothing used yet, next reset unknown.
const row = (key, pct, resets, now) => (resets != null && resets <= now ? { key, pct: 0, resets: null } : { key, pct: Math.max(0, Math.min(100, pct ?? 0)), resets });

// COLLECT's output → one account per agent (agy: per model group): { id, name, plan, who, source, at, rows: [{ key, pct, resets }] }.
// No data → no account.
export function accounts(raw, now) {
  const list = [];
  const c = raw?.claude;
  if (c?.usage) {
    const rows = [["five_hour", "5h"], ["seven_day", "7d"]].filter(([k]) => c.usage[k])
      .map(([k, key]) => row(key, c.usage[k].utilization, c.usage[k].resets_at ? Date.parse(c.usage[k].resets_at) : null, now));
    list.push({ id: "claude",name: "Claude", plan: c.plan, who: c.who, source: "statusLine cache", at: c.at, rows });
  }
  const x = raw?.codex;
  if (x?.limits) {
    const rows = [x.limits.primary, x.limits.secondary].filter(Boolean)
      .map((w) => row(label(w.window_minutes), w.used_percent, w.resets_at ? w.resets_at * 1000 : null, now));
    list.push({ id: "codex",name: "Codex", plan: x.plan, who: x.who, source: "codex rollout", at: x.at, rows });
  }
  const g = raw?.agy;
  for (const group of g?.usage?.command?.data?.groups ?? []) {
    const rows = (group.buckets ?? []).filter((b) => b.remaining_fraction != null)
      .map((b) => row(b.window === "weekly" ? "7d" : b.window ?? b.id, (1 - b.remaining_fraction) * 100, b.reset_time ? Date.parse(b.reset_time) : null, now))
      .sort((a, b) => a.key.localeCompare(b.key));
    if (rows.length) list.push({ id: `agy/${group.name}`,name: "Antigravity", plan: group.name, who: g.who, source: "agy statusLine cache", at: g.at, rows });
  }
  return list;
}

const SPAN = 30 * 60000; // burn rate looks back this far

// Samples for one window, oldest first. A drop in use means the window reset: start over.
export function track(samples, pct, now) {
  const last = samples[samples.length - 1];
  if (last && pct < last.pct) return [{ t: now, pct }];
  if (last && last.pct === pct && now - last.t < 60000) return samples;
  return [...samples, { t: now, pct }].filter((s) => now - s.t <= SPAN);
}

// ms until 100% at the recent burn rate, only when that comes before the reset; else null.
export function emptyIn(samples, resets, now) {
  const first = samples[0], last = samples[samples.length - 1];
  // Use comes in whole percents: a 1-point step is rounding, too coarse for a rate.
  // Under 10 minutes a burst (a session just starting) reads as a pace that empties the window.
  if (!first || last.t - first.t < 10 * 60000 || last.pct - first.pct < 2) return null;
  const eta = ((100 - last.pct) * (last.t - first.t)) / (last.pct - first.pct);
  return resets != null && now + eta >= resets ? null : eta;
}

export function duration(ms) {
  const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}

// % left → which theme color: ok (green), warn (yellow), low (red).
export const tone = (left) => (left >= 50 ? "ok" : left >= 20 ? "warn" : "low");
