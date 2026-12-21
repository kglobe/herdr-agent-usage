// Usage: how much of each agent's 5h and weekly limit is left, from the agents' own local records (see COLLECT).

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, exec, checking, appHome, readTextFile } from "herdr";
import { COLLECT, LIVE, accounts, track, emptyIn, duration, tone } from "./usage.js";

const EVERY = 15000;
const LIVE_EVERY = 15 * 60000; // also ask agy and Codex themselves this often, so they update with no session open
const STALE = 30 * 60000; // a record this old is shown dimmed: no session has refreshed it
const QUIET = 5 * 60000; // younger records hide their "updated" line
// home-repo's home.json "machine" (read each time): the agents and their files live there (WSL).
const machine = async () => JSON.parse((await readTextFile(`${appHome()}/mods/home-repo/home.json`)) ?? "{}").machine ?? null;
const ago = (ms) => (ms < 60000 ? "just now" : `${duration(ms)} ago`);
const clock = (t) => new Date(t).toTimeString().slice(0, 5);
// Herdr's own program icons (full color, so image() not svg()), by account id before the "/".
const ICON = { claude: "icons/claude.svg", codex: "icons/codex.svg", agy: "icons/antigravity.svg" };

export default class AgentUsage extends View {
  init(_props, cx) {
    this.list = [];
    this.samples = {}; // "claude/5h" → [{ t, pct }]
    if (checking()) return;
    this.load(cx);
    cx.timer.every(EVERY, (cx) => this.load(cx, !(Date.now() - this.asked < LIVE_EVERY)));
  }

  // live (the Refresh button): ask agy and Codex now, instead of waiting for a running session to write their records.
  load(cx, live = false) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const m = await machine();
        let failed = "";
        if (live) {
          this.asked = Date.now();
          const l = await exec("node", ["-e", LIVE], { ...(m ? { on: m } : {}), timeout: 30000 });
          failed = l.code === 0 ? l.stdout.trim() : (l.stderr || l.stdout).split("\n")[0] || `node exited ${l.code}`;
        }
        const r = await exec("node", ["-e", COLLECT], { ...(m ? { on: m } : {}), timeout: 10000 });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).split("\n")[0] || `node exited ${r.code}`);
        const now = Date.now();
        this.list = accounts(JSON.parse(r.stdout), now);
        for (const a of this.list) for (const w of a.rows) {
          const k = `${a.id}/${w.key}`;
          this.samples[k] = track(this.samples[k] ?? [], w.pct, now);
        }
        this.updated = now;
        this.error = failed ? `Refresh: ${failed}` : null;
      } catch (e) { this.error = String(e?.message ?? e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  account(t, a, now) {
    const stale = a.at == null || now - a.at > STALE;
    const color = { ok: t.ansi2, warn: t.ansi3, low: t.ansi1 };
    const bar = (w) => {
      const left = 100 - Math.round(w.pct);
      // Runs out before the reset at the recent pace: the row turns red and says when, in place of the reset.
      const empty = stale ? null : emptyIn(this.samples[`${a.id}/${w.key}`] ?? [], w.resets, now);
      const alert = stale ? t.dim : empty != null ? t.ansi1 : color[tone(left)];
      return h_flex().gap(8).items_center()
        .child(div().w(20).flex_none().text_color(stale ? t.dim : t.muted).child(w.key))
        .child(div().flex_1().h(6).rounded(3).bg(t.border).child(div().h_full().rounded(3).bg(alert).w(`${left}%`)))
        .child(div().w(62).flex_none().text_right().text_color(alert).child(`${left}% left`))
        .child(div().w(92).flex_none().text_right().text_color(empty != null ? t.ansi1 : t.dim)
          .child(empty != null ? `empty ${duration(empty)}` : w.resets == null ? "" : `↻ ${duration(w.resets - now)}`));
    };
    const old = a.at == null ? null : now - a.at;
    return v_flex().gap(7).px(14).py(12).border_b(1).border_color(t.border)
      .child(h_flex().items_center().gap(6)
        .child(image(ICON[a.id.split("/")[0]]).w(16).h(16).flex_none().mr(2))
        .child(div().text_size(14).font_semibold().child(a.name))
        .when(Boolean(a.plan), (el) => el.child(div().text_color(t.muted).child(`· ${a.plan[0].toUpperCase()}${a.plan.slice(1)}`)))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(a.who ?? "")))
      .children(a.rows.map(bar))
      // A fresh record needs no line; an older one says how old, a stale one also where it comes from.
      .when(stale || old > QUIET, (el) => el.child(div().text_size(11.5).text_color(stale ? t.ansi3 : t.dim)
        .child(stale ? `stale ${old == null ? "" : `~${duration(old)} ago `}· ${a.source}` : `updated ${ago(old)}`)));
  }

  render(_cx) {
    const t = theme(), now = Date.now();
    return v_flex().id("agent-usage").size_full().min_h(0).bg(t.chrome ?? t.background).text_color(t.foreground).text_size(12.5)
      .child(h_flex().flex_none().px(12).h(44).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().text_size(14).font_semibold().child("Agent Usage")))
      .child(v_flex().id("au-list").flex_1().min_h(0).overflow_y_scrollbar()
        .when(Boolean(this.error), (el) => el.child(div().p(14).text_color(t.blocked).child(this.error)))
        .when(!this.list.length && !this.error, (el) => el.child(div().p(14).text_color(t.dim)
          .child(this.updated ? "還沒有用量紀錄：開一次 Claude Code、Codex 或 agy 就會有。" : "讀取中…")))
        .children(this.list.map((a) => this.account(t, a, now))))
      .child(h_flex().flex_none().px(14).h(40).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(11.5).text_color(t.dim).child(this.updated ? `Updated ${clock(this.updated)}` : ""))
        .child(div().id("au-refresh").px(10).h(26).flex().items_center().rounded(6).border(1).border_color(t.border).cursor_pointer()
          .text_size(12).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.load(cx, true)).child(this.loading ? "…" : "Refresh")));
  }
}
