# The Mechanical Lung

Scroll down, and you fall through a machine that breathes. You start outside a huge steel respirator, pass into its airway, watch the windpipe fork into two colour channels, drop past two thousand pistons, and come out the bottom into a landscape made of radio waves. Sound is colour here, and colour is a radio wave — if you turn the sound on, what you hear and what you see are the same signal.

It is a short, quiet trip. There is nothing to win and nowhere to get lost. Just scroll, breathe along with it, and at the end choose **Re-enter the lung** if you want to go again.

## Run it

You need Node.js 20.19 or newer (22 works too). Then:

```sh
npm ci
npm run dev
```

Open the address Vite prints in your terminal. That is the whole setup — no keys, no accounts, no build step to babysit.

To see the exact page visitors get, make the production version:

```sh
npm run build
npm run preview
```

The build produces one self-contained `index.html` (plus `og.jpg` for link previews). You can drop that file on any static host and it just runs.

Before you ship a change, run the full check:

```sh
npm run verify
```

That runs the type checker, the linter, and the production build, in that order.

## How to move through it

- **Scroll** to travel. Scrolling is the only steering wheel — slow down and the machine slows with you.
- **Sound on/off** (top right) starts or stops the generated audio: a low drone, breathing noise, distant pistons. Your browser only allows sound after you tap the button, which is why it starts off.
- **The thin line on the right edge** (desktop) jumps you between the four chapters. Keyboard and screen-reader users get the same jumps by tabbing to the chapter menu.
- **Re-enter the lung** at the end takes you back to the top.

If your browser cannot do WebGL2, the page says so plainly instead of showing a broken scene. With JavaScript switched off entirely, you get a short written summary of the descent.

## Details worth knowing

- Everything is generated in your browser: the machine, the sound, the radio-wave landscape. There are no video files and no audio files to download.
- Motion respects your settings. If your system asks for reduced motion, the camera stops bobbing and swaying, jumps go straight to their spot, and effects that move for their own sake switch off.
- Pinch zoom stays on purpose. The chapter text matters, and people who need to zoom in to read it should be able to. The 3D view adapts to whatever size your window ends up.
- The page ships with security headers for Vercel in `vercel.json` (content policy, HTTPS enforcement, framing denied, camera/microphone/location switched off). One honest footnote: because the build inlines its script into the single HTML file, the content policy has to allow inline script. Everything else is locked down.
- Real-browser captures live in `verification/shots/` with measurements in `verification/metrics.json`. They are reproducible: push to this branch (the **verify-shots** workflow runs itself) or run `node verification/shoot.mjs` locally with a browser of your own (see the note at the top of that file). One honest scope note: captures are made with a software renderer in CI, so the full descent is photographed at phone size and the surface at desktop size; deeper desktop frames are not photographed because the software renderer cannot fly the descent at desktop resolution within the run budget. Layout and overflow are measured at every photographed depth. The one layout-shift entry in the metrics (0.30, at first-capture time, naming the hero block, sound button, and scroll cue together) is the headless screenshot surface resizing the viewport — a measurement artifact, traced with shift-source attribution in `verification/metrics.json`; the loader bar (transform-driven) and webfont swap (reveal gated on `document.fonts.ready`) no longer contribute shifts of their own.
- The social preview image is `public/og.jpg`. If you ever know the final web address, you can write the full address into the `og:url` and `og:image` lines in `index.html`; until then the page fills in its own address when it loads.
