# herdr-agent-usage

herdr-app 的 Usage 側面板，跟 Repos、Progress 一樣是全域面板，切換 space 不會跟著開關。顯示 Claude Code、Codex、agy 的 5 小時額度、每週額度各剩多少，還有多久重設。agy 的 Gemini 和 Claude／GPT 兩組額度分開算，各一張卡。

## 資料從哪來

面板每 15 秒在 agent 跑的那台機器（Repos 面板 `home.json` 的 `machine`，沒設就是 Windows 本機）跑一次 `node`，只讀本機檔案，不連網路。

| Agent | 讀哪個檔 | 方案、帳號 |
|---|---|---|
| Claude | `/tmp/claude/statusline-usage-cache.json`，由 my-skills 的 `claude_statusline/statusline.py` 寫入 | `~/.claude/.credentials.json`、`~/.claude.json` |
| Codex | `~/.codex/sessions/` 最新 rollout 裡最後一筆 `rate_limits` | `~/.codex/auth.json` 的 id_token |
| agy | `/tmp/agy/statusline-usage-cache.json`，由 my-skills 的 `agy_statusline/statusline.py` 跑 `agy usage --json` 寫入 | `~/.gemini/antigravity-cli/antigravity-oauth-token-unified` |

這些檔只在對應的 agent 開著的時候才會更新。超過 30 分鐘沒更新的帳號會變灰，標示 `stale`。重設時間已經過了的視窗，用量直接當作 0。

按 Refresh 會連網路直接問一次（約 8 秒），面板開著時每 15 分鐘也會自己問一次，所以沒開 agent 也會更新：agy 跑 `agy usage --json` 寫進上面那個快取，Codex 開 `codex app-server` 問 `account/rateLimits/read`，寫進 `/tmp/codex/usage-cache.json`。Codex 取 rollout 跟這個快取裡比較新的那份。查失敗的會在面板上方列出來。Claude 沒有這種指令，還是要等 Claude Code 開著才會更新。

## 怎麼看

- 數字是剩下的百分比。剩 50% 以上是綠色，20% 到 50% 黃色，低於 20% 紅色。顏色取主題的 `ansi2`、`ansi3`、`ansi1`，換主題會跟著變。
- 右邊的 `↻ 2h 3m` 是離重設還有多久。
- 30 分鐘內用量至少多用了 2%，照這個速度又會在重設前用完，那一列就整列變紅，右邊改成 `empty Nm`，表示再多久會用完。速度是面板開著時自己記的，剛開面板或額度剛重設，要累積 10 分鐘才算得出來。
## 安裝

在 WSL 跑（要 pwsh 7）：

```bash
pwsh.exe -NoProfile -File 'W:\GitHub\herdr-agent-usage\install.ps1'
```

它會把 mod 複製到 `~/.config/herdr-app/mods/agent-usage`，在目前 layout 的 `panel` 旁邊加一個獨立的 `usage` 區塊，再到 tabs-git 的 Changes 後面加一顆 Usage 按鈕，按了用 `layout.toggle` 開關。`keys.json` 還沒綁 `ctrl-shift-u` 的話，會綁成同一個開關。舊版裝在 `panel-body` 裡的 `usage` 會被搬出來，tabs-git 的舊 patch 也會換掉。

herdr-git 的 `install.ps1` 每次都會重建 tabs-git，跑完它之後要再跑一次這支，Usage 按鈕才會回來。

## 測試

```bash
npm test
```
