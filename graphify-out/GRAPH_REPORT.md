# Graph Report - C:\Users\USER\Desktop\IOS App  (2026-12-18)

## Corpus Check
- 98 files · ~207,354 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 819 nodes · 1783 edges · 36 communities
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 41 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_SQLite Repositories & Migrations|SQLite Repositories & Migrations]]
- [[_COMMUNITY_Tracker Sync & Auth|Tracker Sync & Auth]]
- [[_COMMUNITY_Download Manager & Storage|Download Manager & Storage]]
- [[_COMMUNITY_Vault Auth & App Settings|Vault Auth & App Settings]]
- [[_COMMUNITY_Motion & Haptic Primitives|Motion & Haptic Primitives]]
- [[_COMMUNITY_AsuraScans Source Adapter|AsuraScans Source Adapter]]
- [[_COMMUNITY_OmegaScans Source Adapter|OmegaScans Source Adapter]]
- [[_COMMUNITY_Library & Migration Modals|Library & Migration Modals]]
- [[_COMMUNITY_HTML Parsing & MGeko Helpers|HTML Parsing & MGeko Helpers]]
- [[_COMMUNITY_Manga Cards, Overflow & WebView|Manga Cards, Overflow & WebView]]
- [[_COMMUNITY_Root Shell & Screen Wiring|Root Shell & Screen Wiring]]
- [[_COMMUNITY_Reader Overlay & Settings Sheet|Reader Overlay & Settings Sheet]]
- [[_COMMUNITY_Source Catalog & Filter Sheet|Source Catalog & Filter Sheet]]
- [[_COMMUNITY_MangaForFree Source Adapter|MangaForFree Source Adapter]]
- [[_COMMUNITY_Webtoon Vertical Reader|Webtoon Vertical Reader]]
- [[_COMMUNITY_MangaKakalot Source Adapter|MangaKakalot Source Adapter]]
- [[_COMMUNITY_Source Registry & Global Search|Source Registry & Global Search]]
- [[_COMMUNITY_Manga Detail Screen|Manga Detail Screen]]
- [[_COMMUNITY_RTL Reader & Image Cache|RTL Reader & Image Cache]]
- [[_COMMUNITY_Reader Container & HUD|Reader Container & HUD]]
- [[_COMMUNITY_MangaDistrict Source Adapter|MangaDistrict Source Adapter]]
- [[_COMMUNITY_Library, Updates & Notes Modal|Library, Updates & Notes Modal]]
- [[_COMMUNITY_More Screen & Settings Store|More Screen & Settings Store]]
- [[_COMMUNITY_HTTP Client & Cloudflare Detection|HTTP Client & Cloudflare Detection]]
- [[_COMMUNITY_Library Display Options Sheet|Library Display Options Sheet]]
- [[_COMMUNITY_Reading History Screen|Reading History Screen]]
- [[_COMMUNITY_Chapter Drawer Modal|Chapter Drawer Modal]]
- [[_COMMUNITY_Reader Route & Progress State|Reader Route & Progress State]]
- [[_COMMUNITY_Source Cookie Repository|Source Cookie Repository]]
- [[_COMMUNITY_Browse Screen & Preferences|Browse Screen & Preferences]]
- [[_COMMUNITY_Page Preloader & Memory Helpers|Page Preloader & Memory Helpers]]
- [[_COMMUNITY_SQLite Schema & DDL|SQLite Schema & DDL]]
- [[_COMMUNITY_Animated Tab Bar Layout|Animated Tab Bar Layout]]
- [[_COMMUNITY_iOS Safe Animated Images Plugin|iOS Safe Animated Images Plugin]]
- [[_COMMUNITY_Cloudflare WebView Challenge Modal|Cloudflare WebView Challenge Modal]]
- [[_COMMUNITY_Expo & Graphify Agent Guidelines|Expo & Graphify Agent Guidelines]]

## God Nodes (most connected - your core abstractions)
1. `getDb()` - 68 edges
2. `makeMangaKey()` - 39 edges
3. `runInTransaction()` - 24 edges
4. `decodeHtmlEntities()` - 23 edges
5. `useVaultStore` - 17 edges
6. `extractSourceMangaId()` - 16 edges
7. `Chapter` - 16 edges
8. `makeChapterKey()` - 15 edges
9. `executeChapterDownload()` - 15 edges
10. `resolveUrl()` - 15 edges

## Surprising Connections (you probably didn't know these)
- `getCoverSource()` --calls--> `getSourceById()`  [INFERRED]
  app/downloads.tsx → src/sources/registry.ts
- `DownloadsScreen()` --calls--> `useVaultStore`  [INFERRED]
  app/downloads.tsx → src/store/useVaultStore.ts
- `BrowseScreen()` --calls--> `useVaultStore`  [INFERRED]
  app/(tabs)/browse.tsx → src/store/useVaultStore.ts
- `LibraryScreen()` --calls--> `useVaultStore`  [INFERRED]
  app/(tabs)/index.tsx → src/store/useVaultStore.ts
- `LibraryScreen()` --calls--> `useLibraryStore`  [INFERRED]
  app/(tabs)/index.tsx → src/store/useLibraryStore.ts

## Communities (36 total, 0 thin omitted)

### Community 0 - "SQLite Repositories & Migrations"
Cohesion: 0.05
Nodes (94): CategoryRow, createCategory(), deleteCategory(), generateCategoryId(), getCategories(), getMangaCategoryIds(), mapCategoryRow(), renameCategory() (+86 more)

### Community 1 - "Tracker Sync & Auth"
Cohesion: 0.05
Nodes (80): updateTrackFields(), TrackerStoreState, useTrackerStore, anilistGraphql(), AniListMediaItem, AniListMediaListStatus, buildAnilistAuthorizeUrl(), extractAnilistToken() (+72 more)

### Community 2 - "Download Manager & Storage"
Cohesion: 0.06
Nodes (69): DownloadsScreen(), DownloadsTab, getCoverSource(), styles, clearDownloadsByPrivacy(), deleteDownloadRecord(), DownloadedChapterRow, getAllDownloads() (+61 more)

### Community 3 - "Vault Auth & App Settings"
Cohesion: 0.05
Nodes (50): deleteSetting(), getSetting(), setSetting(), SettingRow, BrowsePrefsStoreState, DEFAULT_BROWSE_PREFS, PersistedBrowsePrefs, SettingsStoreState (+42 more)

### Community 4 - "Motion & Haptic Primitives"
Cohesion: 0.09
Nodes (17): AnimatedPanelProps, AnimatedPressableProps, HapticKind, ReanimatedPressable, AnimatedSegmentedControlProps, SegmentedOption, styles, AnimatedSheetProps (+9 more)

### Community 5 - "AsuraScans Source Adapter"
Cohesion: 0.09
Nodes (22): ASURA_FALLBACK_GENRES, ASURA_SORT_MAP, ASURA_SORTS, ASURA_STATUS_MAP, ASURA_STATUSES, ASURA_TYPE_SET, ASURA_TYPES, asuraApiOptions() (+14 more)

### Community 6 - "OmegaScans Source Adapter"
Cohesion: 0.09
Nodes (22): apiOptions(), fetchOmegaTags(), fetchSeriesList(), mapSeriesToSourceManga(), OMEGA_FALLBACK_GENRES, OMEGA_SORT_MAP, OMEGA_SORTS, OMEGA_STATUS_MAP (+14 more)

### Community 7 - "Library & Migration Modals"
Cohesion: 0.11
Nodes (17): AddToLibraryModalProps, DESTINATION_OPTIONS, DestinationKey, styles, CategoryModalMode, CategoryModalProps, styles, MigrateMangaModalProps (+9 more)

### Community 8 - "HTML Parsing & MGeko Helpers"
Cohesion: 0.13
Nodes (22): parseAltTitles(), decodeHtmlEntities(), resolveUrl(), stripHtml(), cleanMgekoChapterTitle(), cleanMgekoSynopsis(), extractSlug(), fetchBrowse() (+14 more)

### Community 9 - "Manga Cards, Overflow & WebView"
Cohesion: 0.1
Nodes (13): EmptyStateProps, styles, MangaCard, MangaCardProps, SOURCE_MONOGRAM_MAP, styles, MangaOverflowMenuProps, MenuItemConfig (+5 more)

### Community 10 - "Root Shell & Screen Wiring"
Cohesion: 0.11
Nodes (13): AppShell(), styles, CategoryModal(), LibraryDisplaySheet(), useHistoryStore, useLibraryStore, useVaultStore, HistoryScreen() (+5 more)

### Community 11 - "Reader Overlay & Settings Sheet"
Cohesion: 0.12
Nodes (16): ReaderOverlay, ReaderOverlayProps, ReaderTintPreset, styles, CROP_BORDER_OPTIONS, DIM_PRESET_OPTIONS, dimLevelToPresetKey(), DimPresetKey (+8 more)

### Community 12 - "Source Catalog & Filter Sheet"
Cohesion: 0.12
Nodes (14): ORDER_OPTIONS, SortOrder, SourceFilterSheetProps, styles, CATALOG_TAB_OPTIONS, CatalogCard, CatalogCardProps, CatalogTab (+6 more)

### Community 13 - "MangaForFree Source Adapter"
Cohesion: 0.16
Nodes (15): parseChapterNumber(), parseDateToMs(), extractChapterId(), extractImageAttr(), extractSlug(), fetchMangaForFreeGenres(), isUsableUrl(), MFF_FALLBACK_GENRES (+7 more)

### Community 14 - "Webtoon Vertical Reader"
Cohesion: 0.12
Nodes (14): aspectRatioCache, cacheAspectRatio(), ChapterSummary, getInitialRatio(), ReaderChapterChunk, styles, WebtoonChapterDivider, WebtoonChapterDividerProps (+6 more)

### Community 15 - "MangaKakalot Source Adapter"
Cohesion: 0.15
Nodes (13): buildMangaUrl(), detectHasNextPage(), extractMangaSlug(), fetchListingPage(), getBestImageSrc(), JsonLdBook, KK_GENRES, KK_SORT_MAP (+5 more)

### Community 16 - "Source Registry & Global Search"
Cohesion: 0.13
Nodes (12): asuraScansSource, mangaDistrictSource, mangaForFreeSource, mangaKakalotSource, mgekoSource, omegaScansSource, GlobalSearchSourceResult, SOURCE_MAP (+4 more)

### Community 17 - "Manga Detail Screen"
Cohesion: 0.17
Nodes (13): CHAPTER_SORT_OPTIONS, ChapterRow, ChapterRowProps, ChapterSortOrder, formatChapterDate(), formatStatusLabel(), FullScreenCoverModal, FullScreenCoverModalProps (+5 more)

### Community 18 - "RTL Reader & Image Cache"
Cohesion: 0.14
Nodes (12): MangaRtlReader, MangaRtlReaderHandle, MangaRtlReaderProps, MangaSlideItem, styles, ZoomableMangaPage, ZoomableMangaPageProps, clearReaderImageMemoryCache() (+4 more)

### Community 19 - "Reader Container & HUD"
Cohesion: 0.16
Nodes (12): ReaderContainer(), ReaderContainerProps, styles, HEADER_BUTTON_HIT_SLOP, MODE_PILL_HIT_SLOP, ReaderHud(), ReaderHudProps, styles (+4 more)

### Community 20 - "MangaDistrict Source Adapter"
Cohesion: 0.16
Nodes (12): extractImageAttr(), extractSlug(), fetchMangaDistrictGenres(), isUsableUrl(), MD_FALLBACK_GENRES, MD_SORT_MAP, MD_SORTS, MD_STATUS_MAP (+4 more)

### Community 21 - "Library, Updates & Notes Modal"
Cohesion: 0.15
Nodes (5): MangaNotesModalProps, styles, styles, styles, UpdateSection

### Community 22 - "More Screen & Settings Store"
Cohesion: 0.15
Nodes (11): useSettingsStore, CROP_BORDER_OPTIONS, MoreScreen(), normalizePreloadValue(), normalizeTimeoutValue(), PRELOAD_OPTIONS, PreloadValue, READING_MODE_OPTIONS (+3 more)

### Community 23 - "HTTP Client & Cloudflare Detection"
Cohesion: 0.26
Nodes (11): CF_BODY_MARKERS, CookieProvider, getCookieForSource(), hasCloudflareMitigatedHeader(), isCloudflareChallengeBody(), NAMED_HTML_ENTITIES, sourceFetch(), sourceFetchJson() (+3 more)

### Community 24 - "Library Display Options Sheet"
Cohesion: 0.2
Nodes (9): ColumnKey, DISPLAY_MODE_OPTIONS, GRID_COLUMN_OPTIONS, LibraryDisplaySheetProps, SORT_BY_OPTIONS, SORT_DIR_OPTIONS, SortDir, STATUS_OPTIONS (+1 more)

### Community 25 - "Reading History Screen"
Cohesion: 0.2
Nodes (5): HistoryScope, HistorySection, SCOPE_OPTIONS, styles, HistoryEntry

### Community 26 - "Chapter Drawer Modal"
Cohesion: 0.2
Nodes (6): ChapterDrawerModal(), ChapterDrawerModalProps, ChapterRow, ChapterRowProps, styles, Chapter

### Community 27 - "Reader Route & Progress State"
Cohesion: 0.28
Nodes (5): parseInitialPage(), PendingProgress, ReaderScreen(), readParam(), styles

### Community 28 - "Source Cookie Repository"
Cohesion: 0.28
Nodes (8): clearCookies(), getAllCookies(), getCookieHeader(), getCookies(), mapCookieRow(), saveCookies(), SourceCookieRow, SourceCookieEntry

### Community 29 - "Browse Screen & Preferences"
Cohesion: 0.22
Nodes (5): useBrowsePrefsStore, BrowseScreen(), CloudflareTarget, SOURCE_BADGE_META, styles

### Community 30 - "Page Preloader & Memory Helpers"
Cohesion: 0.25
Nodes (4): isDefinitelyStaticImageUrl(), UsePagePreloaderOptions, UsePagePreloaderResult, PageImage

### Community 31 - "SQLite Schema & DDL"
Cohesion: 0.25
Nodes (7): CREATE_INDEX_STATEMENTS, CREATE_TABLE_STATEMENTS, FULL_SCHEMA_SQL, initializeSchema(), PRAGMA_STATEMENTS, SQLiteExecutor, TABLES

### Community 32 - "Animated Tab Bar Layout"
Cohesion: 0.33
Nodes (4): AnimatedTabIcon(), AnimatedTabIconProps, resolveIconColor(), styles

### Community 33 - "iOS Safe Animated Images Plugin"
Cohesion: 0.29
Nodes (3): fs, path, { withDangerousMod }

### Community 34 - "Cloudflare WebView Challenge Modal"
Cohesion: 0.4
Nodes (5): CloudflareWebViewModal(), CloudflareWebViewModalProps, CookieCapturePayload, extractDisplayHost(), styles

### Community 35 - "Expo & Graphify Agent Guidelines"
Cohesion: 0.4
Nodes (6): Continuous Native Generation (CNG), EAS Cloud Builds and Updates, Expo CLI Workflow, Expo/React Native Guidelines, Expo Router Navigation, Graphify Sync Policy

## Knowledge Gaps
- **294 isolated node(s):** `DownloadsTab`, `styles`, `styles`, `SOURCE_BADGE_META`, `CloudflareTarget` (+289 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `getDb()` connect `SQLite Repositories & Migrations` to `Tracker Sync & Auth`, `Download Manager & Storage`, `Vault Auth & App Settings`, `Source Cookie Repository`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._
- **Why does `useVaultStore` connect `Root Shell & Screen Wiring` to `SQLite Repositories & Migrations`, `Download Manager & Storage`, `Vault Auth & App Settings`, `Manga Detail Screen`, `More Screen & Settings Store`, `Reader Route & Progress State`, `Browse Screen & Preferences`?**
  _High betweenness centrality (0.037) - this node is a cross-community bridge._
- **Why does `Chapter` connect `Chapter Drawer Modal` to `SQLite Repositories & Migrations`, `AsuraScans Source Adapter`, `OmegaScans Source Adapter`, `Library & Migration Modals`, `HTML Parsing & MGeko Helpers`, `MangaForFree Source Adapter`, `Webtoon Vertical Reader`, `MangaKakalot Source Adapter`, `Source Registry & Global Search`, `Manga Detail Screen`, `Reader Container & HUD`, `MangaDistrict Source Adapter`, `Reader Route & Progress State`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Are the 9 inferred relationships involving `useVaultStore` (e.g. with `DownloadsScreen()` and `BrowseScreen()`) actually correct?**
  _`useVaultStore` has 9 INFERRED edges - model-reasoned connections that need verification._
- **What connects `DownloadsTab`, `styles`, `styles` to the rest of the system?**
  _294 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `SQLite Repositories & Migrations` be split into smaller, more focused modules?**
  _Cohesion score 0.05 - nodes in this community are weakly interconnected._
- **Should `Tracker Sync & Auth` be split into smaller, more focused modules?**
  _Cohesion score 0.05 - nodes in this community are weakly interconnected._