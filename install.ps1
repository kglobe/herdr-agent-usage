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
if (-not ($nodes | Where-Object id -eq 'usage')) {
    $stack = $nodes | Where-Object id -eq 'panel-body' | Select-Object -First 1
    if (-not $stack) { throw "panel-body stack not found in $layout" }
    $stack.children = @($stack.children) + [pscustomobject]@{ id = 'usage'; type = 'block'; content = @{ mod = $mod } }
    [IO.File]::WriteAllText($layout, ($tree | ConvertTo-Json -Depth 100))
}

& $herdr check $dir | Out-Host
if ($LASTEXITCODE) { throw "herdr-app check $mod failed" }

# tabs-git: a Usage button after Changes, and "usage" among the panels it remembers per space.
$main = "$app\mods\tabs-git\main.js"
if (-not (Test-Path $main)) { Write-Warning "no tabs-git mod: run herdr-git's install.ps1, then this again, for the Usage button"; return }
$js = [IO.File]::ReadAllText($main)
if ($js.Contains('panelButton("usage"')) { return }
$patch = @{
    'const enabled = shared("workspace.panels") ?? ["files", "changes"];' = 'const enabled = (shared("workspace.panels") ?? ["files", "changes"]).concat(find(root, "usage") ? ["usage"] : []);'
    '.when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))' = '.when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .when(enabled.includes("usage"), el => el.child(panelButton("usage", "Usage", "mods/agent-usage/usage.svg")))'
}
foreach ($anchor in $patch.Keys) {
    if (-not $js.Contains($anchor)) { throw "tabs-git main.js changed: anchor not found in $main`n$anchor" }
    $js = $js.Replace($anchor, $patch[$anchor])
}
[IO.File]::WriteAllText($main, $js)
& $herdr check "$app\mods\tabs-git" | Out-Host
if ($LASTEXITCODE) { throw 'herdr-app check tabs-git failed' }
