# HTTP check of the PC-folder project store on a running CAPlayground server (Windows CI).
# Writes through the LAN IP, reads back through 127.0.0.1 and localhost (one shared folder), checks
# the files on disk, path traversal, and that deleting moves the project to .trash.
param([Parameter(Mandatory = $true)][string]$Folder, [string]$Port = '3000')
$ErrorActionPreference = 'Stop'
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1).IPAddress
$lan = "http://${ip}:$Port"; $loc = "http://127.0.0.1:$Port"; $lh = "http://localhost:$Port"
$fail = $false
function Check($name, $cond) { if ($cond) { Write-Host "ok   $name" } else { Write-Host "FAIL $name"; $script:fail = $true } }

$st = Invoke-RestMethod "$loc/api/store"
Check "store enabled at $($st.root)" ($st.enabled -eq $true)

$id = 'smoke' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$meta = @{ id = $id; name = 'Smoke Wall'; createdAt = (Get-Date).ToUniversalTime().ToString('o'); width = 390; height = 844 } | ConvertTo-Json
Invoke-RestMethod -Method Put "$lan/api/store/project?id=$id" -ContentType 'application/json' -Body $meta | Out-Null
$path = [uri]::EscapeDataString('Smoke Wall.ca/Floating.ca/main.caml')
Invoke-RestMethod -Method Put "$lan/api/store/file?id=$id&path=$path" -ContentType 'application/octet-stream' -Body '<caml/>' | Out-Null

foreach ($b in @($loc, $lh, $lan)) {
  $list = Invoke-RestMethod "$b/api/store/projects"
  Check "project listed via $b" (@($list | Where-Object { $_.id -eq $id }).Count -eq 1)
  $r = Invoke-WebRequest "$b/api/store/file?id=$id&path=$path" -UseBasicParsing
  Check "file read via $b" (([Text.Encoding]::UTF8.GetString($r.Content)) -eq '<caml/>' -and $r.Headers['X-Store-Type'] -eq 'text')
}
Check 'file on disk without name prefix' (Test-Path (Join-Path $Folder "$id\Floating.ca\main.caml"))
$bundle = Invoke-WebRequest "$loc/api/store/files?id=$id" -UseBasicParsing
Check 'bundle download' ($bundle.StatusCode -eq 200 -and $bundle.RawContentLength -gt 4)

foreach ($bad in @('..%2F..%2Fevil.txt', 'a%5Cb', 'CON')) {
  try { Invoke-WebRequest -Method Put "$lan/api/store/file?id=$id&path=$bad" -Body 'x' -UseBasicParsing | Out-Null; Check "rejected $bad" $false }
  catch { Check "rejected $bad ($($_.Exception.Response.StatusCode.value__))" ($_.Exception.Response.StatusCode.value__ -eq 400) }
}
Check 'nothing written outside' (-not (Test-Path (Join-Path (Split-Path $Folder) 'evil.txt')))

Invoke-RestMethod -Method Delete "$lan/api/store/project?id=$id" | Out-Null
Check 'deleted project gone from list' (@(Invoke-RestMethod "$loc/api/store/projects" | Where-Object { $_.id -eq $id }).Count -eq 0)
Check 'deleted project kept in .trash' (@(Get-ChildItem (Join-Path $Folder '.trash') -Directory | Where-Object { $_.Name -like "$id-*" }).Count -eq 1)

if ($fail) { exit 1 }
