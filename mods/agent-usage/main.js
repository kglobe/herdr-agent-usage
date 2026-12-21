// Usage: how much of each agent's 5h and weekly limit is left, from the agents' own local records (see COLLECT).

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, theme, exec, checking, appHome, readTextFile } from "herdr";
import { COLLECT, accounts, track, emptyIn, duration, tone } from "./usage.js";

const EVERY = 15000;
const STALE = 30 * 60000; // a record this old is shown dimmed: no session has refreshed it
// home-repo's home.json "machine" (read each time): the agents and their files live there (WSL).
const machine = async () => JSON.parse((await readTextFile(`${appHome()}/mods/home-repo/home.json`)) ?? "{}").machine ?? null;
const ago = (ms) => (ms < 60000 ? "just now" : `${duration(ms)} ago`);
const clock = (t) => new Date(t).toTimeString().slice(0, 5);

export default class AgentUsage extends View {
  init(_props, cx) {
    this.list = [];
    this.samples = {}; // "claude/5h" → [{ t, pct }]
    this.open = false; // false: All, true: only agents with an open pane
    if (checking()) return;
    this.load(cx);
    cx.timer.every(EVERY, (cx) => this.load(cx));
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const m = await machine();
        const r = await exec("node", ["-e", COLLECT], { ...(m ? { on: m } : {}), timeout: 10000 });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).split("\n")[0] || `node exited ${r.code}`);
        const now = Date.now();
        this.list = accounts(JSON.parse(r.stdout), now);
        for (const a of this.list) for (const w of a.rows) {
          const k = `${a.id}/${w.key}`;
          this.samples[k] = track(this.samples[k] ?? [], w.pct, now);
        }
        this.updated = now;
        this.error = null;
      } catch (e) { this.error = String(e?.message ?? e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  account(t, a, now) {
    const stale = a.at == null || now - a.at > STALE;
    const color = { ok: t.ansi2, warn: t.ansi3, low: t.ansi1 };
    const bar = (w) => {
      const left = 100 - Math.round(w.pct), c = stale ? t.dim : color[tone(left)];
      return h_flex().gap(10).items_center()
        .child(div().w(20).flex_none().text_color(stale ? t.dim : t.muted).child(w.key))
        .child(div().flex_1().h(6).rounded(3).bg(t.border).child(div().h_full().rounded(3).bg(c).w(`${left}%`)))
        .child(div().w(62).flex_none().text_right().text_color(c).child(`${left}% left`))
        .child(div().w(54).flex_none().text_right().text_color(t.dim).child(w.resets == null ? "" : duration(w.resets - now)));
    };
    const warns = stale ? [] : a.rows.map((w) => emptyIn(this.samples[`${a.id}/${w.key}`] ?? [], w.resets, now)).filter((x) => x != null);
    return v_flex().gap(7).px(14).py(12).border_b(1).border_color(t.border)
      .child(h_flex().items_center().gap(6)
        .child(div().text_size(14).font_semibold().child(a.name))
        .when(Boolean(a.plan), (el) => el.child(div().text_color(t.muted).child(`· ${a.plan[0].toUpperCase()}${a.plan.slice(1)}`)))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(a.who ?? "")))
      .children(a.rows.map(bar))
      .when(warns.length > 0, (el) => el.child(div().pl(30).text_color(t.ansi1).child(`⚠ empty in ~${duration(Math.min(...warns))}`)))
      .child(div().text_size(11.5).text_color(stale ? t.ansi3 : t.dim)
        .child(stale ? `stale ${a.at == null ? "" : `~${duration(now - a.at)} ago `}· ${a.source}` : `${a.source} · updated ${ago(now - a.at)}`));
  }

  render(_cx) {
    const t = theme(), now = Date.now();
    const running = agents().map((a) => a.app ?? "");
    const shown = this.open ? this.list.filter((a) => running.some((app) => app.includes(a.id))) : this.list;
    const seg = (on, label, open) => div().id(`au-${label}`).px(6).h(20).flex().items_center().rounded(5).cursor_pointer()
      .text_size(11.5).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.open = open; cx.notify(); }).child(label);
    return v_flex().id("agent-usage").size_full().min_h(0).bg(t.chrome ?? t.background).text_color(t.foreground).text_size(12.5)
      .child(h_flex().flex_none().px(12).h(44).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().text_size(14).font_semibold().child("Agent Usage"))
        .child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).border(1).border_color(t.border).text_size(11).text_color(t.muted)
          .child(`${this.list.length} accounts`))
        .child(div().flex_1())
        .child(h_flex().flex_none().p(2).gap(2).rounded(7).border(1).border_color(t.border)
          .child(seg(this.open, "Open panes", true)).child(seg(!this.open, "All", false))))
      .child(v_flex().id("au-list").flex_1().min_h(0).overflow_y_scrollbar()
        .when(Boolean(this.error), (el) => el.child(div().p(14).text_color(t.blocked).child(this.error)))
        .when(!shown.length && !this.error, (el) => el.child(div().p(14).text_color(t.dim)
          .child(this.open ? "沒有開著的 Claude 或 Codex。" : this.updated ? "還沒有用量紀錄：開一次 Claude Code 或 Codex 就會有。" : "讀取中…")))
        .children(shown.map((a) => this.account(t, a, now))))
      .child(h_flex().flex_none().px(14).h(40).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(11.5).text_color(t.dim).child(this.updated ? `Updated ${clock(this.updated)} · every ${EVERY / 1000}s` : ""))
        .child(div().id("au-refresh").px(10).h(26).flex().items_center().rounded(6).border(1).border_color(t.border).cursor_pointer()
          .text_size(12).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.load(cx)).child(this.loading ? "…" : "Refresh")));
  }
}
