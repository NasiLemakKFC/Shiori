# Graph Report - C:\Users\USER\Desktop\IOS App  (2026-12-17)

## Corpus Check
- 92 files · ~123,310 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 778 nodes · 1712 edges · 39 communities
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 40 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Tracker Sync & Auth|Tracker Sync & Auth]]
- [[_COMMUNITY_Vault Auth & Biometrics|Vault Auth & Biometrics]]
- [[_COMMUNITY_SQLite Chapter & Category Repos|SQLite Chapter & Category Repos]]
- [[_COMMUNITY_Library & Category Management|Library & Category Management]]
- [[_COMMUNITY_Chapter Download Manager|Chapter Download Manager]]
- [[_COMMUNITY_HTML Parsing & OmegaScans Source|HTML Parsing & OmegaScans Source]]
- [[_COMMUNITY_Motion & Haptic Primitives|Motion & Haptic Primitives]]
- [[_COMMUNITY_SQLite Client & History Repo|SQLite Client & History Repo]]
- [[_COMMUNITY_Shared UI Cards & Filters|Shared UI Cards & Filters]]
- [[_COMMUNITY_Download Store & Repo|Download Store & Repo]]
- [[_COMMUNITY_AsuraScans Source Adapter|AsuraScans Source Adapter]]
- [[_COMMUNITY_MGeko Source Adapter|MGeko Source Adapter]]
- [[_COMMUNITY_MangaForFree Source Adapter|MangaForFree Source Adapter]]
- [[_COMMUNITY_Reader Container & Overlay|Reader Container & Overlay]]
- [[_COMMUNITY_MangaKakalot Source Adapter|MangaKakalot Source Adapter]]
- [[_COMMUNITY_MangaDistrict Source Adapter|MangaDistrict Source Adapter]]
- [[_COMMUNITY_Manga Detail Screen|Manga Detail Screen]]
- [[_COMMUNITY_RTL Reader & Image Cache|RTL Reader & Image Cache]]
- [[_COMMUNITY_Library & Updates Screens|Library & Updates Screens]]
- [[_COMMUNITY_Webtoon Vertical Reader|Webtoon Vertical Reader]]
- [[_COMMUNITY_Source Registry & Global Search|Source Registry & Global Search]]
- [[_COMMUNITY_Reader Settings Sheet|Reader Settings Sheet]]
- [[_COMMUNITY_HTTP Client & Cloudflare Detection|HTTP Client & Cloudflare Detection]]
- [[_COMMUNITY_Reading History Screen|Reading History Screen]]
- [[_COMMUNITY_More & App Settings Screen|More & App Settings Screen]]
- [[_COMMUNITY_Reader Route & Progress State|Reader Route & Progress State]]
- [[_COMMUNITY_App Screens & Store Wiring|App Screens & Store Wiring]]
- [[_COMMUNITY_Root Layout & Vault Auto-Lock|Root Layout & Vault Auto-Lock]]
- [[_COMMUNITY_Library Display Options Sheet|Library Display Options Sheet]]
- [[_COMMUNITY_Browse Screen & Preferences|Browse Screen & Preferences]]
- [[_COMMUNITY_Source Cookie Repository|Source Cookie Repository]]
- [[_COMMUNITY_Source Catalog Screen|Source Catalog Screen]]
- [[_COMMUNITY_SQLite Schema & Migrations|SQLite Schema & Migrations]]
- [[_COMMUNITY_Animated Tab Bar Layout|Animated Tab Bar Layout]]
- [[_COMMUNITY_Downloads Screen & Cover Helper|Downloads Screen & Cover Helper]]
- [[_COMMUNITY_Page Preloader & Memory Helpers|Page Preloader & Memory Helpers]]
- [[_COMMUNITY_Reader HUD Controls|Reader HUD Controls]]
- [[_COMMUNITY_Cloudflare WebView Challenge Modal|Cloudflare WebView Challenge Modal]]
- [[_COMMUNITY_Expo Agent Guidelines|Expo Agent Guidelines]]

## God Nodes (most connected - your core abstractions)
1. `getDb()` - 64 edges
2. `makeMangaKey()` - 37 edges
3. `decodeHtmlEntities()` - 23 edges
4. `runInTransaction()` - 21 edges
5. `useVaultStore` - 17 edges
6. `executeChapterDownload()` - 15 edges
7. `resolveUrl()` - 15 edges
8. `extractSourceMangaId()` - 14 edges
9. `makeChapterKey()` - 14 edges
10. `Chapter` - 14 edges

## Surprising Connections (you probably didn't know these)
- `getCoverSource()` --calls--> `getSourceById()`  [INFERRED]
  app/downloads.tsx → src/sources/registry.ts
- `BrowseScreen()` --calls--> `useVaultStore`  [INFERRED]
  app/(tabs)/browse.tsx → src/store/useVaultStore.ts
- `HistoryScreen()` --calls--> `useVaultStore`  [INFERRED]
  app/(tabs)/history.tsx → src/store/useVaultStore.ts
- `LibraryScreen()` --calls--> `getSourceById()`  [INFERRED]
  app/(tabs)/index.tsx → src/sources/registry.ts
- `MoreScreen()` --calls--> `useVaultStore`  [INFERRED]
  app/(tabs)/more.tsx → src/store/useVaultStore.ts

## Communities (39 total, 0 thin omitted)

### Community 0 - "Tracker Sync & Auth"
Cohesion: 0.05
Nodes (88): getPendingSyncTracks(), getTrack(), makeTrackKey(), MangaTrackerRow, mapTrackerRow(), parseTrackerId(), parseTrackerStatus(), updateTrackFields() (+80 more)

### Community 1 - "Vault Auth & Biometrics"
Cohesion: 0.07
Nodes (40): BiometricKind, BiometricToggleResult, clearSessionExpiryTimer(), detectBiometrics(), isMissingFaceIdUsageError(), isRunningInExpoGoIos(), mapBiometricErrorMessage(), scheduleSessionExpiry() (+32 more)

### Community 2 - "SQLite Chapter & Category Repos"
Cohesion: 0.12
Nodes (40): reorderCategories(), setMangaCategories(), ChapterRow, ChapterUpdateItem, ChapterUpdateRow, getChapters(), getRecentUpdates(), getResumeChapter() (+32 more)

### Community 3 - "Library & Category Management"
Cohesion: 0.07
Nodes (31): AddToLibraryModalProps, DESTINATION_OPTIONS, DestinationKey, styles, CategoryRow, createCategory(), deleteCategory(), generateCategoryId() (+23 more)

### Community 4 - "Chapter Download Manager"
Cohesion: 0.13
Nodes (36): deleteDownloadRecord(), getDownloadById(), updateDownloadProgress(), buildPageFileName(), calculateChapterStorageBytes(), calculateDirectoryBytes(), cancelChapterDownload(), cancelledIds (+28 more)

### Community 5 - "HTML Parsing & OmegaScans Source"
Cohesion: 0.08
Nodes (29): parseAltTitles(), decodeHtmlEntities(), stripHtml(), cleanMgekoChapterTitle(), cleanMgekoSynopsis(), fetchMgekoGenres(), apiOptions(), fetchOmegaTags() (+21 more)

### Community 6 - "Motion & Haptic Primitives"
Cohesion: 0.09
Nodes (17): AnimatedPanelProps, AnimatedPressableProps, HapticKind, ReanimatedPressable, AnimatedSegmentedControlProps, SegmentedOption, styles, AnimatedSheetProps (+9 more)

### Community 7 - "SQLite Client & History Repo"
Cohesion: 0.12
Nodes (20): checkpointDbAsync(), checkpointDbSync(), closeDb(), getDbSync(), SQLiteTransactionExecutor, txQueue, clearHistory(), deduplicateHistory() (+12 more)

### Community 8 - "Shared UI Cards & Filters"
Cohesion: 0.07
Nodes (15): EmptyStateProps, styles, MangaCard, MangaCardProps, SOURCE_MONOGRAM_MAP, styles, ORDER_OPTIONS, SortOrder (+7 more)

### Community 9 - "Download Store & Repo"
Cohesion: 0.11
Nodes (24): DownloadedChapterRow, getAllDownloads(), getCompletedDownloadCountsByManga(), getDownloadedChapter(), getDownloadedChaptersForManga(), getTotalDownloadStorageBytes(), mapDownloadRow(), parseDownloadStatus() (+16 more)

### Community 10 - "AsuraScans Source Adapter"
Cohesion: 0.09
Nodes (22): ASURA_FALLBACK_GENRES, ASURA_SORT_MAP, ASURA_SORTS, ASURA_STATUS_MAP, ASURA_STATUSES, ASURA_TYPE_SET, ASURA_TYPES, asuraApiOptions() (+14 more)

### Community 11 - "MGeko Source Adapter"
Cohesion: 0.15
Nodes (21): extractSlug(), fetchBrowse(), MGEKO_FALLBACK_GENRES, MGEKO_SORT_MAP, MGEKO_SORTS, MGEKO_STATUS_SET, MGEKO_STATUSES, MGEKO_TYPE_SET (+13 more)

### Community 12 - "MangaForFree Source Adapter"
Cohesion: 0.14
Nodes (19): parseChapterNumber(), parseDateToMs(), resolveUrl(), extractChapterId(), extractImageAttr(), extractSlug(), fetchMangaForFreeGenres(), isUsableUrl() (+11 more)

### Community 13 - "Reader Container & Overlay"
Cohesion: 0.15
Nodes (12): ReaderContainer(), ReaderContainerProps, styles, useReaderMemoryGuard(), ReaderOverlay, ReaderOverlayProps, ReaderTintPreset, styles (+4 more)

### Community 14 - "MangaKakalot Source Adapter"
Cohesion: 0.15
Nodes (13): buildMangaUrl(), detectHasNextPage(), extractMangaSlug(), fetchListingPage(), getBestImageSrc(), JsonLdBook, KK_GENRES, KK_SORT_MAP (+5 more)

### Community 15 - "MangaDistrict Source Adapter"
Cohesion: 0.15
Nodes (13): extractImageAttr(), extractSlug(), fetchMangaDistrictGenres(), isUsableUrl(), mangaDistrictSource, MD_FALLBACK_GENRES, MD_SORT_MAP, MD_SORTS (+5 more)

### Community 16 - "Manga Detail Screen"
Cohesion: 0.17
Nodes (13): CHAPTER_SORT_OPTIONS, ChapterRow, ChapterRowProps, ChapterSortOrder, formatChapterDate(), formatStatusLabel(), FullScreenCoverModal, FullScreenCoverModalProps (+5 more)

### Community 17 - "RTL Reader & Image Cache"
Cohesion: 0.15
Nodes (12): MangaRtlReader, MangaRtlReaderHandle, MangaRtlReaderProps, MangaSlideItem, styles, ZoomableMangaPage, ZoomableMangaPageProps, clearReaderImageMemoryCache() (+4 more)

### Community 18 - "Library & Updates Screens"
Cohesion: 0.15
Nodes (7): CategoryModalMode, CategoryModalProps, styles, styles, styles, UpdateSection, LibraryManga

### Community 19 - "Webtoon Vertical Reader"
Cohesion: 0.14
Nodes (12): aspectRatioCache, cacheAspectRatio(), getInitialRatio(), ReaderChapterChunk, styles, WebtoonChapterDivider, WebtoonChapterDividerProps, WebtoonPanelItem (+4 more)

### Community 20 - "Source Registry & Global Search"
Cohesion: 0.14
Nodes (10): asuraScansSource, mangaForFreeSource, mangaKakalotSource, mgekoSource, omegaScansSource, GlobalSearchSourceResult, SOURCE_MAP, SOURCES (+2 more)

### Community 21 - "Reader Settings Sheet"
Cohesion: 0.17
Nodes (12): CROP_BORDER_OPTIONS, DIM_PRESET_OPTIONS, dimLevelToPresetKey(), DimPresetKey, PRELOAD_SEGMENT_OPTIONS, PreloadOptionKey, PreloadPageCount, ReaderSettingsSheet() (+4 more)

### Community 22 - "HTTP Client & Cloudflare Detection"
Cohesion: 0.26
Nodes (11): CF_BODY_MARKERS, CookieProvider, getCookieForSource(), hasCloudflareMitigatedHeader(), isCloudflareChallengeBody(), NAMED_HTML_ENTITIES, sourceFetch(), sourceFetchJson() (+3 more)

### Community 23 - "Reading History Screen"
Cohesion: 0.17
Nodes (7): useHistoryStore, HistoryScope, HistoryScreen(), HistorySection, SCOPE_OPTIONS, styles, HistoryEntry

### Community 24 - "More & App Settings Screen"
Cohesion: 0.2
Nodes (10): CROP_BORDER_OPTIONS, MoreScreen(), normalizePreloadValue(), normalizeTimeoutValue(), PRELOAD_OPTIONS, PreloadValue, READING_MODE_OPTIONS, styles (+2 more)

### Community 25 - "Reader Route & Progress State"
Cohesion: 0.22
Nodes (6): parseInitialPage(), PendingProgress, ReaderScreen(), readParam(), styles, useSettingsStore

### Community 26 - "App Screens & Store Wiring"
Cohesion: 0.22
Nodes (11): DownloadsScreen(), CategoryModal(), LibraryDisplaySheet(), formatDownloadBytes(), useDownloadStore, useLibraryStore, useVaultStore, LibraryScreen() (+3 more)

### Community 27 - "Root Layout & Vault Auto-Lock"
Cohesion: 0.2
Nodes (4): AppShell(), styles, useVaultAutoLock(), VaultAutoLockResult

### Community 28 - "Library Display Options Sheet"
Cohesion: 0.2
Nodes (9): ColumnKey, DISPLAY_MODE_OPTIONS, GRID_COLUMN_OPTIONS, LibraryDisplaySheetProps, SORT_BY_OPTIONS, SORT_DIR_OPTIONS, SortDir, STATUS_OPTIONS (+1 more)

### Community 29 - "Browse Screen & Preferences"
Cohesion: 0.22
Nodes (5): useBrowsePrefsStore, BrowseScreen(), CloudflareTarget, SOURCE_BADGE_META, styles

### Community 30 - "Source Cookie Repository"
Cohesion: 0.28
Nodes (8): clearCookies(), getAllCookies(), getCookieHeader(), getCookies(), mapCookieRow(), saveCookies(), SourceCookieRow, SourceCookieEntry

### Community 31 - "Source Catalog Screen"
Cohesion: 0.29
Nodes (7): CATALOG_TAB_OPTIONS, CatalogCard, CatalogCardProps, CatalogTab, readParam(), SourceCatalogScreen(), styles

### Community 32 - "SQLite Schema & Migrations"
Cohesion: 0.25
Nodes (7): CREATE_INDEX_STATEMENTS, CREATE_TABLE_STATEMENTS, FULL_SCHEMA_SQL, initializeSchema(), PRAGMA_STATEMENTS, SQLiteExecutor, TABLES

### Community 33 - "Animated Tab Bar Layout"
Cohesion: 0.33
Nodes (4): AnimatedTabIcon(), AnimatedTabIconProps, resolveIconColor(), styles

### Community 34 - "Downloads Screen & Cover Helper"
Cohesion: 0.29
Nodes (4): DownloadsTab, getCoverSource(), styles, getSourceById()

### Community 35 - "Page Preloader & Memory Helpers"
Cohesion: 0.29
Nodes (3): isLikelyAnimatedImageUrl(), UsePagePreloaderOptions, UsePagePreloaderResult

### Community 36 - "Reader HUD Controls"
Cohesion: 0.29
Nodes (6): HEADER_BUTTON_HIT_SLOP, MODE_PILL_HIT_SLOP, ReaderHud(), ReaderHudProps, styles, ReadingMode

### Community 37 - "Cloudflare WebView Challenge Modal"
Cohesion: 0.4
Nodes (5): CloudflareWebViewModal(), CloudflareWebViewModalProps, CookieCapturePayload, extractDisplayHost(), styles

### Community 38 - "Expo Agent Guidelines"
Cohesion: 0.5
Nodes (5): Continuous Native Generation (CNG), EAS Cloud Builds and Updates, Expo CLI Workflow, Expo/React Native Guidelines, Expo Router Navigation

## Knowledge Gaps
- **271 isolated node(s):** `DownloadsTab`, `styles`, `styles`, `SOURCE_BADGE_META`, `CloudflareTarget` (+266 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `getDb()` connect `SQLite Chapter & Category Repos` to `Tracker Sync & Auth`, `Library & Category Management`, `Chapter Download Manager`, `SQLite Client & History Repo`, `Download Store & Repo`, `Source Cookie Repository`?**
  _High betweenness centrality (0.047) - this node is a cross-community bridge._
- **Why does `useVaultStore` connect `App Screens & Store Wiring` to `Vault Auth & Biometrics`, `Library & Category Management`, `SQLite Client & History Repo`, `Download Store & Repo`, `Manga Detail Screen`, `Reading History Screen`, `More & App Settings Screen`, `Reader Route & Progress State`, `Root Layout & Vault Auto-Lock`, `Browse Screen & Preferences`?**
  _High betweenness centrality (0.040) - this node is a cross-community bridge._
- **Why does `Chapter` connect `MGeko Source Adapter` to `SQLite Chapter & Category Repos`, `HTML Parsing & OmegaScans Source`, `Shared UI Cards & Filters`, `AsuraScans Source Adapter`, `MangaForFree Source Adapter`, `Reader Container & Overlay`, `MangaKakalot Source Adapter`, `MangaDistrict Source Adapter`, `Manga Detail Screen`, `Webtoon Vertical Reader`, `Reader Route & Progress State`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Are the 9 inferred relationships involving `useVaultStore` (e.g. with `DownloadsScreen()` and `BrowseScreen()`) actually correct?**
  _`useVaultStore` has 9 INFERRED edges - model-reasoned connections that need verification._
- **What connects `DownloadsTab`, `styles`, `styles` to the rest of the system?**
  _271 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Tracker Sync & Auth` be split into smaller, more focused modules?**
  _Cohesion score 0.05 - nodes in this community are weakly interconnected._
- **Should `Vault Auth & Biometrics` be split into smaller, more focused modules?**
  _Cohesion score 0.07 - nodes in this community are weakly interconnected._