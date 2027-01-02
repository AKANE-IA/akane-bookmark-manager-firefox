<p align="center">
  <img src="icons/cat-128.png" alt="AKANE black cat logo" width="96" height="96">
</p>

<h1 align="center">AKANE Bookmark Manager</h1>

<p align="center">
  A quiet, practical workspace for organizing your Firefox bookmarks.<br>
  Native bookmarks. Local-first. No accounts, telemetry, or tracking.
</p>

<p align="center">
  <strong>Firefox Desktop · Manifest V3 · Free · MIT</strong><br>
  <a href="LICENSE"><img src="docs/images/mit-license.svg" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://github.com/AKANE-IA/akane-bookmark-manager-firefox/releases">Releases</a> ·
  <a href="#features">Features</a> ·
  <a href="#try-the-extension">Try it</a> ·
  <a href="PRIVACY.md">Privacy</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

![AKANE Bookmark Manager in a wide Firefox window, with category navigation, a bookmark collection, search, and organization controls](docs/images/desktop.png)

*The desktop workspace uses Firefox's native bookmark collection, shown here with demonstration data.*

## Features

| Organize | Find |
| --- | --- |
| **Native folders and categories.** Browse your folder hierarchy, create folders, and pin writable folders as top-level shortcuts in **My categories**. | **Fast local search.** Search bookmark titles, addresses, domains, tags, and folder paths. Check duplicate matches before saving. |
| **Move without friction.** Drag bookmarks, multiple selections, or whole folders into another folder. Use the Move action when you prefer not to drag. | **Save smarter.** Add a bookmark using a full address or a bare domain, and create a destination folder from the editor without losing your draft. |
| **Favorites, tags and recent items.** Give your collection a second way to browse beyond its folder structure, and add or remove tags across selected bookmarks. | **Your preferred view.** Switch between list and grid, sort bookmarks, and use light, dark, or system appearance with a custom accent. |
| **Local backups.** Export standard bookmark HTML or a JSON backup. Preview an import, choose the parent, and add the reviewed items as a separate folder. | **Page icons.** Pick from 84 original AKANE icons with light and dark variants, use a local image, or import compatible icons from a locally exported Firefox HTML bookmark file. |

## Built for your desktop

The full-tab manager adapts to wide and compact Firefox windows. Navigation, search, and editing stay within a single workspace, with a dedicated toolbar shortcut to open the manager or save the active page.

![AKANE Bookmark Manager in a narrower desktop window, with the compact navigation and readable bookmark list](docs/images/compact.png)

*Compact-window layout — the same bookmark manager, designed for smaller desktop viewports.*

### Make it yours

![Animated theme preview showing the real AKANE desktop interface switching between light, dark, coral, matcha, sky blue, and lavender appearances](docs/images/themes.gif)

*Choose light or dark mode and your own accent color in Settings. Demonstration bookmarks only.*

## Try the extension

**Recommended installation:** Install [AKANE Bookmark Manager from Firefox Add-ons (AMO)](https://addons.mozilla.org/addon/akane-bookmark-manager/). Firefox handles signed updates automatically. The ZIP files on GitHub Releases are unsigned development packages for temporary testing.

1. Download the extension ZIP from [GitHub Releases](https://github.com/AKANE-IA/akane-bookmark-manager-firefox/releases), not the automatically generated source-code archive.
2. For a safe first test, use a separate Firefox profile or make a native bookmark backup.
3. In Firefox, open `about:debugging#/runtime/this-firefox`.
4. Select **Load Temporary Add-on** and choose the extension ZIP. Alternatively, extract the ZIP and select its `manifest.json`.
5. Open the AKANE toolbar icon, then choose **Open manager**.

Firefox removes a temporary extension when the browser restarts. You can load it again without disabling browser security settings. See [Mozilla's temporary installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) for details.

**Private windows:** AKANE is disabled in Firefox private windows and cannot be granted private-window access. Use a regular Firefox window to manage and save bookmarks.

**Compatibility:** Firefox Desktop only (the desktop layout is sized for multiple window resolutions). Firefox for Android does not currently expose the [Bookmarks WebExtension API](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/bookmarks) used by AKANE. Chrome is not supported by this edition.

## Page icons without tracking

Firefox's bookmark extension API does not expose all cached site icons. AKANE deliberately avoids sending your bookmarked addresses to external favicon services.

To bring over available site icons:

1. Open Firefox's Bookmarks Library (`Ctrl+Shift+O` on Windows/Linux).
2. Use **Import and Backup → Export Bookmarks to HTML** and save the file locally.
3. In the AKANE manager, open **Page icons** in the sidebar, or **Import / export → Import page icons**.
4. Choose the HTML file, review matching icons, and confirm.

Choose the HTML file exported by Firefox itself, rather than a backup exported by AKANE. Only supported embedded raster images for existing bookmark addresses are used. This does not restore, move, create, or delete any bookmarks. AKANE ignores remote image links; missing or unsupported icons retain a local fallback.

For individual bookmarks, open the Add or Edit bookmark editor and use **Choose from AKANE Icons** under **Page icon**. Search 84 bundled icons or filter by Mono and Flat collections. The preview adapts to the theme and is applied on save. You can also choose a local PNG, ICO, JPEG, GIF, or WebP image. Use **Use default icon** to remove a locally saved icon for that exact address, or **Keep current icon** to cancel a pending icon change before saving. Bookmarks with the same address share the saved icon. Custom page icons and AKANE icon choices stay in extension-local storage; bookmark backups do not currently carry these choices.

**Save this page** can also reuse a compatible embedded icon when Firefox supplies one; if none is available, you can use the local icon options above. There are no automatic requests to the bookmarked sites or to external icon providers.

## Safe by design

- **Native structure:** AKANE does not replace your bookmarks database or modify Firefox's protected root folders. Unpinning a category keeps its original folder.
- **Checked moves:** invalid destinations and folder cycles are rejected. **Undo move** applies to the last successful move in the current session only when the relevant structure remains unchanged.
- **Explicit deletion:** destructive operations require confirmation; a deleted bookmark cannot be restored through move undo.
- **Reviewed imports:** HTML/JSON imports add to a new folder rather than overwriting your existing collection. Unsupported or unsafe addresses are skipped.
- **Private-window exclusion:** AKANE does not run in private browsing windows, so its bookmark and local-storage actions cannot be used there.
- **Minimal permissions:** `bookmarks` manages Firefox bookmarks, `storage` keeps extension-local preferences and metadata, and `activeTab` reads the current page only when explicitly requested through the toolbar action.

## Privacy

AKANE does not collect, transmit, sell, or monetize user data. There are no analytics, accounts, advertisements, remote assets, AI services, or external favicon requests.

Your native bookmarks remain in Firefox; tags, favorites, pinned category shortcuts, appearance settings, and optional local page icons are stored in the extension's local browser storage. Firefox's own optional Sync service is separate.

Read the full [Privacy Policy](PRIVACY.md).

## Development and contributions

The extension uses JavaScript, HTML, CSS, and native WebExtension APIs, with no external runtime dependencies. To run the local unit tests from the source directory:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open `http://127.0.0.1:8765/tests/index.html` in Firefox. Automated fixtures use synthetic data. Test operations that modify bookmarks in a disposable Firefox profile.

Bug reports and feature requests are welcome through [GitHub Issues](https://github.com/AKANE-IA/akane-bookmark-manager-firefox/issues). Submit changes through pull requests. Please never include private bookmark exports or personal URLs in reports.

## License and credits

AKANE Bookmark Manager is open-source software released under the [MIT License](LICENSE). Use, modify, and redistribute it in accordance with the license.

Interface icons include a vendored subset of [Lucide](https://lucide.dev/) under their upstream license notices; see [the bundled notices](icons/lucide/NOTICE.md) and [license text](icons/lucide/LICENSE.txt). AKANE's cat artwork is part of the project.

Built by **AKANE & Miquiliztli**.
