# Schutz-Header der Web-App

nginx sendet für die App und ihre Dateien (auch 404 und Weiterleitungen) vier Header: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` und `X-Frame-Options: DENY` (#412). HSTS setzt der vorgelagerte TLS-Proxy, nicht dieses Image.

## Wo

- Einzige Quelle: [`docker/security-headers.conf`](../../docker/security-headers.conf).
- [`docker/nginx.conf`](../../docker/nginx.conf) bindet die Datei in jeder App- und Asset-Location ein. Auf Server-Ebene reicht das nicht: eine Location mit eigenem `add_header` erbt dort nichts.
- `/health` und `/v1/` binden sie nicht ein; die API setzt ihre eigenen Header.
- `e2e-real/server.mjs` liest dieselbe Datei, `e2e-real/csp.spec.ts` prüft die App darunter auf Verstöße.

## Entscheidungen

- `default-src 'none'`: erlaubt ist nur, was einzeln genannt ist, und nur die eigene Herkunft; Bilder zusätzlich als `blob:`.
- Skripte ohne `unsafe-inline` und `unsafe-eval`. Deshalb bleibt im Produktionsbuild `inlineCritical` abgeschaltet: Angular würde sonst ein Inline-Skript in `index.html` schreiben. Der erste Bildaufbau wartet dafür auf das Stylesheet.
- `style-src 'unsafe-inline'` ist nötig: Angular fügt Komponenten-Styles zur Laufzeit als `<style>`-Elemente ein, und der Emoji-Picker nutzt zusätzlich `style`-Attribute. Ein Nonce je Antwort ist mit statischer Auslieferung nicht möglich.
- `no-referrer`: die App braucht keinen Referrer. Der `Origin`-Header der API-Aufrufe per `fetch` bleibt erhalten.
- Keine `Permissions-Policy`: Kamera, Zwischenablage und Push bleiben unberührt.

## Erweitern

1. Nur die betroffene Direktive um die konkrete Quelle ergänzen; keine Wildcards, kein `unsafe-*` für Skripte.
2. Jede Zeile behält die Form `add_header Name "Wert" always;`, sonst bricht der Testserver ab.
3. Erwartung in `scripts/test_deployment.py` anpassen, den neuen Ablauf in `e2e-real/csp.spec.ts` aufnehmen.
4. Neue Location in `nginx.conf`: Datei einbinden (außer für die API).
