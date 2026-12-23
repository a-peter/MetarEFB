// Watches the sources and pushes every successful build into the EFB of the running simulator.
//
// It serves the app on 127.0.0.1 and uses the simulator's Coherent debugger port (19999) to have the EFB
// load the new script. The debugger is only connected for a moment, so the Coherent GT Debugger stays usable.
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import { context } from "esbuild";
import { APP_DIR, esbuildOptions, writePackage } from "./config.mjs";

const PORT = 8127;
const DEBUGGER = "127.0.0.1:19999";

const FILES = {
  "/Ape42MetarApp.js": "text/javascript; charset=utf-8",
  "/Assets/app-icon.svg": "image/svg+xml",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[${new Date().toLocaleTimeString()}] ${message}`);

http
  .createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    if (!FILES[pathname]) return response.writeHead(404).end();
    try {
      const body = await readFile(path.join(APP_DIR, pathname));
      response.writeHead(200, {
        "Content-Type": FILES[pathname],
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  })
  .on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is in use. Is "npm run dev" already running?` : e);
    process.exit(1);
  })
  .listen(PORT, "127.0.0.1");

async function findEfbPages() {
  try {
    const response = await fetch(`http://${DEBUGGER}/pagelist.json`, { signal: AbortSignal.timeout(3000) });
    return (await response.json()).filter((page) => /\/efb_ui\.html/i.test(page.url)).map((page) => page.id);
  } catch {
    return null; // simulator not running
  }
}

/** Calls `action` with a function that evaluates an expression in the given page. */
function withPage(id, action) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${DEBUGGER}/devtools/page/${id}`);
    const pending = new Map();
    let messageId = 0;
    const finish = (settle, value) => {
      clearTimeout(timer);
      socket.close();
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("debugger does not answer")), 40000);
    const evaluate = (expression) =>
      new Promise((done) => {
        pending.set(++messageId, done);
        socket.send(
          JSON.stringify({ id: messageId, method: "Runtime.evaluate", params: { expression, returnByValue: true } }),
        );
      });
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      pending.get(message.id)?.(message.result?.result?.value);
      pending.delete(message.id);
    };
    socket.onerror = () => finish(reject, new Error("cannot connect to the debugger"));
    socket.onopen = () => action(evaluate).then((v) => finish(resolve, v), (e) => finish(reject, e));
  });
}

async function injectIntoPage(id) {
  await withPage(id, async (evaluate) => {
    // After a (re)start the EFB needs some time before it accepts apps.
    const ready = `!!(window.EFB_API && window.EFB_API.bus && window.EFB_API.apps().length > 2)`;
    for (let i = 0; !(await evaluate(ready)); i++) {
      if (i >= 30) throw new Error("the EFB is not ready");
      await sleep(1000);
    }
    const build = Date.now().toString(36);
    await evaluate(`(function () {
      var script = document.createElement("script");
      script.src = "http://127.0.0.1:${PORT}/Ape42MetarApp.js?t=${build}";
      script.onload = script.onerror = function () { script.remove(); };
      document.head.appendChild(script);
    })()`);
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      if ((await evaluate(`window.__ape42MetarHot && window.__ape42MetarHot.build`)) === build) return;
    }
    throw new Error("the script failed, see the console in the Coherent GT Debugger");
  });
}

let knownPages = new Set();
let queue = Promise.resolve();

/** Injects one after the other, so an older build can never overtake a newer one. */
function inject(ids) {
  queue = queue.then(async () => {
    for (const id of ids) {
      try {
        await injectIntoPage(id);
        log(`EFB updated (page ${id})`);
      } catch (e) {
        log(`EFB page ${id} not updated: ${e.message}`);
      }
    }
  });
  return queue;
}

async function injectAll() {
  const pages = await findEfbPages();
  if (!pages) return log("Simulator not reachable, waiting ...");
  if (!pages.length) return log("No EFB found, waiting ...");
  knownPages = new Set(pages);
  await inject(pages);
}

const builder = await context({
  ...esbuildOptions,
  plugins: [
    ...esbuildOptions.plugins,
    {
      name: "push-to-sim",
      setup(build) {
        build.onEnd(async (result) => {
          if (result.errors.length) return log("Build failed, EFB unchanged.");
          await writePackage();
          injectAll();
        });
      },
    },
  ],
});
await builder.watch();
log("Watching src/. Press Enter to push again, Ctrl+C to quit.");

// The EFB gets a new page e.g. when the simulator starts or a flight is loaded.
setInterval(async () => {
  const pages = (await findEfbPages()) || [];
  const added = pages.filter((id) => !knownPages.has(id));
  knownPages = new Set(pages);
  if (added.length) inject(added);
}, 5000);

readline.createInterface({ input: process.stdin }).on("line", injectAll);
