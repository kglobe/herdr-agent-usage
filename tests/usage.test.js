import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COLLECT, LIVE, accounts, track, emptyIn, duration, tone } from "../mods/agent-usage/usage.js";

const H = 3600000, NOW = Date.parse("2026-12-21T02:00:00Z");

test("accounts: claude cache and codex limits become rows; a passed reset rolls over", () => {
  const list = accounts({
    claude: { at: NOW, plan: "max", who: "a@x", usage: {
      five_hour: { utilization: 38, resets_at: "2026-12-21T04:00:00Z" },
      seven_day: { utilization: 90, resets_at: "2026-12-21T01:00:00Z" } } },
    codex: { at: NOW, plan: "plus", limits: {
      primary: { used_percent: 91, window_minutes: 300, resets_at: NOW / 1000 + 600 },
      secondary: { used_percent: 42, window_minutes: 10080, resets_at: null } } },
  }, NOW);
  assert.deepEqual(list.map((a) => a.id), ["claude", "codex"]);
  assert.deepEqual(list[0].rows, [{ key: "5h", pct: 38, resets: NOW + 2 * H }, { key: "7d", pct: 0, resets: null }]);
  assert.deepEqual(list[1].rows, [{ key: "5h", pct: 91, resets: NOW + 600000 }, { key: "7d", pct: 42, resets: null }]);
});

test("accounts: each agy model group is one account, 5h before 7d", () => {
  const list = accounts({ agy: { at: NOW, who: "g@x", usage: { command: { data: { groups: [
    { name: "Gemini Models", buckets: [
      { window: "weekly", remaining_fraction: 0.89, reset_time: "2026-12-26T22:00:00Z" },
      { window: "5h", remaining_fraction: 0.25, reset_time: "2026-12-21T03:00:00Z" }] },
    { name: "Claude and GPT models", buckets: [{ window: "weekly", remaining_fraction: 1 }, { window: "5h", remaining_fraction: 1 }] },
    { name: "Empty", buckets: [] }] } } } } }, NOW);
  assert.deepEqual(list.map((a) => [a.id, a.plan]), [
    ["agy/Gemini Models", "Gemini Models"], ["agy/Claude and GPT models", "Claude and GPT models"]]);
  assert.deepEqual(list[0].rows.map((r) => [r.key, Math.round(r.pct), r.resets]), [["5h", 75, NOW + H], ["7d", 11, Date.parse("2026-12-26T22:00:00Z")]]);
  assert.deepEqual(list[1].rows, [{ key: "5h", pct: 0, resets: null }, { key: "7d", pct: 0, resets: null }]);
});

test("accounts: missing or broken data gives no account", () => {
  assert.deepEqual(accounts({ claude: { at: null, usage: null }, codex: { plan: "plus" }, agy: { usage: { status: "ERROR" } } }, NOW), []);
  assert.deepEqual(accounts(null, NOW), []);
});

test("track: keeps 30 minutes, restarts when use drops (window reset)", () => {
  let s = [];
  s = track(s, 10, NOW);
  s = track(s, 10, NOW + 15000); // same value within a minute: no new sample
  assert.equal(s.length, 1);
  s = track(s, 20, NOW + 10 * 60000);
  s = track(s, 30, NOW + 35 * 60000);
  assert.deepEqual(s.map((x) => x.pct), [20, 30]);
  assert.deepEqual(track(s, 5, NOW + 36 * 60000), [{ t: NOW + 36 * 60000, pct: 5 }]);
});

test("emptyIn: projects the burn rate, only before the reset", () => {
  const s = [{ t: NOW - 10 * 60000, pct: 60 }, { t: NOW, pct: 80 }]; // 2%/min, 20% left
  assert.equal(emptyIn(s, NOW + H, NOW), 10 * 60000);
  assert.equal(emptyIn(s, NOW + 5 * 60000, NOW), null); // resets first
  assert.equal(emptyIn([s[1]], NOW + H, NOW), null); // one sample
  assert.equal(emptyIn([{ t: NOW - 10 * 60000, pct: 80 }, s[1]], NOW + H, NOW), null); // not climbing
  assert.equal(emptyIn([{ t: NOW - 4 * 60000, pct: 4 }, { t: NOW, pct: 5 }], NOW + 100 * H, NOW), null); // a 1% step is rounding, not a rate
  assert.equal(emptyIn([{ t: NOW - 3 * 60000, pct: 2 }, { t: NOW, pct: 4 }], NOW + 5 * H, NOW), null); // a 3-minute burst is not a pace
});

test("duration and tone", () => {
  assert.equal(duration(44 * 60000), "44m");
  assert.equal(duration(2 * H + 14 * 60000), "2h 14m");
  assert.equal(duration(4 * 24 * H + 6 * H), "4d 6h");
  assert.deepEqual([tone(62), tone(44), tone(18)], ["ok", "warn", "low"]);
});

test("COLLECT reads a fake home's codex rollout and auth", () => {
  const home = mkdtempSync(join(tmpdir(), "au-"));
  const day = join(home, ".codex/sessions/2026/12/21");
  mkdirSync(day, { recursive: true });
  const limits = { primary: { used_percent: 3, window_minutes: 300, resets_at: 1797822631 }, secondary: null };
  writeFileSync(join(day, "rollout-2026-12-21T09-00-00-a.jsonl"),
    JSON.stringify({ timestamp: "2026-12-21T01:00:00Z", payload: { type: "token_count", rate_limits: limits } }) + "\n" +
    JSON.stringify({ timestamp: "2026-12-21T01:00:05Z", payload: { type: "agent_message" } }) + "\n");
  writeFileSync(join(day, "rollout-2026-12-21T10-00-00-b.jsonl"), "{}\n"); // newer, no limits yet: skipped
  const claims = Buffer.from(JSON.stringify({ email: "w@x", "https://api.openai.com/auth": { chatgpt_plan_type: "plus" } })).toString("base64url");
  writeFileSync(join(home, ".codex/auth.json"), JSON.stringify({ tokens: { id_token: `h.${claims}.s` } }));
  const out = JSON.parse(execFileSync("node", ["-e", COLLECT], { env: { ...process.env, HOME: home, TMPDIR: home } }));
  assert.deepEqual(out.codex, { at: Date.parse("2026-12-21T01:00:00Z"), limits, plan: "plus", who: "w@x" });
  assert.equal(out.claude.usage, null);
  assert.equal(out.agy.usage, null);
});

// A fake home with stub agy and codex first on PATH; codex answers rateLimits/read like app-server does.
const stubs = (agyOut, codexReply) => {
  const home = mkdtempSync(join(tmpdir(), "au-")), bin = join(home, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "agy"), `#!/bin/sh\necho '${agyOut}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, "codex"), `#!/bin/sh\nwhile read l; do case "$l" in *'"id":2'*) echo '${codexReply}';; esac; done\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: home, TMPDIR: home, PATH: `${bin}:${process.env.PATH}` };
  return { home, env, live: () => execFileSync("node", ["-e", LIVE], { env }).toString() };
};

test("LIVE asks agy and codex, COLLECT then prefers the newer codex answer", () => {
  const agy = JSON.stringify({ status: "SUCCESS", command: { data: { groups: [] } } });
  const reply = JSON.stringify({ id: 2, result: { rateLimits: {
    primary: { usedPercent: 7, windowDurationMins: 300, resetsAt: 1797842322 }, secondary: null } } });
  const s = stubs(agy, reply);
  const before = Date.now();
  assert.equal(s.live(), "");
  assert.equal(readFileSync(join(s.home, "agy/statusline-usage-cache.json"), "utf8").trim(), agy);
  const out = JSON.parse(execFileSync("node", ["-e", COLLECT], { env: s.env }));
  assert.deepEqual(out.codex.limits, { primary: { used_percent: 7, window_minutes: 300, resets_at: 1797842322 }, secondary: null });
  assert.ok(out.codex.at >= before);
  assert.equal(out.agy.usage.status, "SUCCESS");
});

test("LIVE reports what failed and leaves no cache", () => {
  const s = stubs(JSON.stringify({ status: "ERROR" }), JSON.stringify({ id: 2, error: { message: "not logged in" } }));
  assert.equal(s.live().split("; ").sort().join("; "), "agy: status ERROR; codex: not logged in");
  const out = JSON.parse(execFileSync("node", ["-e", COLLECT], { env: s.env }));
  assert.equal(out.agy.usage, null);
  assert.equal(out.codex.limits, undefined);
});
