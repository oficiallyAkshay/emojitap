import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// CI has no browser: these read the page's own files. The served page was measured with a browser
// (data request aborted, JavaScript off, a 390 px viewport, axe) when this was written.
const html = readFileSync("site/index.html", "utf8");
const css = readFileSync("site/style.css", "utf8");
const sections = html.split(/<section\b/).slice(1);

test("each section with a demo has a could-not-load line and hides the demo without JavaScript or data", () => {
  const withDemo = sections.filter((s) => s.includes("data-demo"));
  assert.equal(withDemo.length, 4);
  for (const s of withDemo)
    assert.match(s, /<p class="demo-off"[^>]*><span>The demo could not load\.<\/span>/);
  assert.match(css, /\.no-js \.demo-off,\.demo-wait \.demo-off,\.demo-fail \.demo-off\{display:block\}/);
  assert.match(css, /\.no-js \[data-demo\],[^{]*\.demo-fail \[data-demo\]\{display:none\}/);
});

test("the stage header buttons take their name from their visible text", () => {
  const heads = [...html.matchAll(/<button[^>]*class="lp-head"[^>]*>/g)].map((m) => m[0]);
  assert.equal(heads.length, 3);
  for (const h of heads) assert.doesNotMatch(h, /aria-label/);
});

test("the summary lists hold only dt and dd pairs, each dt first", () => {
  const dls = [...html.matchAll(/<dl\b[^>]*>([\s\S]*?)<\/dl>/g)].map((m) => m[1]);
  assert.equal(dls.length, 2);
  for (const dl of dls) assert.match(dl, /^(<div><dt>[^<]+<\/dt><dd id="[\w-]+">-<\/dd><\/div>)+$/);
});

test("the example figures in the process chips say they are an example", () => {
  assert.match(readFileSync("site/js/process.js", "utf8"), /const exLine = `example: /);
});

// Measured with the demo running (axe, 390 and 1440 px, light and dark): a waiting race cell faded
// its emoji to 1.3:1, and the "Reply to Claude" placeholder was #8a8478 on white, 3.71:1.
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("a waiting race cell hides its emoji and shows a dashed box, never a faded glyph", () => {
  assert.doesNotMatch(css, /\.g\.wait\{[^}]*opacity/);
  assert.match(css, /\.dr \.g\.wait \.e\{display:none\}/);
  assert.match(css, /\.dr \.g\.wait::after\{[^}]*border:2px dashed/);
});

test("the Reply to Claude placeholder reaches 4.5:1 on its white box", () => {
  const color = css.match(/\.dk-comp\{[^}]*;color:(#[0-9a-f]{6})/)?.[1];
  assert.ok(color, "the .dk-comp rule sets a six-digit color");
  assert.ok(ratio(color, "#ffffff") >= 4.5, `${color} on #fff is ${ratio(color, "#ffffff").toFixed(2)}:1`);
});

// Measured after the demo ran (axe, 390 and 1440 px, light and dark): 11 race cells carried
// aria-label with no role, an aria-prohibited-attr fault on a plain span.
test("each element site.js names with aria-label also gets a role", () => {
  const js = readFileSync("site/site.js", "utf8");
  const labelled = [...js.matchAll(/(\w+)\.setAttribute\('aria-label'/g)].map((m) => m[1]);
  assert.ok(labelled.includes("ga"), "the race cell gets an accessible name");
  for (const v of labelled)
    assert.match(
      js,
      new RegExp(`\\b${v}\\.setAttribute\\('role', '\\w+'\\)`),
      `${v} has aria-label but no role`,
    );
});

test("the page names a share image, a canonical link, robots and a sitemap", () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/[^"]+\/">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+\/share\.png">/);
  assert.match(html, /<meta name="twitter:image" content="https:\/\/[^"]+\/share\.png">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  const png = readFileSync("site/share.png");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.match(readFileSync("site/robots.txt", "utf8"), /^Sitemap: https:\/\/.+\/sitemap\.xml$/m);
  assert.match(readFileSync("site/sitemap.xml", "utf8"), /<loc>https:\/\/[^<]+\/<\/loc>/);
});
