# Photo Browser fÃ¼r LG webOS

Foto- und Video-Browser fÃ¼r rooted LG webOS TVs, installierbar direkt Ã¼ber den
**Homebrew Channel**.

## Formate

**Bilder (direkt):** JPG/JPEG (auch progressiv), PNG, APNG, BMP, GIF
(**animiert**), WebP (**animiert**), SVG, ICO, AVIF (je nach TV-Chromium)

**Bilder (extra):** TIFF/TIF â€“ wird per mitgeliefertem JS-Decoder angezeigt,
auch wenn es der TV-Chromium nativ nicht kann.

**Videos:** MP4, M4V, WebM laufen sicher. MKV, MOV, AVI, TS, 3GP, OGV, MPG,
FLV, WMV werden ebenfalls gelistet und versucht â€“ ob sie laufen, hÃ¤ngt vom
Codec im Container ab (H.264/AAC in MP4/MOV/MKV ist meist gut, exotische
Codecs nicht).

**Bekannte Grenzen â€“ kein TV kann das nativ:**
- HEIC/HEIF (iPhone-Fotos) â€“ am PC konvertieren:
  `magick mogrify -format jpg *.heic` (ImageMagick) oder `ffmpeg -i foto.heic foto.jpg`
- JPEG2000 (.jp2) â€“ am PC nach JPG/PNG wandeln
- CMYK-JPEGs (aus Photoshop) â€“ am PC in RGB-JPG wandeln
- Extrem riesige Bilder (>120 MP oder knapper TV-Speicher) kÃ¶nnen selbst den
  Verkleinerungs-Modus sprengen

**Auto-Verkleinerung:** Kann der TV-Chromium ein JPG/PNG nicht laden (weil es
zu groÃŸ ist), schaltet die App automatisch auf einen mitgelieferten JS-Decoder
um, liest das Bild und verkleinert es auf maximal 2560 KantenlÃ¤nge â€“ mit
Ladeanzeige. Damit sind auch Riesenfotos anschau- und durchblÃ¤tterbar, selbst
wenn der TV sie nativ ablehnt. Gleiches gilt fÃ¼r TIFF. Sehr extreme Datei-
grÃ¶ÃŸen kÃ¶nnen am Ende trotzdem am TV-Speicher scheitern.

Wenn ein Bild/Video nicht lÃ¤dt, zeigt die App jetzt einen klaren Hinweis
(â€žTV kann nicht dekodieren / zu groÃŸ / Codec fehlt") statt eines kaputten
Symbols.

## So wird das ein Homebrew-Repo auf deinem GitHub

1. Ersetze in `apps.json`, `manifest.json` und `README.md` die Platzhalter
   `HeckerHeckt` und `webos-photobrowser` (PowerShell, in diesem Ordner):

   ```powershell
   .\anpassen.ps1 -Benutzername DEIN-GITHUB-NAME -Repo webos-photobrowser
   ```

2. Erstelle auf GitHub ein neues Repo (z. B. `webos-photobrowser`) und lade den
   **Inhalt** dieses Ordners hoch (`apps.json`, `manifest.json`, die `.ipk`,
   `app/`, `tools/`, `README.md`). Git-CLI-Alternative:

   ```powershell
   git init
   git add .
   git commit -m "Photo Browser v1.2.0"
   git branch -M main
   git remote add origin https://github.com/HeckerHeckt/webos-photobrowser.git
   git push -u origin main
   ```

3. Am TV: **Homebrew Channel â†’ Einstellungen â†’ Add repository** und eintragen:

   ```
   https://raw.githubusercontent.com/HeckerHeckt/webos-photobrowser/main/apps.json
   ```

4. **Photo Browser** erscheint im Homebrew Channel â†’ installieren â†’ Ã¶ffnen.

## Fernbedienung

- **Raster:** Pfeiltasten navigieren, OK Ã¶ffnet Ordner/Medium
- **Bild:** Links/Rechts = vorheriges/nÃ¤chstes Bild
- **Video:** OK = Pause/Play, Links/Rechts = Â±10 s, Hoch/Runter = LautstÃ¤rke
- **Back:** Vollbild schlieÃŸen / ein Verzeichnis hoch

## Wie es funktioniert

- Beim Start fragt die App den Root-Dienst des Homebrew Channels
  (`luna://org.webosbrew.hbchannel.service/exec`) und startet den mitgelieferten
  `server.js` (Node.js, lÃ¤uft als root).
- Der Server listet `/media/internal`, alle USB-Mounts unter `/tmp/usb`, `/mnt`
  und `/home/root` und streamt Medien per HTTP mit Range-Support (nÃ¶tig fÃ¼rs
  Video-Spulen).
- Animierte GIFs/WebPs laufen als echte Animation, weil Chromium sie nativ rendert.
- Bonus: Der Server ist auch im Heimnetz erreichbar â€“ am PC/Handy
  `http://TV-IP:9876/` Ã¶ffnen (nur Lesen, auf Medienordner beschrÃ¤nkt).

## Anforderungen

- Root + Homebrew Channel (der Root-Dienst startet den Server automatisch)
- Python3 nur zum Neubau des IPK nÃ¶tig (`python3 tools/build-ipk.py`)
- Alternative zum Bauen: `ares-package app` aus dem webOS TV CLI

## Credits

- TIFF-Decoding via [UTIF.js](https://github.com/photopea/UTIF.js) (MIT) und
  [pako](https://github.com/nodeca/pako) (MIT) â€“ beide im Ordner `app/lib/`.

