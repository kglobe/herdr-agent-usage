# Installs the agent-usage mod as a third side panel beside Files and Changes, with a Usage button in tabs-git's bar.
# herdr-git's install.ps1 rebuilds tabs-git from scratch: run this again after it. Re-run to update.
$ErrorActionPreference = 'Stop'
$app = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { "$env:USERPROFILE\.config\herdr-app" }
$herdr = "$env:LOCALAPPDATA\Programs\herdr-app\herdr-app.exe"
if (-not (Test-Path $herdr)) { $herdr = (Get-Command herdr-app -CommandType Application -ErrorAction Stop).Source }
$mod = 'agent-usage'

# A new mod folder whose main.js Herdr sees before mod.json gets the default place: build it outside mods\ and move it in whole.
$dir = "$app\mods\$mod"
$to = if (Test-Path $dir) { $dir } else { New-Item -ItemType Directory -Force "$app\.staging-$mod" }
Copy-Item "$PSScriptRoot\mods\$mod\*" $to -Force
if ("$to" -ne $dir) { Move-Item $to $dir }

# shared.json has an empty-string key: only pwsh 7's -AsHashtable parses it.
$shared = [IO.File]::ReadAllText("$app\shared.json") | ConvertFrom-Json -AsHashtable
$name = if ($shared.layout) { $shared.layout } else { 'main' }
# Shipped layouts (installed.json "layout:<name>") are rewritten on every start: edit only a clone.
$installed = [IO.File]::ReadAllText("$app\installed.json") | ConvertFrom-Json
if ($installed."layout:$name") { throw "layout '$name' ships with Herdr and gets rewritten: run herdr-app do layout.clone first, switch to the clone, then run this again" }
$layout = "$app\layouts\$name.json"
function Get-Nodes($node) { $node; foreach ($c in @($node.children)) { if ($null -ne $c) { Get-Nodes $c } } }
$tree = [IO.File]::ReadAllText($layout) | ConvertFrom-Json
$nodes = @(Get-Nodes $tree)
# Usage is its own block beside the panel, like Repos: the panel-body stack is remembered per space, Usage stays across spaces.
$row = $nodes | Where-Object { @($_.children).id -contains 'panel' } | Select-Object -First 1
if (-not $row) { throw "panel not found in $layout" }
if (-not (@($row.children).id -contains 'usage')) {
    # Older installs put Usage inside panel-body: take it out.
    foreach ($n in $nodes) {
        if (-not $n.children) { continue }
        $n.children = @($n.children | Where-Object id -ne 'usage')
        if ($n.active -eq 'usage') { $n.active = $n.children[0].id }
    }
    $kids = [Collections.ArrayList]@($row.children)
    $kids.Insert($kids.IndexOf(($kids | Where-Object id -eq 'panel')) + 1, [pscustomobject]@{ id = 'usage'; type = 'block'; content = @{ mod = $mod }; size = @{ px = 368 } })
    $row.children = @($kids)
    [IO.File]::WriteAllText($layout, ($tree | ConvertTo-Json -Depth 100))
}

& $herdr check $dir | Out-Host
if ($LASTEXITCODE) { throw "herdr-app check $mod failed" }

$keys = "$app\keys.json"
$k = [IO.File]::ReadAllText($keys) | ConvertFrom-Json
if (-not $k.global.'ctrl-shift-u') {
    $k.global | Add-Member 'ctrl-shift-u' 'layout.toggle:usage'
    [IO.File]::WriteAllText($keys, ($k | ConvertTo-Json -Depth 100))
}

# tabs-git: a Usage button after Changes that toggles the usage block, as Repos does.
$main = "$app\mods\tabs-git\main.js"
if (-not (Test-Path $main)) { Write-Warning "no tabs-git mod: run herdr-git's install.ps1, then this again, for the Usage button"; return }
$js = [IO.File]::ReadAllText($main)
if ($js.Contains('"panel-usage"')) { return }
# Take out an older install's patch, which made Usage one of the per-space panels.
$js = $js.Replace('const enabled = (shared("workspace.panels") ?? ["files", "changes"]).concat(find(root, "usage") ? ["usage"] : []);', 'const enabled = shared("workspace.panels") ?? ["files", "changes"];')
$js = $js.Replace("`n" + '      .when(enabled.includes("usage"), el => el.child(panelButton("usage", "Usage", "mods/agent-usage/usage.svg")))', '')
$anchor = '.when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))'
if (-not $js.Contains($anchor)) { throw "tabs-git main.js changed: anchor not found in $main`n$anchor" }
$js = $js.Replace($anchor, $anchor + "`n" + '      .when(Boolean(find(root, "usage")), el => el.child((on => h_flex().id("panel-usage").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click(() => run("layout.toggle", { id: "usage" }))
        .child(svg("mods/agent-usage/usage.svg").size(14)).child("Usage"))(!find(root, "usage").hidden)))')
[IO.File]::WriteAllText($main, $js)
& $herdr check "$app\mods\tabs-git" | Out-Host
if ($LASTEXITCODE) { throw 'herdr-app check tabs-git failed' }
