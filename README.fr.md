# Zotero Vim Plus

[English](README.md) · [简体中文](README.zh-CN.md) · [Español](README.es-ES.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · Français · [Italiano](README.it.md) · [Deutsch](README.de.md) · [Русский](README.ru.md)

Lisez et annotez des articles, puis modifiez vos notes avec mise en forme dans Zotero
à l’aide de raccourcis inspirés de Vim. Compatible avec **Zotero 7 à 11** sur macOS, Linux et Windows.

Le [site officiel de Zotero Vim Plus](https://zorrostardust.github.io/zotero-vim-plus/fr/) permet de voir la démonstration, de télécharger l’extension et de consulter les guides en neuf langues.

[Télécharger le XPI](https://github.com/ZorroStardust/zotero-vim-plus/releases/latest/download/zoetero-vim-plus.xpi) ·
[Prise en main](docs/fr/README.md) ·
[Documentation](docs/README.md) ·
[Versions](https://github.com/ZorroStardust/zotero-vim-plus/releases)

[![Démonstration de Zotero Vim Plus sans son](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/fr.gif)](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/fr.gif)

**[v2.2.0](https://github.com/ZorroStardust/zotero-vim-plus/releases/tag/v2.2.0)** · Dans le PDF original, recherchez une référence avec `Space f r`, puis parcourez ses citations avec `[r` / `]r`. Utilisez `Space z g` pour afficher les vignettes en grille 3×3, `Space z p` pour voir la page entière et `Space z w` pour ajuster la largeur.

## Installation

Téléchargez `zoetero-vim-plus.xpi`. Dans Zotero, ouvrez le gestionnaire d’extensions depuis le menu **Outils**,
cliquez sur la roue dentée et choisissez l’installation depuis un fichier. Sélectionnez le XPI,
puis redémarrez Zotero si vous y êtes invité.

Ouvrez un PDF et cliquez dans la page. Utilisez `j` / `k` pour défiler, ou appuyez
sur `Space`, puis sur `/` pour consulter les raccourcis. Pour réaliser votre premier surlignage,
suivez le [guide des annotations](docs/fr/README.md#annotate-pdfs).

## Guide utilisateur

[Lire et parcourir des PDF](docs/fr/README.md#read-pdfs) ·
[Sélectionner du texte et annoter](docs/fr/README.md#annotate-pdfs) ·
[Chercher et organiser des articles](docs/fr/README.md#manage-library) ·
[Modifier les notes Zotero](docs/fr/README.md#edit-notes) ·
[Consulter et modifier les raccourcis](docs/fr/README.md#shortcuts) ·
[Résoudre un problème](docs/fr/README.md#troubleshooting)

## Développement

[Compiler à partir du code source](docs/development.md#building-from-source) ·
[Notes d’architecture](docs/development.md#architecture-notes) ·
[Ancien README complet (en anglais)](docs/archive/README.md) ·
[Signaler un problème](https://github.com/ZorroStardust/zotero-vim-plus/issues)

## Crédits et licence

Zotero Vim Plus est issu d’une dérivation de [zotero-vim](https://codeberg.org/finktank/zotero-vim), créé par Alex Fink.
[Zotero Neo](https://github.com/zhongyangchuwu/Zotero-Neo) est à son tour issu de Vim Plus, qui a ensuite intégré certaines de ses fonctionnalités.
Merci aux deux projets et à leurs contributeurs.

Distribué sous licence [GNU Affero General Public License v3.0](LICENSE).
