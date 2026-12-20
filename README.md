# Backseat

A car-screen video player for a car's web browser, with a phone as the remote.

- Open the site on the car screen and tap around: Home, Videos, Live TV, Radio and My media, with search and category chips.
- **My media** takes your own links (.mp4, .m3u8 HLS streams, radio streams) and imports IPTV playlists (M3U). They're saved in the car's browser.
- **MAC portal** (in My media) signs in to Stalker/MAG IPTV portals with a portal address and MAC address, loads the channel list into Live TV and plays channels through the server.
- Before a video plays, it asks who's watching. **I'm driving** blurs the picture and plays sound only.
- **Phone remote** (bottom of the sidebar) shows a QR code. Scan it to control the car from your phone, send a video link to the car, or play a video from your phone's camera roll. Phone videos are stored on the server for 6 hours, then deleted.

## Run it on a computer

```
npm install
npm start
```

Then open http://localhost:3000 as the car and http://localhost:3000/#remote in another tab as the phone.

## Put it online for free with Render

Render's free plan supports the WebSocket connection this app needs.

1. Create a free account at github.com and make a new repository called `backseat`.
2. Upload every file and folder from this zip, except `node_modules`, using **Add file > Upload files**.
3. Create a free account at render.com and sign in with GitHub.
4. Click **New > Blueprint** and choose the `backseat` repository. Render reads `render.yaml` and sets everything up.
5. When it finishes, Render gives you an address like `https://backseat-xxxx.onrender.com`. Type that into the car browser.

On the free plan, the site goes to sleep after about 15 minutes with no visitors. The first visit after that takes 30–60 seconds to load.

## Files

- `server.js`: serves the site, relays messages between the car and the phone, handles phone uploads and playlist imports
- `portal.js`: MAC portal sign-in, channel list, play links, and the signed stream relay (plain-http streams can't play on a secure page otherwise)
- `public/mpegts.js`: mpegts.js for live MPEG-TS channels (Apache 2.0)
- `public/index.html`: the car screen and the phone remote, in one page
- `public/clip1.mp4`, `public/clip2.mp4`: sample test clips
- `public/qrcode.js`: QR code generator (MIT license, Kazuhiko Arase)
- `public/hls.min.js`: hls.js for live streams (Apache 2.0)
- `public/thumb1.jpg`, `public/thumb2.jpg`: sample thumbnails

## Limits of this prototype

- Media you add is stored in the car browser only, not in an account.
- Video is drawn onto a canvas from a hidden player. It hasn't been tested in a moving car, and the car maker can change browser behavior in any update.
- There are no accounts or payments yet.
- Don't stream YouTube or other services' videos through your own player without permission, because that breaks their terms.

## Bandwidth

Portal channels and plain-http playlist channels stream through your server, so they use your hosting bandwidth. Render's free plan includes a monthly limit; heavy viewing may need a paid plan.
