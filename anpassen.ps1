param(
    [Parameter(Mandatory = $true)][string]$Benutzername,
    [string]$Repo = "webos-photobrowser"
)
$utf8OhneBom = New-Object System.Text.UTF8Encoding($false)
foreach ($datei in @("apps.json", "manifest.json", "README.md")) {
    $inhalt = [System.IO.File]::ReadAllText($datei)
    $inhalt = $inhalt -replace "DEIN-USERNAME", $Benutzername -replace "DEIN-REPO", $Repo
    [System.IO.File]::WriteAllText($datei, $inhalt, $utf8OhneBom)
}
Write-Host "Fertig: URLs zeigen auf github.com/$Benutzername/$Repo (ohne BOM)"
