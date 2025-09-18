# Endless Runner Loader

This loader script makes it easy to embed the endless runner game into a
host page such as a WebEngage campaign. It creates an `<iframe>` with
the correct sandboxing attributes, appends required query parameters
and forwards game events to WebEngage or your own analytics handler.

## Quick Start

1. Add a container element to your page:

   ```html
   <div id="we-game"></div>
   ```

2. Include the loader script from your CDN and define a `WE_GAME`
   configuration object before the script loads:

   ```html
   <script src="https://cdn.example.com/loader/loader.js" async></script>
   <script>
     window.WE_GAME = {
       mountId: "we-game",
       url: "https://cdn.example.com/game/index.html",
       campaignId: "CAMP-001",
       userId: "USER-abc",
       height: 520,
       eventNamespace: "we_game.runner",
       delivery: "webengage",
       originAllow: "https://cdn.example.com",
       customMap: {
         "game_end": { name: "session_completed", enabled: true }
       }
     };
   </script>
   ```

The loader will mount the game inside the `we-game` element, pass
along the provided campaign and user identifiers via query parameters
and listen for postMessage events from the game. When events are
received they are either forwarded to `WE.track` (if present and
`delivery` is set to `webengage`) or logged to the console.

## Configuration Options

| Property        | Description                                                                                 |
|-----------------|---------------------------------------------------------------------------------------------|
| `mountId`       | The id of the container element to mount the iframe into. Defaults to `we-game`.            |
| `url`           | Absolute URL to `/game/index.html` on your CDN.                                             |
| `campaignId`    | Campaign identifier passed as `cid` query param.                                           |
| `userId`        | User identifier passed as `uid` query param.                                               |
| `variant`       | Optional variant identifier passed as `variant`.                                            |
| `locale`        | Optional locale (e.g. `en`).                                                               |
| `height`        | Initial iframe height in pixels. The iframe will resize itself via postMessage.             |
| `eventNamespace`| Prefix applied to event names before forwarding to WebEngage.                              |
| `customMap`     | Object mapping source events to `{ name, enabled }` to rename or disable events.            |
| `delivery`      | Either `webengage` (default) or `console`.                                                  |
| `originAllow`   | Whitelist for allowed iframe origins (e.g. your CDN domain).                                |

## Local Testing

For local development you can open `/dist/index.html` in a browser. It
includes a simple demo host that mounts the game using the loader and
prints event payloads to the console. A basic `WE.track` shim is
provided to emulate WebEngage.
