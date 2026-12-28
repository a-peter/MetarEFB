// Converts the manual from Markdown to PDF: node manual.mjs <manual.md> <output.pdf> [version]
// Without a version, it takes that of package.json if npm runs it.
// Needs Chrome, Chromium or Edge, which GitHub's build machines have, too. CHROME can name another path.
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MARKED = "marked@18.4.4";
const BROWSERS = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];

const [source, output, version = process.env.npm_package_version] = process.argv.slice(2);
if (!version) throw new Error("Usage: node manual.mjs <manual.md> <output.pdf> [version]");
const browser = BROWSERS.find((file) => file && existsSync(file));
if (!browser) throw new Error("No Chrome, Chromium or Edge found. Set CHROME to its path.");

const folder = path.dirname(path.resolve(source));
const markdown = readFileSync(source, "utf8");
for (const [, image] of markdown.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
  if (!existsSync(path.join(folder, image))) throw new Error(`Image ${image} is missing`);
}

const title = markdown.match(/^# (.+)$/m)[1].trim();
const body = execSync(`npx --yes ${MARKED} --gfm`, { input: markdown, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] })
  .replace("</h1>", `</h1>\n<p class="version">Version ${version}</p>`)
  // The same ids as on GitHub, for the links in the table of contents
  .replace(/<h([23])>(.*?)<\/h\1>/g, (all, level, text) => {
    const id = text.replace(/<[^>]+>|&\w+;/g, "").toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");
    return `<h${level} id="${id}">${text}</h${level}>`;
  });
for (const [, id] of body.matchAll(/href="#([^"]+)"/g)) {
  if (!body.includes(`id="${id}"`)) throw new Error(`Link to missing heading #${id}`);
}

const temp = mkdtempSync(path.join(os.tmpdir(), "manual-"));
try {
  const page = path.join(temp, "manual.html");
  writeFileSync(page, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<base href="${pathToFileURL(folder)}/">
<style>${readFileSync(path.join(folder, "manual.css"), "utf8")}</style>
</head>
<body>
${body.replace(/href="#/g, `href="${pathToFileURL(page)}#`)}
</body>
</html>`);
  const pdf = path.resolve(output);
  mkdirSync(path.dirname(pdf), { recursive: true });
  rmSync(pdf, { force: true });
  execFileSync(browser, [
    "--headless",
    "--disable-gpu",
    ...(process.env.CI ? ["--no-sandbox"] : []), // not available on some build machines; the page is our own
    "--no-pdf-header-footer",
    `--user-data-dir=${path.join(temp, "profile")}`,
    `--print-to-pdf=${pdf}`,
    pathToFileURL(page).href,
  ], { stdio: "ignore", timeout: 60000 });
  if (!existsSync(pdf)) throw new Error("The browser did not write the PDF");
  console.log(`${path.basename(pdf)}: ${Math.round(statSync(pdf).size / 1024)} KB`);
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
