# Backseat

A car-screen video player for a car's web browser, with a phone as the remote.

- Open the site on the car screen. It shows a QR code and a 4-letter code.
- Scan the QR code with a phone to open the remote, or go to `yoursite/#remote` and type the code.
- Pick a clip and choose **Passenger** or **I'm driving**. Driver mode blurs the picture and plays sound only.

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

- `server.js`: serves the site and relays messages between the car and the phone, grouped by pairing code
- `public/index.html`: the car screen and the phone remote, in one page
- `public/clip1.mp4`, `public/clip2.mp4`: sample test clips
- `public/qrcode.js`: QR code generator (MIT license, Kazuhiko Arase)

## Limits of this prototype

- It plays only the sample clips. Add your own MP4 files to `public/` and to the `CLIPS` list in `index.html`.
- Video is drawn onto a canvas from a hidden player. It hasn't been tested in a moving car, and the car maker can change browser behavior in any update.
- There are no accounts, payments or IPTV support yet.
- Don't stream YouTube or other services' videos through your own player without permission, because that breaks their terms.
