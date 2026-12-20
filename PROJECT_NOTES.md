# Backseat: project notes

Last updated: December 19, 2026

## What Backseat is

An in-car entertainment web app for the Tesla browser, inspired by tescast.app. It runs as a website, so nothing is installed in the car. It plays videos, live TV and radio, and your phone can be a remote.

- **Live site:** https://backseat-gq11.onrender.com (type `backseat-gq11.onrender.com` in the Tesla browser)
- **Code:** https://github.com/frutzes-candy/backseat
- **Hosting:** Render, free plan, deployed from the GitHub repo with `render.yaml`. Every push to `main` redeploys automatically in about 2–3 minutes.

## How we got here

1. **Researched tescast.** It's a web app (DMR LABS LTD) opened in the Tesla browser and paired with a phone by QR code. It plays video in its own player, so playback continues in Drive, and it has a "who's watching" prompt that blurs video for the driver.
2. **First prototype** as a Claude artifact. It worked, but needed a claude.ai sign-in in the Tesla browser, so we moved to our own website.
3. **Standalone site:** a small Node.js server plus one web page, uploaded to GitHub and deployed on Render.
4. **Redesign** to a tescast-style layout: sidebar, search, featured video, category chips and rows of tiles.
5. **Phone features:** send a link to the car, and play a video from the phone's camera roll.
6. **MAC portal support** for Stalker/MAG IPTV providers, plus a stream relay through the server.
7. **Free TV channels** from the Free-TV/IPTV list, built in and refreshed daily.

## Features

### Car screen
- Sidebar: Home, Videos, Live TV, Radio, My media, Phone remote
- Home: search, featured video with Watch, category chips, Continue watching, rows by category, a Free TV row (US channels first)
- Full-screen player: play/pause, ±10 seconds, seek, volume, live streams marked LIVE
- **Who's watching?** before video plays. **I'm driving** blurs the picture and plays sound only. It can be switched in the player.
- Video is drawn onto a canvas from a hidden player, the same technique tescast appears to use. This hasn't been tested in a moving car.

### My media
- Add your own links: .mp4 videos, .m3u8 (HLS) streams, radio streams (.mp3/.aac)
- Import an IPTV playlist (M3U link). Channels go to Live TV, grouped by category.
- **MAC portal:** portal address + MAC address, like the iSTB app. It signs in, loads channels and gets play links.
- Free-TV/IPTV channels are built in automatically. YouTube entries are skipped.
- Everything added is saved in the car's browser, not in an account.

### Phone remote
- Scan the QR code under **Phone remote** on the car, or open `/#remote` on the phone and type the 4-letter code.
- Choose Passenger or I'm driving, play/pause, skip, seek, volume, close the player
- Browse and start anything that's on the car
- **Send to the car:** paste a link, or pick a video from the camera roll. Uploads are deleted after 6 hours.

## How it works (technical)

- `server.js`: serves the site, runs a WebSocket relay that pairs car and phone by 4-letter code, takes phone uploads (up to 1 GB, deleted after 6 hours), and fetches M3U playlists for the car.
- `portal.js`: MAC portal client (handshake, profile, genres, channels, create_link), automatic detection of the portal's API path, and a **signed stream relay** at `/api/relay`. The relay only serves links the server has signed, so it isn't an open proxy. It's needed because the site is https and many IPTV streams are plain http, which the car's browser blocks. HLS playlists are rewritten so their segments also go through the relay.
- `public/index.html`: the car app and the phone remote in one page
- `public/hls.min.js` (HLS streams), `public/mpegts.js` (live MPEG-TS channels), `public/qrcode.js` (QR codes)
- `render.yaml`: Render setup, including a generated `RELAY_SECRET` so relay links survive restarts
- Private and local network addresses are blocked for playlist, portal and relay requests.

## Known issues and limits

- **glotv MAC portal is blocked:** every sign-in path returns 403 from Render's server, because the provider blocks cloud servers. iSTB works because it connects from your phone's own connection. **Fix:** run the Backseat server on home internet (see Next steps), or get an M3U/Xtream login from the provider.
- **Free Render plan:** the site sleeps after about 15 minutes idle, and the first load can take 30–60 seconds. Relayed streams use the plan's monthly bandwidth. Uploaded phone videos disappear if the server restarts.
- **Free TV channels:** some are restricted to their own country or go offline.
- **iPhone videos:** HEVC recordings may not play. Settings → Camera → Formats → Most Compatible helps for new recordings.
- **Drive mode:** the canvas player hasn't been confirmed to keep playing in a moving Tesla, and Tesla can change browser behavior in any update.

## Decisions

- **No YouTube stream extraction.** Pulling YouTube videos into our own player breaks YouTube's terms and puts the site at risk of being blocked or getting a legal notice. tescast appears to do this; Backseat doesn't. The permitted option is YouTube's official embedded player, likely only usable while parked.
- Only content you have the right to watch: your own links, subscriptions you pay for, and officially free channels.
- The driver safeguard (blurred picture, sound only) stays on by default.

## Next steps (options)

1. **Home server** so glotv works: run the server on a home computer or Raspberry Pi, with a free Cloudflare Tunnel giving it a secure address for the Tesla.
2. **Official YouTube section:** YouTube Data API search (needs a free API key) and YouTube's embedded player, for parked or charging time.
3. **Accounts and sync,** so media and channels follow you instead of living in one car's browser.
4. **Payments** (for example Stripe) if Backseat becomes a product, plus a custom domain.
5. **MCP connector** (`/mcp`) so assistants like Claude can control the car by text or voice, like tescast offers.

## Run it locally

```
npm install
npm start
```

Open http://localhost:3000 as the car and http://localhost:3000/#remote in another tab as the phone.
