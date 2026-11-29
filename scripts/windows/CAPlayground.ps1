# Starts CAPlayground on this PC's LAN IPv4 address and a random free port.
# The port is chosen once and saved in port.txt: projects live in browser storage, which is
# keyed by address+port, so changing the port each launch would hide existing projects.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Get-LanIPv4 {
  # Interface that carries the default route (the "real" network adapter).
  $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
  if ($route) {
    $ip = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1
    if ($ip) { return $ip.IPAddress }
  }
  return '127.0.0.1'
}

function Test-PortFree([string]$addr, [int]$port) {
  try {
    $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse($addr), $port)
    $l.Start(); $l.Stop(); return $true
  } catch { return $false }
}

function Get-RandomFreePort([string]$addr) {
  for ($i = 0; $i -lt 50; $i++) {
    $p = Get-Random -Minimum 20000 -Maximum 60000
    if (Test-PortFree $addr $p) { return $p }
  }
  throw 'No free port found.'
}

$ip = Get-LanIPv4
$portFile = Join-Path $PSScriptRoot 'port.txt'
$port = 0
if (Test-Path $portFile) { [int]::TryParse((Get-Content $portFile -Raw).Trim(), [ref]$port) | Out-Null }
if ($port -lt 1024 -or $port -gt 65535 -or -not (Test-PortFree $ip $port)) {
  if ($port -ne 0) { Write-Host "Saved port $port is not usable, picking a new one (projects saved under the old port will not show)." }
  $port = Get-RandomFreePort $ip
  Set-Content -LiteralPath $portFile -Value $port -Encoding ascii
}

$url = "http://${ip}:${port}"
Write-Host "CAPlayground: $url  (open this on other devices on the same network)"
Write-Host 'Sign in with username admin and an empty password. Close this window to stop.'
$env:PORT = "$port"
$env:HOSTNAME = $ip
Start-Process $url
& (Join-Path $PSScriptRoot 'node.exe') (Join-Path $PSScriptRoot 'server.js')
