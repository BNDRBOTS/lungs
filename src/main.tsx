import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

/**
 * Resolve canonical / social URLs to absolute form against the serving origin.
 * The static HTML ships root-relative URLs (no production origin is baked in);
 * JS-rendering crawlers pick up the absolute versions here. The file:// case
 * (origin "null") is skipped so opening the single file locally stays valid.
 */
const origin = window.location.origin;
if (origin && origin !== "null") {
  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.href = `${origin}/index.html`;
  document.head.appendChild(canonical);

  const pageUrl = `${origin}/index.html`;
  const absolutize = (selector: string, value: string) => {
    const el = document.querySelector<HTMLMetaElement>(selector);
    if (el) el.content = value;
  };
  absolutize('meta[property="og:url"]', pageUrl);
  absolutize('meta[property="og:image"]', `${origin}/og.jpg`);
  absolutize('meta[name="twitter:image"]', `${origin}/og.jpg`);
}

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root container: cannot mount The Mechanical Lung.");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
