# Ultra-lightweight HTTP & REST Server for Loyalty Card App
param(
    [int]$Port = 8085,
    # Where logins are checked. Only change this for testing.
    [string]$SupabaseUrl = "https://rhqpiskqgfmotazjzbnm.supabase.co",
    [string]$SupabaseKey = "sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY"
)

$root = $PSScriptRoot
$dataDir = Join-Path $root "data"
$dataFile = Join-Path $root "data\customers.json"
$requestsFile = Join-Path $root "data\stamp_requests.json"
$deletedFile = Join-Path $root "data\deleted_phones.json"

if (-not (Test-Path $dataDir)) {
    New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
}
if (-not (Test-Path $dataFile)) {
    Set-Content -Path $dataFile -Value "[]" -Encoding UTF8
}
if (-not (Test-Path $requestsFile)) {
    Set-Content -Path $requestsFile -Value "[]" -Encoding UTF8
}
if (-not (Test-Path $deletedFile)) {
    Set-Content -Path $deletedFile -Value "[]" -Encoding UTF8
}

$mimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".svg"  = "image/svg+xml"
    ".png"  = "image/png"
    ".jpg"  = "image/jpeg"
    ".jpeg" = "image/jpeg"
    ".ico"  = "image/x-icon"
    ".apk"  = "application/vnd.android.package-archive"
    ".webmanifest" = "application/manifest+json"
}

$listener = New-Object System.Net.HttpListener
$boundPorts = @($Port)
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Prefixes.Add("http://127.0.0.1:$Port/")

# Also bind secondary port (8080 if Port is 8085, or 8085 if Port is 8080) for full compatibility
$secondaryPort = if ($Port -eq 8085) { 8080 } elseif ($Port -eq 8080) { 8085 } else { $null }
if ($null -ne $secondaryPort) {
    try {
        $listener.Prefixes.Add("http://localhost:$secondaryPort/")
        $listener.Prefixes.Add("http://127.0.0.1:$secondaryPort/")
        $boundPorts += $secondaryPort
    } catch {}
}

try {
    $listener.Start()
} catch {
    # If dual-port binding fails, try only primary port
    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add("http://localhost:$Port/")
    $listener.Prefixes.Add("http://127.0.0.1:$Port/")
    try {
        $listener.Start()
        $boundPorts = @($Port)
    } catch {
        # Fallback to alternate ports
        foreach ($fallback in @(8080, 8081, 8082, 8085)) {
            try {
                $listener = New-Object System.Net.HttpListener
                $listener.Prefixes.Add("http://localhost:$fallback/")
                $listener.Prefixes.Add("http://127.0.0.1:$fallback/")
                $listener.Start()
                $Port = $fallback
                $boundPorts = @($fallback)
                break
            } catch {}
        }
    }
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  LOYALTY CARD APP & REAL-TIME APPROVAL SERVER" -ForegroundColor Green
$urlList = ($boundPorts | ForEach-Object { "http://localhost:$_/" }) -join " and "
Write-Host "  Listening on:   $urlList" -ForegroundColor Yellow
Write-Host "  Download Hub:   http://localhost:$Port/download.html" -ForegroundColor Cyan
Write-Host "  Customer Pass:  http://localhost:$Port/customer/" -ForegroundColor Green
Write-Host "  Store Owner:    http://localhost:$Port/owner/" -ForegroundColor Green
Write-Host "  Customers API:  http://localhost:$Port/api/customers" -ForegroundColor Gray
Write-Host "  Approvals API:  http://localhost:$Port/api/stamp-requests" -ForegroundColor Gray
Write-Host "  Version API:    http://localhost:$Port/api/version" -ForegroundColor Gray
Write-Host "==========================================================" -ForegroundColor Cyan

function Send-JsonResponse($res, $statusCode, $obj) {
    $jsonStr = "{}"
    if ($null -ne $obj) {
        if ($obj -is [System.Collections.IDictionary] -or $obj -is [PSCustomObject]) {
            $jsonStr = $obj | ConvertTo-Json -Depth 10 -Compress
        } elseif ($obj -is [System.Collections.ICollection] -or $obj -is [System.Array]) {
            if ($obj.Count -eq 0) {
                $jsonStr = "[]"
            } elseif ($obj.Count -eq 1) {
                $inner = @($obj)[0] | ConvertTo-Json -Depth 10 -Compress
                $jsonStr = "[$inner]"
            } else {
                $jsonStr = $obj | ConvertTo-Json -Depth 10 -Compress
            }
        } else {
            $jsonStr = $obj | ConvertTo-Json -Depth 10 -Compress
        }
    }
    if ([string]::IsNullOrEmpty($jsonStr)) {
        $jsonStr = "{}"
    }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonStr)
    $res.StatusCode = $statusCode
    $res.ContentType = "application/json; charset=utf-8"
    $res.AddHeader("Access-Control-Allow-Origin", "*")
    $res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS, PUT, DELETE")
    $res.AddHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-Customer-Token")
    $res.AddHeader("Cache-Control", "no-cache, no-store, must-revalidate")
    $res.ContentLength64 = $bytes.Length
    $res.OutputStream.Write($bytes, 0, $bytes.Length)
    $res.OutputStream.Close()
}

function Read-RequestBody($req) {
    $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
    return $reader.ReadToEnd()
}

function Load-JsonFile($path) {
    if (Test-Path $path) {
        $raw = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
        if ($raw -and $raw.Trim().Length -gt 1) {
            try {
                $parsed = $raw | ConvertFrom-Json
                if ($parsed -is [System.Array]) { 
                    $list = New-Object System.Collections.ArrayList
                    foreach ($item in $parsed) { [void]$list.Add($item) }
                    return ,$list
                }
                $list = New-Object System.Collections.ArrayList
                [void]$list.Add($parsed)
                return ,$list
            } catch {
                return ,(New-Object System.Collections.ArrayList)
            }
        }
    }
    return ,(New-Object System.Collections.ArrayList)
}

function Save-JsonFile($path, $list) {
    $json = $list | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($path, $json, [System.Text.Encoding]::UTF8)
}

# Only the web app itself is public. Everything else in this folder (.env.local,
# customer data, keystores, scripts, source projects) is refused.
$publicDirs = @("assets", "css", "js", "icons", "customer", "owner", "download", "docs", "apks")
$publicExtensions = @(".html", ".css", ".js", ".json", ".webmanifest", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".mp4", ".woff", ".woff2", ".ttf", ".apk")
$publicDataFiles = @("version.json", "cravings.json")

function Test-PublicFile($filePath) {
    $full = [System.IO.Path]::GetFullPath($filePath)
    $rootPrefix = $root.TrimEnd('\') + '\'
    if (-not $full.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) { return $false }

    $parts = @($full.Substring($rootPrefix.Length).Split('\'))
    foreach ($part in $parts) {
        # Hidden files, and Windows aliases such as short names or alternate streams
        if ($part.StartsWith('.') -or $part.Contains('~') -or $part.Contains(':')) { return $false }
    }
    if ($parts.Count -gt 1 -and $publicDirs -notcontains $parts[0] -and $parts[0] -ne "data") { return $false }
    if ($publicExtensions -notcontains [System.IO.Path]::GetExtension($full)) { return $false }
    for ($i = 0; $i -lt $parts.Count - 1; $i++) {
        if ($parts[$i] -eq "data" -and ($i -ne $parts.Count - 2 -or $publicDataFiles -notcontains $parts[-1])) { return $false }
    }
    return $true
}

# --- Logins for orders, feedback and stamp approvals ---
# The app sends the owner's Supabase sign-in or the customer's session token; Supabase checks it.
$loginCache = @{}

function Get-Last10($phone) {
    $digits = [string]$phone -replace '\D'
    if ($digits.Length -gt 10) { return $digits.Substring($digits.Length - 10) }
    return $digits
}

function Invoke-SupabaseRpc($name, $bearer, $body) {
    Invoke-RestMethod -Uri "$SupabaseUrl/rest/v1/rpc/$name" -Method Post -TimeoutSec 8 -ContentType "application/json" `
        -Headers @{ apikey = $SupabaseKey; Authorization = "Bearer $bearer" } -Body $body
}

# Returns @{ role = "owner" | "customer" | "none" | "unknown"; phone = "..." }
function Get-Caller($req) {
    $ownerToken = ([string]$req.Headers["Authorization"]) -replace '^Bearer\s+', ''
    $custToken = [string]$req.Headers["X-Customer-Token"]
    $key = "$ownerToken|$custToken"
    if ($key -eq "|") { return @{ role = "none" } }
    $hit = $loginCache[$key]
    if ($hit -and $hit.until -gt (Get-Date)) { return $hit.caller }

    $caller = @{ role = "none" }
    $unreachable = $false
    if ($ownerToken) {
        try {
            if ((Invoke-SupabaseRpc "is_owner" $ownerToken "{}") -eq $true) { $caller = @{ role = "owner" } }
        } catch { if (-not $_.Exception.Response) { $unreachable = $true } }
    }
    if ($caller.role -eq "none" -and $custToken) {
        try {
            $row = Invoke-SupabaseRpc "cust_get" $SupabaseKey (@{ p_token = $custToken } | ConvertTo-Json -Compress)
            if ($row -and (Get-Last10 $row.phone)) { $caller = @{ role = "customer"; phone = (Get-Last10 $row.phone) } }
        } catch { if (-not $_.Exception.Response) { $unreachable = $true } }
    }
    if ($caller.role -eq "none" -and $unreachable) { return @{ role = "unknown" } }
    if ($loginCache.Count -gt 500) { $loginCache.Clear() }
    $seconds = if ($caller.role -eq "none") { 10 } else { 60 }
    $loginCache[$key] = @{ caller = $caller; until = (Get-Date).AddSeconds($seconds) }
    return $caller
}

while ($listener.IsListening) {
    try {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response

        $path = $req.Url.LocalPath.ToLower().TrimEnd('/')

        # Handle CORS OPTIONS Preflight
        if ($req.HttpMethod -eq "OPTIONS") {
            $res.StatusCode = 204
            $res.AddHeader("Access-Control-Allow-Origin", "*")
            $res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS, PUT, DELETE")
            $res.AddHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-Customer-Token")
            $res.OutputStream.Close()
            continue
        }

        # The customer list is for this PC only, never for visitors coming through the public tunnel
        $viaTunnel = [bool]($req.Headers["Cf-Connecting-Ip"] -or $req.Headers["X-Forwarded-For"])
        if ($viaTunnel -and ($path -eq "/api/customers" -or $path -eq "/api/customer/delete" -or ($path -eq "/api/version" -and $req.HttpMethod -eq "POST"))) {
            Send-JsonResponse $res 403 @{ error = "Not available over the public link" }
            continue
        }
        # Another website open in this PC's browser must not read or change the data.
        $origin = [string]$req.Headers["Origin"]
        if ($origin -and ($path -match '^/api/(customers|customer/delete|version)$') -and
            $origin -notmatch '^https?://(localhost|127\.0\.0\.1|appassets\.androidplatform\.net)(:\d+)?$') {
            Send-JsonResponse $res 403 @{ error = "Not allowed from this website" }
            continue
        }

        # --- Login requirement ---
        $caller = $null
        if ($path -match '^/api/(orders|feedback|stamp-request|stamp-requests|stamp-request/resolve|stamp-request/status|verify-cashier-pin)$') {
            $caller = Get-Caller $req
            if ($caller.role -eq "unknown") { Send-JsonResponse $res 503 @{ error = "Could not check the login. Try again." }; continue }
            if ($caller.role -eq "none") { Send-JsonResponse $res 401 @{ error = "Please sign in" }; continue }
            $ownerOnly = $path -in @("/api/stamp-requests", "/api/stamp-request/resolve", "/api/verify-cashier-pin") -or
                ($path -eq "/api/feedback" -and $req.HttpMethod -eq "GET")
            if ($ownerOnly -and $caller.role -ne "owner") { Send-JsonResponse $res 403 @{ error = "Store owner only" }; continue }
        }

        # --- REST API: /api/customers ---
        if ($path -eq "/api/customers") {
            if ($req.HttpMethod -eq "GET") {
                $rawUsers = Load-JsonFile $dataFile
                $delPhones = Load-JsonFile $deletedFile
                $filtered = New-Object System.Collections.ArrayList
                foreach ($u in $rawUsers) {
                    if ($u.phone -and -not ($delPhones -contains $u.phone)) {
                        [void]$filtered.Add($u)
                    }
                }
                Send-JsonResponse $res 200 $filtered
                continue
            }
            elseif ($req.HttpMethod -eq "POST") {
                $body = Read-RequestBody $req
                $currentUsers = Load-JsonFile $dataFile
                $delPhones = Load-JsonFile $deletedFile

                try {
                    $incoming = $body | ConvertFrom-Json
                    $incomingList = @()
                    if ($incoming -is [System.Array]) { $incomingList = $incoming }
                    else { $incomingList = @($incoming) }

                    foreach ($inc in $incomingList) {
                        if (-not $inc.phone) { continue }
                        # Ignore if customer was permanently deleted
                        if ($delPhones -contains $inc.phone) { continue }

                        $foundIdx = -1
                        for ($i = 0; $i -lt $currentUsers.Count; $i++) {
                            if ($currentUsers[$i].phone -eq $inc.phone) {
                                $foundIdx = $i
                                break
                            }
                        }

                        if ($foundIdx -ge 0) {
                            $existing = $currentUsers[$foundIdx]
                            if ($inc.stamps -ne $null -and [int]$inc.stamps -gt [int]$existing.stamps) {
                                $existing.stamps = [int]$inc.stamps
                            }
                            if ($inc.giftsEarned -ne $null -and [int]$inc.giftsEarned -gt [int]$existing.giftsEarned) {
                                $existing.giftsEarned = [int]$inc.giftsEarned
                            }
                            if ($inc.name) { $existing.name = $inc.name }
                            if ($inc.memberId -and -not $existing.memberId) { $existing.memberId = $inc.memberId }
                            if ($inc.lastStampDate) { $existing | Add-Member -NotePropertyName "lastStampDate" -NotePropertyValue $inc.lastStampDate -Force }

                            if ($inc.history) {
                                $mergedHist = @()
                                if ($existing.history) { $mergedHist += $existing.history }
                                foreach ($h in $inc.history) {
                                    $alreadyHas = $false
                                    foreach ($eh in $mergedHist) {
                                        if ($eh.note -eq $h.note -and $eh.date -eq $h.date) {
                                            $alreadyHas = $true
                                            break
                                        }
                                    }
                                    if (-not $alreadyHas) { $mergedHist += $h }
                                }
                                $existing.history = $mergedHist
                            }
                            $existing | Add-Member -NotePropertyName "lastUpdated" -NotePropertyValue ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -Force
                            $currentUsers[$foundIdx] = $existing
                        } else {
                            $inc | Add-Member -NotePropertyName "lastUpdated" -NotePropertyValue ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -Force
                            [void]$currentUsers.Add($inc)
                        }
                    }

                    Save-JsonFile $dataFile $currentUsers
                    Send-JsonResponse $res 200 @{ success = $true; count = $currentUsers.Count; customers = $currentUsers }
                } catch {
                    Send-JsonResponse $res 400 @{ success = $false; error = $_.Exception.Message }
                }
                continue
            }
        }

        # --- REST API: /api/customer/delete (Delete a customer by phone) ---
        if ($path -eq "/api/customer/delete") {
            if ($req.HttpMethod -eq "POST" -or $req.HttpMethod -eq "DELETE") {
                $body = Read-RequestBody $req
                try {
                    $delObj = $body | ConvertFrom-Json
                    $phoneToDel = [string]$delObj.phone
                    $digits10 = ($phoneToDel -replace '\D')
                    if ($digits10.Length -gt 10) { $digits10 = $digits10.Substring($digits10.Length - 10) }

                    $currentUsers = Load-JsonFile $dataFile
                    $filtered = New-Object System.Collections.ArrayList
                    foreach ($u in $currentUsers) {
                        $uDigits = ([string]$u.phone -replace '\D')
                        if ($uDigits.Length -gt 10) { $uDigits = $uDigits.Substring($uDigits.Length - 10) }
                        if ($u.phone -ne $phoneToDel -and (-not $digits10 -or $uDigits -ne $digits10)) {
                            [void]$filtered.Add($u)
                        }
                    }
                    Save-JsonFile $dataFile $filtered

                    # Persist into deleted_phones.json to block future resyncs
                    $delPhones = Load-JsonFile $deletedFile
                    if (-not ($delPhones -contains $phoneToDel)) { [void]$delPhones.Add($phoneToDel) }
                    if ($digits10 -and -not ($delPhones -contains $digits10)) { [void]$delPhones.Add($digits10) }
                    $p91 = "91$digits10"
                    if ($digits10 -and -not ($delPhones -contains $p91)) { [void]$delPhones.Add($p91) }
                    Save-JsonFile $deletedFile $delPhones

                    Send-JsonResponse $res 200 @{ success = $true; remaining = $filtered.Count }
                } catch {
                    Send-JsonResponse $res 400 @{ success = $false; error = $_.Exception.Message }
                }
                continue
            }
        }

        # --- REST API: /api/stamp-request (Create 2nd visit approval request) ---
        if ($path -eq "/api/stamp-request") {
            if ($req.HttpMethod -eq "POST") {
                $body = Read-RequestBody $req
                try {
                    $reqObj = $body | ConvertFrom-Json
                    if ($caller.role -eq "customer") { $reqObj | Add-Member -NotePropertyName phone -NotePropertyValue $caller.phone -Force }
                    $requests = Load-JsonFile $requestsFile

                    $id = "req_" + ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) + "_" + (Get-Random -Minimum 1000 -Maximum 9999)
                    $timeStr = (Get-Date).ToString("hh:mm tt")
                    $dateStr = (Get-Date).ToString("dd MMM yyyy")

                    $newReq = [PSCustomObject]@{
                        id = $id
                        phone = $reqObj.phone
                        name = $reqObj.name
                        memberId = $reqObj.memberId
                        currentStamps = [int]$reqObj.currentStamps
                        timeStr = $timeStr
                        dateStr = $dateStr
                        timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                        status = "pending"
                    }

                    # Remove older pending requests for same phone
                    for ($k = $requests.Count - 1; $k -ge 0; $k--) {
                        if ($requests[$k].phone -eq $reqObj.phone -and $requests[$k].status -eq "pending") {
                            $requests.RemoveAt($k)
                        }
                    }

                    [void]$requests.Add($newReq)
                    Save-JsonFile $requestsFile $requests

                    Send-JsonResponse $res 200 @{ success = $true; requestId = $id; status = "pending" }
                } catch {
                    Send-JsonResponse $res 400 @{ success = $false; error = $_.Exception.Message }
                }
                continue
            }
        }

        # --- REST API: /api/stamp-requests (Owner fetches pending requests) ---
        if ($path -eq "/api/stamp-requests") {
            if ($req.HttpMethod -eq "GET") {
                $requests = Load-JsonFile $requestsFile
                # Filter to only pending requests from the last 12 hours
                $cutoff = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - (12 * 60 * 60 * 1000)
                $activePending = @()
                foreach ($r in $requests) {
                    if ($r.status -eq "pending" -and $r.timestamp -ge $cutoff) {
                        $activePending += $r
                    }
                }
                Send-JsonResponse $res 200 $activePending
                continue
            }
        }

        # --- REST API: /api/stamp-request/resolve (Owner approves or declines) ---
        if ($path -eq "/api/stamp-request/resolve") {
            if ($req.HttpMethod -eq "POST") {
                $body = Read-RequestBody $req
                try {
                    $resObj = $body | ConvertFrom-Json
                    $requests = Load-JsonFile $requestsFile
                    $foundReq = $null

                    foreach ($r in $requests) {
                        if ($r.id -eq $resObj.requestId) {
                            $r.status = $resObj.action  # "approved" or "declined"
                            $foundReq = $r
                            break
                        }
                    }

                    if ($foundReq -and $resObj.action -eq "approved") {
                        # Add stamp to customer in database
                        $currentUsers = Load-JsonFile $dataFile
                        foreach ($u in $currentUsers) {
                            if ($u.phone -eq $foundReq.phone) {
                                if ([int]$u.stamps -lt 11) {
                                    $u.stamps = [int]$u.stamps + 1
                                    $stampNum = $u.stamps
                                    $stampTime = (Get-Date).ToString("HH:mm")
                                    $stampDate = (Get-Date).ToString("dd MMM")
                                    $todayIso = (Get-Date).ToString("yyyy-MM-dd")

                                    $newHist = [PSCustomObject]@{
                                        date = "$stampDate, $stampTime"
                                        type = "stamp"
                                        note = "Store Purchase (2nd Visit Cashier Approved) - Tick #$stampNum of 11 Collected"
                                    }
                                    $histList = @($newHist)
                                    if ($u.history) { $histList += $u.history }
                                    $u.history = $histList
                                    $u | Add-Member -NotePropertyName "lastStampDate" -NotePropertyValue $todayIso -Force
                                    $u | Add-Member -NotePropertyName "lastUpdated" -NotePropertyValue ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -Force
                                }
                                break
                            }
                        }
                        Save-JsonFile $dataFile $currentUsers
                    }

                    Save-JsonFile $requestsFile $requests
                    Send-JsonResponse $res 200 @{ success = $true; status = $resObj.action }
                } catch {
                    Send-JsonResponse $res 400 @{ success = $false; error = $_.Exception.Message }
                }
                continue
            }
        }

        # --- REST API: /api/stamp-request/status (Customer polling status) ---
        if ($path -eq "/api/stamp-request/status") {
            $reqId = $req.QueryString["id"]
            if ($reqId) {
                $requests = Load-JsonFile $requestsFile
                $status = "not_found"
                foreach ($r in $requests) {
                    if ($r.id -eq $reqId -and ($caller.role -eq "owner" -or (Get-Last10 $r.phone) -eq $caller.phone)) {
                        $status = $r.status
                        break
                    }
                }
                Send-JsonResponse $res 200 @{ requestId = $reqId; status = $status }
            } else {
                Send-JsonResponse $res 400 @{ error = "Missing id parameter" }
            }
            continue
        }

        # --- REST API: /api/verify-cashier-pin ---
        if ($path -eq "/api/verify-cashier-pin") {
            if ($req.HttpMethod -eq "POST") {
                $body = Read-RequestBody $req
                $parsed = $body | ConvertFrom-Json
                # Cashier PIN default is 1234
                $isValid = ($parsed.pin -eq "1234")
                Send-JsonResponse $res 200 @{ valid = $isValid }
                continue
            }
        }

        # --- REST API: /api/tunnel (Returns active live Cloudflare tunnel URL & LAN info) ---
        if ($path -eq "/api/tunnel") {
            $tunnelFile = Join-Path $root "data\tunnel_url.txt"
            $tunnelUrl = ""
            $isTunnelRunning = [bool](Get-Process -Name cloudflared -ErrorAction SilentlyContinue)
            if (Test-Path $tunnelFile) {
                try {
                    $tunnelUrl = ([System.IO.File]::ReadAllText($tunnelFile, [System.Text.Encoding]::UTF8)).Trim()
                } catch {}
            }
            if (-not $isTunnelRunning) {
                $tunnelUrl = ""
            }

            # Detect primary Wi-Fi / Local Network IPv4 Address
            $lanIp = ""
            try {
                $lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceAlias -notmatch "Loopback|vEthernet" -and $_.IPAddress -notmatch "^169\.254\." } | Select-Object -ExpandProperty IPAddress -First 1)
            } catch {}
            $lanUrl = if ($lanIp) { "http://${lanIp}:${Port}" } else { "" }

            Send-JsonResponse $res 200 @{
                active = (-not [string]::IsNullOrEmpty($tunnelUrl) -and $isTunnelRunning)
                url = $tunnelUrl
                lanIp = $lanIp
                lanUrl = $lanUrl
            }
            continue
        }

        # --- REST API: /api/version (Returns or updates latest app version) ---
        if ($path -eq "/api/version") {
            $verFile = Join-Path $root "data\version.json"
            if ($req.HttpMethod -eq "POST") {
                try {
                    $body = Read-RequestBody $req
                    $parsed = $body | ConvertFrom-Json
                    if ($null -ne $parsed -and $null -ne $parsed.version) {
                        Save-JsonFile $verFile $parsed
                        Send-JsonResponse $res 200 @{ success = $true; version = $parsed.version; message = "Version updated successfully" }
                    } else {
                        Send-JsonResponse $res 400 @{ error = "Invalid version payload" }
                    }
                } catch {
                    Send-JsonResponse $res 500 @{ error = "Failed to update version: $_" }
                }
                continue
            }
            if (Test-Path $verFile) {
                try {
                    $raw = [System.IO.File]::ReadAllText($verFile, [System.Text.Encoding]::UTF8)
                    $verObj = $raw | ConvertFrom-Json
                    Send-JsonResponse $res 200 $verObj
                } catch {
                    Send-JsonResponse $res 200 @{ version = "1.6.4"; versionCode = 12; notes = "Loyalty Pass" }
                }
            } else {
                Send-JsonResponse $res 200 @{ version = "1.6.4"; versionCode = 12; notes = "Loyalty Pass" }
            }
            continue
        }

        # --- REST API: /api/orders (Live Customer -> Owner Order Queue) ---
        if ($path -eq "/api/orders") {
            $ordersFile = Join-Path $root "data\orders.json"
            if (-not (Test-Path $ordersFile)) {
                Set-Content -Path $ordersFile -Value "[]" -Encoding UTF8
            }
            if ($req.HttpMethod -eq "GET") {
                try {
                    $orders = Load-JsonFile $ordersFile
                    if ($caller.role -eq "customer") {
                        $orders = @($orders | Where-Object { (Get-Last10 $_.customerPhone) -eq $caller.phone })
                    }
                    Send-JsonResponse $res 200 $orders
                } catch {
                    Send-JsonResponse $res 200 @()
                }
                continue
            }
            if ($req.HttpMethod -eq "POST") {
                try {
                    $body = Read-RequestBody $req
                    $parsed = $body | ConvertFrom-Json
                    $orders = @((Load-JsonFile $ordersFile) | ForEach-Object { $_ })
                    if ($parsed.action -eq "update_status" -and $caller.role -ne "owner") {
                        Send-JsonResponse $res 403 @{ error = "Store owner only" }
                        continue
                    }
                    if ($caller.role -eq "customer") { $parsed | Add-Member -NotePropertyName customerPhone -NotePropertyValue $caller.phone -Force }
                    if ($parsed.action -eq "create") {
                        $newOrder = [PSCustomObject]@{
                            id = if ($parsed.id) { [string]$parsed.id } else { "ORD-" + (Get-Random -Minimum 100 -Maximum 999) }
                            customerName = [string]$parsed.customerName
                            customerPhone = [string]$parsed.customerPhone
                            fulfillment = [string]$parsed.fulfillment
                            pickupSlot = if ($parsed.pickupSlot) { [string]$parsed.pickupSlot } else { "Now (~15 min)" }
                            items = $parsed.items
                            total = [int]$parsed.total
                            status = "placed"
                            createdAt = (Get-Date).ToString("o")
                        }
                        $orders = @($newOrder) + $orders
                        Save-JsonFile $ordersFile $orders
                        Send-JsonResponse $res 200 @{ success = $true; order = $newOrder }
                    } elseif ($parsed.action -eq "update_status") {
                        $targetId = [string]$parsed.id
                        $newStatus = [string]$parsed.status
                        $updated = $null
                        foreach ($o in $orders) {
                            if ($o.id -eq $targetId) {
                                $o.status = $newStatus
                                $updated = $o
                            }
                        }
                        Save-JsonFile $ordersFile $orders
                        Send-JsonResponse $res 200 @{ success = $true; order = $updated }
                    } else {
                        Send-JsonResponse $res 400 @{ error = "Invalid order action" }
                    }
                } catch {
                    Send-JsonResponse $res 500 @{ error = "Order API error: $_" }
                }
                continue
            }
        }

        # --- REST API: /api/feedback (Private Customer Feedback -> Owner Terminal) ---
        if ($path -eq "/api/feedback") {
            $fbFile = Join-Path $root "data\feedback.json"
            if (-not (Test-Path $fbFile)) {
                Set-Content -Path $fbFile -Value "[]" -Encoding UTF8
            }
            if ($req.HttpMethod -eq "GET") {
                try {
                    $items = Load-JsonFile $fbFile
                    Send-JsonResponse $res 200 $items
                } catch {
                    Send-JsonResponse $res 200 @()
                }
                continue
            }
            if ($req.HttpMethod -eq "POST") {
                try {
                    $body = Read-RequestBody $req
                    $parsed = $body | ConvertFrom-Json
                    $items = @((Load-JsonFile $fbFile) | ForEach-Object { $_ })
                    if ($parsed.action -eq "resolve" -and $caller.role -ne "owner") {
                        Send-JsonResponse $res 403 @{ error = "Store owner only" }
                        continue
                    }
                    if ($caller.role -eq "customer") { $parsed | Add-Member -NotePropertyName customerPhone -NotePropertyValue $caller.phone -Force }
                    if ($parsed.action -eq "resolve") {
                        $rid = [string]$parsed.id
                        $items = @($items | Where-Object { $_.id -ne $rid })
                        Save-JsonFile $fbFile $items
                        Send-JsonResponse $res 200 @{ success = $true }
                    } else {
                        $entry = [PSCustomObject]@{
                            id = "FB-" + (Get-Random -Minimum 100 -Maximum 999)
                            customerName = [string]$parsed.customerName
                            customerPhone = [string]$parsed.customerPhone
                            message = [string]$parsed.message
                            createdAt = (Get-Date).ToString("o")
                        }
                        $items = @($entry) + $items
                        Save-JsonFile $fbFile $items
                        Send-JsonResponse $res 200 @{ success = $true; feedback = $entry }
                    }
                } catch {
                    Send-JsonResponse $res 500 @{ error = "Feedback API error: $_" }
                }
                continue
            }
        }

        # --- REST API: /api/sweet-chat (Real Gemini AI chat proxy using .env.local) ---
        if ($path -eq "/api/sweet-chat") {
            if ($req.HttpMethod -eq "OPTIONS") {
                Send-JsonResponse $res 200 @{ ok = $true }
                continue
            }
            if ($req.HttpMethod -eq "POST") {
                try {
                    $geminiKey = $env:GEMINI_API_KEY
                    $envFile = Join-Path $root ".env.local"
                    if ([string]::IsNullOrWhiteSpace($geminiKey) -and (Test-Path $envFile)) {
                        foreach ($line in Get-Content $envFile) {
                            if ($line -match '^GEMINI_API_KEY=(.+)$') {
                                $geminiKey = $Matches[1].Trim()
                                break
                            }
                        }
                    }
                    if ([string]::IsNullOrWhiteSpace($geminiKey)) {
                        Send-JsonResponse $res 503 @{ error = "GEMINI_API_KEY not set" }
                        continue
                    }

                    $body = Read-RequestBody $req
                    $parsed = $body | ConvertFrom-Json
                    $msgText = [string]$parsed.message
                    if ($msgText.Length -gt 500) { $msgText = $msgText.Substring(0, 500) }
                    $custName = if ($parsed.customerName) { [string]$parsed.customerName } else { "friend" }
                    $botName = if ($parsed.botName) { [string]$parsed.botName } else { "Sugar" }
                    $ticks = if ($null -ne $parsed.ticks) { [int]$parsed.ticks } else { 0 }

                    $sysPrompt = @"
You are $botName, a warm, natural human-sounding friend chatting on WhatsApp with $custName, a regular at Sugar Cubes Hopes (a cozy dessert shop).
Speak like a real person: short, casual, warm replies (1-3 sentences). Never sound robotic or scripted.
Do NOT announce you are an AI or dump menu lists or tick counts unless $custName asks or it fits naturally in the conversation.
Answer whatever $custName actually asked first (even casual things like 'what about u', 'how was your day', etc.).
Context: $custName currently has $ticks/11 loyalty ticks (5 = 20% off, 8 = 50% off, 11 = Free Gift).
Menu (only suggest when they ask or share a mood — NEVER mention prices):
- Stressed -> Triple Chocolate Cake, Matilda Cake, Triple Choco Brownie
- Low/Sad -> Hot Chocolate, Hot Chocolate Brownie, Korean Cheese Bun
- Tired -> Tiramisu, Cold Milo, Peri Peri Fries
- Happy -> Biscoff Shake, Brownie with Ice-Cream, Cloud Cake
- Celebrating -> Triple Delight Platter, Biscoff Tres Leches
- Missing home -> Rose Milk Tres Leches, Classic Tres Leches
Never give medical advice.
"@

                    $contents = New-Object System.Collections.ArrayList
                    if ($null -ne $parsed.history) {
                        foreach ($h in $parsed.history) {
                            $role = if ($h.role -eq "user") { "user" } else { "model" }
                            [void]$contents.Add(@{ role = $role; parts = @(@{ text = [string]$h.text }) })
                        }
                    }
                    [void]$contents.Add(@{ role = "user"; parts = @(@{ text = $msgText }) })

                    $payload = @{
                        systemInstruction = @{ parts = @(@{ text = $sysPrompt }) }
                        contents = $contents
                        generationConfig = @{ temperature = 0.85; maxOutputTokens = 180 }
                    } | ConvertTo-Json -Depth 10 -Compress

                    $replyText = $null
                    foreach ($modelName in @("gemini-flash-lite-latest", "gemini-flash-latest")) {
                        try {
                            $uri = "https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=$geminiKey"
                            $gResp = Invoke-RestMethod -Uri $uri -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($payload))
                            if ($gResp.candidates -and $gResp.candidates.Count -gt 0) {
                                $replyText = $gResp.candidates[0].content.parts[0].text.Trim()
                                break
                            }
                        } catch {}
                    }

                    if ([string]::IsNullOrWhiteSpace($replyText)) {
                        Send-JsonResponse $res 502 @{ error = "Gemini unavailable" }
                    } else {
                        $pickId = $null
                        if ($replyText -match "Hot chocolate") { $pickId = "hot-choc" }
                        elseif ($replyText -match "Biscoff Brownie") { $pickId = "biscoff-brownie" }
                        elseif ($replyText -match "Espresso Fudge") { $pickId = "espresso-fudge" }
                        elseif ($replyText -match "Tiramisu Jar") { $pickId = "tiramisu-jar" }
                        elseif ($replyText -match "Choco Shake") { $pickId = "choco-shake" }
                        elseif ($replyText -match "Cardamom Milk Cake") { $pickId = "gulab-tart" }
                        Send-JsonResponse $res 200 @{ reply = $replyText; pickId = $pickId }
                    }
                } catch {
                    Send-JsonResponse $res 500 @{ error = "Sweet chat proxy error: $_" }
                }
                continue
            }
        }

        # --- Static File Serving ---
        $urlPath = $req.Url.LocalPath.TrimStart('/')
        if ([string]::IsNullOrEmpty($urlPath)) {
            $urlPath = "index.html"
        }

        $urlPathNorm = $urlPath -replace '/', '\'
        $filePath = Join-Path $root $urlPathNorm

        if (Test-Path $filePath -PathType Container) {
            if (-not $req.Url.LocalPath.EndsWith('/')) {
                $res.StatusCode = 301
                $res.AddHeader("Location", $req.Url.LocalPath + "/" + $req.Url.Query)
                $res.OutputStream.Close()
                continue
            }
            $filePath = Join-Path $filePath "index.html"
        }

        if ((Test-PublicFile $filePath) -and (Test-Path $filePath -PathType Leaf)) {
            $ext = [System.IO.Path]::GetExtension($filePath).ToLower()
            $mime = "application/octet-stream"
            if ($mimeTypes.ContainsKey($ext)) {
                $mime = $mimeTypes[$ext]
            }
            $res.ContentType = $mime
            $res.AddHeader("Access-Control-Allow-Origin", "*")
            if ($ext -eq ".ico" -or $ext -eq ".png" -or $ext -eq ".html") {
                $res.AddHeader("Cache-Control", "no-cache, no-store, must-revalidate")
            } else {
                $res.AddHeader("Cache-Control", "no-cache")
            }

            if ($ext -eq ".apk") {
                $filename = [System.IO.Path]::GetFileName($filePath)
                $res.AddHeader("Content-Disposition", "attachment; filename=`"$filename`"")
                $res.AddHeader("Accept-Ranges", "bytes")

                $fileInfo = New-Object System.IO.FileInfo($filePath)
                $res.ContentLength64 = $fileInfo.Length
                if ($req.HttpMethod -ne "HEAD") {
                    $fs = [System.IO.File]::OpenRead($filePath)
                    $buffer = New-Object byte[] 65536
                    try {
                        while (($bytesRead = $fs.Read($buffer, 0, $buffer.Length)) -gt 0) {
                            $res.OutputStream.Write($buffer, 0, $bytesRead)
                        }
                    } finally {
                        $fs.Close()
                    }
                }
            } else {
                $bytes = [System.IO.File]::ReadAllBytes($filePath)
                $res.ContentLength64 = $bytes.Length
                if ($req.HttpMethod -ne "HEAD") {
                    $res.OutputStream.Write($bytes, 0, $bytes.Length)
                }
            }
        } else {
            $res.StatusCode = 404
            $msg = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $urlPath")
            $res.ContentLength64 = $msg.Length
            if ($req.HttpMethod -ne "HEAD") {
                $res.OutputStream.Write($msg, 0, $msg.Length)
            }
        }
        $res.OutputStream.Close()
    } catch {
        # Catch and ignore aborted connections so server never crashes
    }
}
