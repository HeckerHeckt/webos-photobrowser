param(
    [Parameter(Mandatory = $true)][string]$Benutzername,
    [string]$Repo = "webos-photobrowser"
)
foreach ($datei in @("apps.json", "manifest.json", "README.md")) {
    $inhalt = Get-Content $datei -Raw
    $inhalt = $inhalt -replace "DEIN-USERNAME", $Benutzername -replace "DEIN-REPO", $Repo
    Set-Content -Path $datei -Value $inhalt -Encoding UTF8
}
Write-Host "Fertig: URLs zeigen auf github.com/$Benutzername/$Repo"
