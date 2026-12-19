# The Mechanical Lung

A scroll-driven WebGL experience: descend through a mechanical respirator as its sound becomes colour and radio-wave signals. Audio is optional; the visual flight requires a browser with WebGL2 support.

## Run locally

Requirements: Node.js 20.19+ or 22.12+ (see `engines` in `package.json`).

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. To create and serve the production build:

```sh
npm run build
npm run preview
```

The production build is a single HTML file (`dist/index.html`) with its JavaScript and CSS inlined by `vite-plugin-singlefile`, plus `dist/og.jpg` for social cards.

## Verify

```sh
npm run verify   # tsc --noEmit + eslint + vite build
npm run typecheck
npm run lint
```

## Controls

- Scroll to travel through the respirator (the page is one long descent; chapters I–IV appear in sequence).
- Use **Sound On/Off** to enable or disable generated audio. Browsers require a user gesture before audio can start.
- Use the **progress rail** (right edge, desktop) or tab to the chapter navigation to jump between transmissions.
- Choose **Re-enter the lung** at the end to return to the opening.

If WebGL is unavailable, the experience reports that requirement rather than presenting a functioning 3D scene. With JavaScript disabled, a static summary of the descent is shown instead.

## Notes on the build

- Stack: React 19, Three.js, Vite, Tailwind CSS 4. Dependencies are locked in `package-lock.json`; `@types/*` are dev-only.
- Major-version-bumping Vite/TypeScript was deliberately deferred: the current majors build cleanly with zero vulnerabilities, and the single-file plugin is the constraint that matters for this deployment shape.
- SEO: canonical and OpenGraph URLs are resolved to absolute form at runtime against the serving origin (`src/main.tsx`) because a static root-relative canonical is consumed as a bundler asset. Once a production domain is known, the same absolute URLs can be baked into `index.html` statically.
- Motion: `prefers-reduced-motion` freezes the WebGL breath/rotation, disables parallax and glow effects, and makes programmatic scrolling instant. Live telemetry readouts are decorative and hidden from assistive technologies.
