# Privacy Policy — AKANE Bookmark Manager

**Commitment:** AKANE Bookmark Manager does not collect, transmit, sell, share for advertising, or monetize user data. We will not introduce data collection or sale in future versions.

## Information processed locally

The extension uses your browser's native bookmark API to read and, on your request, create, edit, move or delete bookmarks and folders. Titles and addresses are processed locally for search and duplicate detection. Tags, favorites, pinned category IDs, appearance preferences and optional local page icons are stored in the extension's local browser storage. Category shortcuts refer to existing native folders and do not create new protected browser roots. The quick-save action reads the active page title and address when explicitly invoked and may reuse supported embedded icon data supplied by Firefox.

No data is sent to an AKANE server or to third-party services by the extension. When you select a Firefox HTML export to import page icons, embedded raster image data is matched locally against existing URLs. Remote icon links are ignored, and the icon import does not alter native bookmarks. You may also select a small raster image from your own device in the bookmark editor. Images remain in local browser storage, keyed by bookmark address; bookmarks sharing an address share its local icon. Replacing or removing an icon requires explicitly saving the change. There are no analytics, tracking, advertising, remote assets, external favicon lookups, AI services, or accounts required to use it.

## Private browsing

AKANE is not available in Firefox private windows. Firefox is instructed not to allow this extension to run in private browsing, including through private-window permission preferences. As a result, AKANE's bookmark, active-page and extension-local storage operations are unavailable in a private window. Use a regular Firefox window for AKANE. Firefox's own bookmark behavior is separate from the extension.

## Backups and browser sync

Exports are local files that you choose to create; they may contain private URLs and titles. Protect them and share them only intentionally. Imported files are processed locally and their accepted items are added to a new folder only after confirmation. Unsafe or unsupported URL schemes are skipped, and partial imports are retained rather than silently deleted.

Native browser bookmarks may be synchronized by Firefox if you separately enable its built-in account/sync service. That service is controlled by your browser settings and Mozilla's own policy, not by AKANE. Opening a bookmark visits its destination as an ordinary browser action.

## Removal

Uninstalling the extension does not intentionally remove native bookmarks or folders. Local extension-only preferences, tags, favorites, category shortcuts and page icons may be removed by the browser. The JSON backup preserves bookmark data and supported tags/favorites, but not every extension-only setting or cached icon. Backup files already downloaded remain under your control.
