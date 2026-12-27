---
lang: de
permalink: /de/manual.html
---
# Anleitung zu Zotero Vim Plus

[Sprachen](../README.md) · [Projekt](https://github.com/ZorroStardust/zotero-vim-plus/blob/main/README.de.md)

## Installation und Sprache

Lade die [XPI-Datei](https://github.com/ZorroStardust/zotero-vim-plus/releases/latest/download/zoetero-vim-plus.xpi) herunter. Öffne in Zotero über das Menü **Extras** die Add-on-Verwaltung und installiere die Datei über das Zahnradmenü. Zotero 7–11 wird unterstützt. Wähle Deutsch in den Zotero-Einstellungen unter **Zotero Vim Plus → Allgemein → Sprache**.

<a id="read-pdfs"></a>

## PDFs lesen und navigieren

Klicke in die Seite. Mit `j` / `k` scrollst du, mit `h` / `l` wechselst du die Seite. Suche mit `/`, bestätige mit `Enter` und wechsle zwischen Treffern mit `n` / `N`. Mit `Space f h` durchsuchst du die Gliederung, mit `Space f g` die Bild- und Tabellenbeschriftungen. `f` zeigt Hinweise für sichtbare Links und Anmerkungen. Zum Ändern des PDF-Designs drückst du `Space r t`, dann `f` und die angezeigten Buchstaben.

Suche im Original-PDF mit `Space f r` eine zitierte Quelle und wechsle mit `[r` / `]r` zwischen ihren Zitierstellen. `Space z g` öffnet die 3×3-Seitenvorschau, `Space z p` zeigt die ganze Seite und `Space z w` passt die Seitenbreite an.

<a id="annotate-pdfs"></a>

## Text auswählen und kommentieren

Im Original-PDF mit `zX` eine Randnotiz schreiben und mit `Strg+Enter` die Vorschau öffnen. Mit `Tab` die Position wechseln und mit `Enter` speichern.

Drücke `v` und wähle einen Hinweis, um Text zu markieren. Mit `Shift+V` kannst du sichtbaren Text eingeben und einen Treffer auswählen. Passe die Auswahl mit `h` / `j` / `k` / `l` an. Die Anzeige zeigt die Anzahl der ausgewählten Zeichen. Mit `y` kopierst du, mit `i` kommentierst du, mit `zy` markierst du gelb und mit `zY` unterstreichst du den Text. Mit eingerichtetem Translate for Zotero übersetzt `t` die Auswahl. `[a` / `]a` wechselt zur vorherigen oder nächsten Anmerkung.

<a id="manage-library"></a>

## Fachartikel finden und organisieren

Suche mit `Space f f` in der Bibliothek oder mit `Space f b` in der aktuellen Sammlung. In der Eintragsliste fügt `s` Einträge zur temporären Auswahl hinzu oder entfernt sie. Prüfe die Auswahl mit `Space s s`, bevor du mit `Space t a` oder `Space t r` Schlagwörter änderst. Mit `Space b c` erstellst du eine Lesegruppe, mit `Space b l` öffnest du sie.

<a id="edit-notes"></a>

## Zotero-Notizen bearbeiten

Öffne die Notizauswahl mit `Space n`. `Ctrl+k` zeigt Notizen zum aktuellen Eintrag, `Ctrl+j` alle Notizen. `Enter` öffnet die ausgewählte Notiz, `Shift+Enter` öffnet sie in einem eigenen Tab. `Space r n` blendet die Notizseitenleiste ein oder aus. Im Editor aktiviert `Esc` **NOTE NORMAL**. Mit `i` schreibst du und mit `Esc` kehrst du zum Normalmodus zurück.

<a id="shortcuts"></a>

## Tastenkürzel nachschlagen

`Space /` zeigt die aktiven Tastenbelegungen, `Space p` öffnet die Einstellungen. Ändere die Belegung unter **Tastenkürzel** und speichere sie mit **Tastenkürzel anwenden**.

<a id="troubleshooting"></a>

## Probleme beheben

Wenn eine Taste nicht reagiert, prüfe den aktiven Bereich und den Modus.
