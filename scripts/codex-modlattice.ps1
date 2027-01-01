# Temporary local Codex connection. Never write the invitation to disk or CLI arguments.
$ErrorActionPreference = 'Stop'
$null = Read-Host 'Copy HTTP configuration from ModLattice now, then press Enter here'
try {
    $entry = (Get-Clipboard -Raw | ConvertFrom-Json -ErrorAction Stop).mcpServers.modlattice
} catch {
    throw 'Clipboard does not contain JSON. Copy the HTTP configuration, not the command.'
}
$url = [string]$entry.url
if ($entry.type -ne 'http' -or $url -cnotmatch '\Ahttp://127\.0\.0\.1:[0-9]{1,5}/mcp\z' -or
    $entry.headers.Authorization -cnotmatch '\ABearer [A-Za-z0-9_-]{43}\z') {
    throw 'Expected a local ModLattice HTTP configuration with its Bearer token.'
}
# An authenticated GET on this POST-only endpoint returns 405. Never follow redirects.
$oldToken = $env:ML_MCP_TOKEN
try {
    $env:ML_MCP_TOKEN = $entry.headers.Authorization.Substring(7)
    $status = 0
    try {
        $response = Invoke-WebRequest -Uri $url -Headers @{Authorization=$entry.headers.Authorization} -UseBasicParsing -TimeoutSec 5 -MaximumRedirection 0
        $status = [int]$response.StatusCode
    } catch {
        $status = [int]$_.Exception.Response.StatusCode
    }
    if ($status -eq 401) { throw 'Grant expired or revoked. Generate a new HTTP configuration.' }
    if ($status -ne 405) { throw "Cannot verify ModLattice at $url (HTTP $status). Check project sharing." }
    Write-Host "Verified local ModLattice grant at $url"
    codex -c "mcp_servers.modlattice.url=$url" -c 'mcp_servers.modlattice.bearer_token_env_var=ML_MCP_TOKEN'
} finally {
    $env:ML_MCP_TOKEN = $oldToken
}
