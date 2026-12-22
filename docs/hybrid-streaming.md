# HTTP/HLS-first playback

StreamHub's normal playback order is now:

1. Explicit local media or an exact completed server download.
2. Direct HTTPS MP4/WebM or HLS video from configured providers, up to ten failed direct sources per viewing.
3. Opt-in browser web players with documented playback events, up to six eligible attempts.
4. The last-used torrent and then ranked Prowlarr/TorrServer candidates.
5. Existing FFmpeg repair/conversion when torrent or saved media requires it.

A manually selected source overrides discovery. Direct failures (including a first frame without playhead advancement) move to another candidate; direct streams that freeze after starting get a bounded reconnect before fallback. The same title/episode key and pending playhead position are retained. Autoplay-policy errors and deliberate pauses are not source failures.

There is no Electron, scraper or new Docker service. Optional third-party web players are isolated in sandboxed cross-origin iframes; they are never treated as direct HLS sources. HLS uses native playback on compatible browsers (including Safari) and lazy-loaded hls.js with MSE on other supported browsers. The browser receives media directly from the provider rather than fetching large files through the Mac mini. This requires public HTTPS media accessible by the viewer. MSE HLS requires CORS support for the manifest, segments and keys. The provider must grant access and distribution rights. The browser can see the returned media URLs; do not place account/API credentials in them or use services with incompatible authentication. Remote media is not governed by the server's Nginx torrent bandwidth cap.

## Configure providers

In StreamHub, open **Admin → HTTP/HLS providers**. Paste valid provider JSON and save. No real `.env` or Docker changes are required. Configuration is stored in `data/app/http-providers.json` next to the database, with administrative access and atomic writes. It can also be installed there by the appliance administrator, and should be included in appliance configuration backups. Do not commit production URLs or secrets.

No third-party catalog or site is silently enabled by default. With no providers configured, torrent playback remains unchanged. Streambert-style cross-origin embed pages are **not** direct streams. For native playback, a provider must expose an authorized direct media URL, a stable direct URL pattern, or an API that returns the following JSON.

### Example provider configuration

The example domains below are placeholders, not active services.

```json
{
  "providers": [
    {
      "id": "my-api",
      "name": "My catalog",
      "endpoint": "https://catalog.example.com/streams",
      "mediaHosts": ["media.example.com"]
    },
    {
      "id": "my-cdn",
      "name": "My direct media",
      "mediaHosts": ["video.example.com"],
      "templates": [
        {
          "id": "movie-hls",
          "type": "movie",
          "format": "hls",
          "url": "https://video.example.com/movies/{tmdbId}/master.m3u8",
          "quality": "Auto"
        },
        {
          "id": "episode-mp4",
          "type": "tv",
          "format": "mp4",
          "url": "https://video.example.com/tv/{tmdbId}/{season}/{episode}.mp4",
          "quality": "1080p"
        }
      ],
      "catalog": {
        "movie:123": [
          {
            "id": "my-film",
            "label": "English HD",
            "format": "mp4",
            "url": "https://video.example.com/films/my-film.mp4",
            "quality": "1080p",
            "languages": ["en"]
          }
        ]
      }
    }
  ]
}
```

Configure only hosts you trust. A provider can have an endpoint, static exact content-key catalog, URL templates, or a combination. Up to sixteen providers run in parallel. Template placeholders are `{tmdbId}`, `{season}`, `{episode}`, and `{language}`; TV patterns must include all three title coordinates. No direct user-entered URLs are fetched by the server.

### Provider API contract

StreamHub calls the configured HTTPS endpoint with query parameters `type`, `tmdbId`, `language`, and (TV only) `season`, `episode`. Return a JSON object whose `contentKey` exactly matches `movie:<tmdbId>` or `tv:<tmdbId>:s<season>e<episode>`. Return HTTP 404, or an empty sources array, when unavailable.

```json
{
  "contentKey": "tv:123:s2e4",
  "sources": [
    {
      "id": "stable-stream-id",
      "label": "Latin American Spanish",
      "format": "hls",
      "url": "https://media.example.com/stream/master.m3u8",
      "quality": "Auto",
      "languages": ["es-MX"]
    }
  ]
}
```

Each source must have a stable unique ID within its provider and title, an HTTPS URL on an explicitly configured media host, and format `hls`, `mp4` or `webm`. Audio language is the provider's metadata, not proof of actual audio, and unknown languages are marked accordingly. hls.js chooses preferred advertised audio tracks when exposed. HLS quality adjusts adaptively; MSE respects the preferred quality cap when suitable variants exist.

The lookup is authenticated, respects the active profile and parental controls, does not follow redirects, pins DNS to public IPv4 addresses, caps responses and terminates after 3.5 seconds. One unavailable provider does not remove the others. Failed API connections have a 20-second cooldown; an ordinary title miss does not trigger this cooldown. No media proxy is exposed. External sources are playback-only for now: torrent/local download, conversion, cast, preview and saved-media features remain unchanged; the UI hides unsupported direct-download/FFmpeg controls.

## Optional web-player presets

The administrator may also select a web-player preset in **Admin → HTTP/HLS providers**. Enable only titles for which the provider has authorized playback. Enter exact title keys (one per line); wildcards are not accepted. Presets are adult-profile only and are not enabled by default. The configuration can include both `providers` and `webProviders`:

```json
{
  "providers": [],
  "webProviders": [
    { "id": "vidrift", "authorized": true, "titles": ["movie:123", "tv:456:s1e2"] },
    { "id": "vidlove", "authorized": true, "titles": ["movie:123", "tv:456:s1e2"] }
  ]
}
```

| Provider | Adapter | Playback behavior |
| --- | --- | --- |
| VidRift | Progress, resume and failure events | Automatic candidate |
| Vidlove | Playback and seek events | Automatic candidate |
| VidSrc | Playback events; official embed requires a play click | Automatic attempt; may need viewer gesture |
| VidFast | Browser embed, historical event contract | Experimental automatic attempt |
| VidNest | Documented player events; demo rejects sandbox | Experimental automatic attempt; falls back if blocked |
| DeVideoSrc | Documented player commands and events | Experimental automatic attempt; automatic TMDB→IMDb lookup |
| Aether, Frembed, KinoHub, HiAnime | No verified browser playback contract | Authorized direct-media adapter required |

All ten names are selectable in the **Automatic direct-media adapters** section. Enter an authorized HTTPS endpoint implementing the provider API contract above, with its explicit media host allowlist and permission confirmation. This is automatic per title, not an upstream site scraper. The configuration uses a regular `providers` entry with `presetId` (one of the ten preset identifiers) and `authorized: true`. Each is available to adult profiles only. The provider's endpoint must return authorized media for the exact requested title or a miss; StreamHub does not invent or install endpoints. You can also configure exact catalogs or direct templates in JSON. A preset name alone does not make an upstream service available.

Automatic attempts use a startup budget of 75 seconds before selecting the next external source, with shorter per-source timeouts and faster exit on explicit failures. Highly ranked, verified native streams come first, and discovery tries one source per provider before additional variants. A working source resets the startup budget; deliberate pauses do not trigger fallback. Downloaded and saved sources retain precedence.


A web player keeps its own video controls, subtitles, language/quality selection and delivery. StreamHub checks the exact iframe and origin. When a provider omits title identity, its valid playback events can confirm liveness but cannot overwrite watch history or mark an episode complete. Explicit wrong-title events are rejected. Iframe load is not evidence that video plays. Automatic candidates must show advancing playback; failures and stalls fall back without using the provider as a media proxy. Any web player can always be abandoned with **Use torrent instead**. Resume is best-effort, and features requiring the native media element (local save, download, conversion, watch parties, remote controls, etc.) are not available inside the embedded player. The provider receives the viewer's browser/IP information and the requested title. Popups, top-level navigation and access to StreamHub's origin are blocked by the iframe sandbox. Providers may block embedding, change domains/contracts or require a user gesture; the shipped tests validate the integration against mocked provider events, not availability of third-party media. Never disable the isolation to make an external player work.

## Tests

```sh
node --test backend/test/*.test.js frontend/test/*.test.js
(cd backend && npm install)
node --test backend/integration/*.test.js
(cd frontend && npm install && npm run build)
python tests/test_hybrid_browser.py
```

The browser test uses an FFmpeg-generated local video and HLS playlist. It checks saved-media priority, working HLS before torrents, HTTP failure to torrent fallback, resume position after source interruption, and web-player event validation and fallback using an isolated mock iframe. It requires Playwright Chromium and ffmpeg, not an external service. Set `CHROMIUM_EXECUTABLE` if using an existing Chromium binary.
