# The Mechanical Lung

A scroll-driven WebGL experience: descend through a mechanical respirator as its sound becomes colour and radio-wave signals. Audio is optional; the visual flight requires a browser with WebGL support.

## Run locally

Requirements: Node.js 20.19+ or 22.12+.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. To create and serve the production build:

```sh
npm run build
npm run preview
```

The production build is a single HTML file with its JavaScript and CSS inlined by `vite-plugin-singlefile`.

## Controls

- Scroll to travel through the respirator.
- Use **Sound On/Off** to enable or disable generated audio. Browsers require a user gesture before audio can start.
- Choose **Re-enter the lung** at the end to return to the opening.

If WebGL is unavailable, the experience reports that requirement rather than presenting a functioning 3D scene. The project uses React, Three.js, Vite, and Tailwind CSS; dependencies are locked in `package-lock.json`.
