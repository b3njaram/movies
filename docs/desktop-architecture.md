# Desktop architecture

The React UI is built locally and loaded from a token-protected loopback relay. The Electron main process owns the server setting, cookie partition and remote API forwarding (including byte ranges). The selected server handles accounts, profiles, metadata, downloads, subtitles and torrent streaming. The relay accepts configured HTTPS origins or a private LAN/loopback HTTP origin; it does not disable TLS verification. Each server has a different session partition. External web views have ephemeral independent storage, no renderer Node access, no provider popups/downloads, and restricted top-level navigation.

The existing StreamHub player retains its saved -> native HTTP/HLS -> web player -> torrent priority. Providers are checked against the exact authenticated profile and requested title again in the main process. The desktop view can observe an advancing visible HTML video, or documented provider messages. Only identity-bearing, title-matched messages update watch history or advance episodes. A video inside an inaccessible iframe, advertisement, or provider needing manual interaction may not be verifiable; an automatic attempt that fails to advance switches after 14–18 seconds (22 seconds on a stall after startup). The external tier has a 45-second window for initiating additional attempts, after which torrent fallback starts. Press Sources or Use torrent instead to override. No stream extraction, protection disabling, or arbitrary page automation is implemented.

## Provider setup

Built-in coordinate routes are constructed automatically by the backend, without a provider settings UI. Optional native media catalogs may be supplied in the existing server JSON configuration and must return the native JSON contract; see backend/http-sources.js. For KinoHub a unique Kinopoisk mapping is required. The original HiAnime service is discontinued and excluded from automatic discovery. Do not paste private access credentials into repository files.

## Testing and delivery

Node tests exercise route validation, cancellation, browser isolation policy and the authenticated loopback proxy. Existing integration tests cover profile/age enforcement and the browser fixture uses generated local video, real decoded frames and mocked remote services. Desktop CI packages a platform-specific unsigned build and runs a real Electron smoke on Linux. Live upstream behavior, provider compatibility, native installers on actual devices, codecs across OSes, and licensing/permission for each content source are not verified by these tests.

### Episode-safe discovery (v0.1.2)

Players without episode identity events remain manual-only for television. For an optional native-media catalog, the server sends canonical coordinates and validates the returned key, or selects a unique exact series and episode from a search response. No provider credentials or access permissions are fabricated.

Episode matching checks each ancestor directory as well as the release and file. Explicit conflicts override seed count and file size. Arc/part numbers must be supported by a unique TMDB season label, not assumed equal to season numbers. Generic local numbering is rejected when metadata is unavailable or indicates multiple seasons unless independently scoped; explicitly marked absolute episode numbers require contiguous known season lengths. Old files with identifiable conflicts are bypassed without modifying the library. The matcher deliberately favors false negatives over playing the wrong episode.

### Automatic discovery (v0.1.5)

Existing scoped provider configuration remains readable when the operator disables default route discovery using `STREAMHUB_AUTO_WEB=0`. The default path needs no settings file, consent record or title mapping. The built-in list excludes the discontinued watch-only service and uses existing route/origin constraints. Native HTTP results remain the first external tier; unresolved providers are bounded by the startup window. Playback events, not the existence of an embed URL, determine whether automatic playback succeeds.
