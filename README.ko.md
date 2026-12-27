# Zotero Vim Plus

[English](README.md) · [简体中文](README.zh-CN.md) · [Español](README.es-ES.md) · [日本語](README.ja.md) · 한국어 · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md) · [Русский](README.ru.md)

Vim 스타일 키로 논문을 읽고 PDF에 주석을 단 뒤 Zotero의 서식 있는 노트를 편집할 수 있습니다.
macOS, Linux, Windows의 **Zotero 7–11**을 지원합니다.

[Zotero Vim Plus 공식 웹사이트](https://zorrostardust.github.io/zotero-vim-plus/ko/)에서 시연을 보고 플러그인을 내려받거나 9개 언어로 제공되는 가이드를 읽을 수 있습니다.

[XPI 내려받기](https://github.com/ZorroStardust/zotero-vim-plus/releases/latest/download/zoetero-vim-plus.xpi) ·
[빠른 시작](docs/ko/README.md) ·
[문서 목록](docs/README.md) ·
[릴리스](https://github.com/ZorroStardust/zotero-vim-plus/releases)

[![Zotero Vim Plus 무음 시연](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/ko.gif)](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/ko.gif)

**[v2.2.0](https://github.com/ZorroStardust/zotero-vim-plus/releases/tag/v2.2.0)** · 원본 PDF에서 `Space f r`로 인용 문헌을 검색하고 `[r` / `]r`로 본문의 인용 위치를 이동합니다. `Space z g`로 3×3 미리보기를 열고 `Space z p`로 페이지 전체에, `Space z w`로 너비에 맞춥니다.

## 설치

`zoetero-vim-plus.xpi`를 내려받습니다. Zotero에서 **도구 → 플러그인**을 열고 톱니바퀴 메뉴에서
파일로 설치하는 항목을 선택합니다. XPI 파일을 선택한 뒤 재시작 안내가 나오면 Zotero를 다시 시작하세요.

PDF를 열고 페이지를 클릭한 뒤 `j` / `k`로 스크롤하세요. `Space`를 누른 다음 `/`를 누르면
단축키를 확인할 수 있습니다. 처음으로 텍스트를 강조하려면 [주석 가이드](docs/ko/README.md#annotate-pdfs)를 따라 해 보세요.

## 사용 가이드

[PDF 읽기와 탐색](docs/ko/README.md#read-pdfs) ·
[텍스트 선택과 주석](docs/ko/README.md#annotate-pdfs) ·
[문헌 검색과 정리](docs/ko/README.md#manage-library) ·
[Zotero 노트 편집](docs/ko/README.md#edit-notes) ·
[단축키 확인과 변경](docs/ko/README.md#shortcuts) ·
[문제 해결](docs/ko/README.md#troubleshooting)

## 개발

[소스에서 빌드](docs/development.md#building-from-source) ·
[아키텍처 설명](docs/development.md#architecture-notes) ·
[이전 전체 README(영어)](docs/archive/README.md) ·
[문제 신고](https://github.com/ZorroStardust/zotero-vim-plus/issues)

## 감사의 말과 라이선스

Zotero Vim Plus는 Alex Fink의 [zotero-vim](https://codeberg.org/finktank/zotero-vim)를 포크한 프로젝트입니다.
[Zotero Neo](https://github.com/zhongyangchuwu/Zotero-Neo)는 Vim Plus를 바탕으로 개발되었으며, 일부 기능은 이후 Vim Plus에도 도입되었습니다.
두 프로젝트와 기여자 여러분께 감사드립니다.

[GNU Affero General Public License v3.0](LICENSE)에 따라 배포됩니다.
