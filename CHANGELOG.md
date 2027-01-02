# Changelog

## 0.2.3

- The selection toolbar now stays visible while scrolling long lists and keeps **Undo move** within reach after a move.
- Added batch **Tags** for selected bookmarks, with explicit add and remove modes.
- Added **AKANE Icons**: a gallery of 84 packaged Mono and Flat icons in the Add and Edit bookmark icon field, with search and light/dark variants.
- Fixed the toolbar popup width in Firefox so both action buttons remain visible.

## 0.2.2 — Development preview

- Explicitly disabled extension access in Firefox private windows.
- Made manager and popup module imports explicit for validation, without changing normal-window functionality or permissions.
- Clarified the private-browsing restriction in the documentation and added a short animated theme preview to the README.

## 0.2.1 — Development preview

- Improved desktop navigation so folder and category names remain readable at smaller window sizes.
- Refined the compact-window layout and controls while preserving the full desktop workspace.
- Added an individual local page-icon chooser, improved the Firefox HTML icon import guidance, and clarified quick-save fallback behavior without adding browser permissions or network requests.
- Improved the public documentation with desktop and compact-window screenshots.
- Firefox Desktop remains the supported platform. This is an unsigned preview.

## 0.2.0 — Development candidate

- Improved bookmark creation with clear URL validation and an inline destination-folder creator.
- Added top-level category shortcuts backed by native Firefox folders, without changing protected roots.
- Added local Lucide interface icons and optional import of embedded page icons from Firefox HTML exports.
- Retained offline bookmark search, drag-and-drop, move undo, backups, import/export, and customizable appearance.
- No data collection, external icon requests or additional browser permissions.

## 0.1.0 — Initial development candidate

- Introduced the native Firefox bookmark manager, local search, safe folder moves, and customizable appearance.
