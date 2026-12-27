# Zotero Vim Plus

[English](README.md) · [简体中文](README.zh-CN.md) · [Español](README.es-ES.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md) · Русский

Читайте и аннотируйте статьи с помощью клавиш в стиле Vim и продолжайте работу
в редакторе форматированных заметок Zotero. Поддерживаются **Zotero 7–11** на macOS, Linux и Windows.

На [официальном сайте Zotero Vim Plus](https://zorrostardust.github.io/zotero-vim-plus/ru/) можно посмотреть демонстрацию, скачать дополнение и прочитать руководства на девяти языках.

[Скачать XPI](https://github.com/ZorroStardust/zotero-vim-plus/releases/latest/download/zoetero-vim-plus.xpi) ·
[Быстрый старт](docs/ru/README.md) ·
[Документация](docs/README.md) ·
[Выпуски](https://github.com/ZorroStardust/zotero-vim-plus/releases)

[![Демонстрация Zotero Vim Plus без звука](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/ru.gif)](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/ru.gif)

**[v2.2.0](https://github.com/ZorroStardust/zotero-vim-plus/releases/tag/v2.2.0)** · В исходном PDF нажмите `Space f r`, чтобы найти источник, и переходите между его упоминаниями с помощью `[r` / `]r`. Клавиши `Space z g` открывают сетку миниатюр 3×3, `Space z p` показывают страницу целиком, а `Space z w` подгоняют её по ширине.

## Установка

Скачайте `zoetero-vim-plus.xpi`. В Zotero откройте менеджер дополнений через меню **Инструменты**,
нажмите на шестерёнку и выберите установку из файла. Укажите файл XPI и перезапустите Zotero,
если появится запрос.

Откройте PDF и щёлкните по странице. Прокручивайте клавишами `j` / `k`. Чтобы посмотреть
сочетания клавиш, нажмите `Space`, затем `/`. Для первого выделения текста воспользуйтесь
[руководством по аннотациям](docs/ru/README.md#annotate-pdfs).

## Руководство

[Чтение и навигация по PDF](docs/ru/README.md#read-pdfs) ·
[Выделение текста и аннотации](docs/ru/README.md#annotate-pdfs) ·
[Поиск и организация статей](docs/ru/README.md#manage-library) ·
[Редактирование заметок Zotero](docs/ru/README.md#edit-notes) ·
[Просмотр и настройка сочетаний клавиш](docs/ru/README.md#shortcuts) ·
[Решение проблем](docs/ru/README.md#troubleshooting)

## Разработка

[Сборка из исходного кода](docs/development.md#building-from-source) ·
[Описание архитектуры](docs/development.md#architecture-notes) ·
[Прежний полный README (на английском)](docs/archive/README.md) ·
[Сообщить о проблеме](https://github.com/ZorroStardust/zotero-vim-plus/issues)

## Благодарности и лицензия

Zotero Vim Plus начинался как форк [zotero-vim](https://codeberg.org/finktank/zotero-vim) Алекса Финка.
[Zotero Neo](https://github.com/zhongyangchuwu/Zotero-Neo) вырос из Vim Plus, и некоторые его функции позже вошли в Vim Plus.
Спасибо обоим проектам и их участникам.

Распространяется на условиях [GNU Affero General Public License v3.0](LICENSE).
