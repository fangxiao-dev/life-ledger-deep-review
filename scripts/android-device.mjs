// adb and the debug WebView of one booted device, shared by the on-device check scripts.
// env: ADB or ANDROID_HOME; ANDROID_SERIAL picks a device (read by adb itself).
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const ADB = process.env.ADB || join(process.env.ANDROID_HOME || "", "platform-tools", "adb");

export const adb = (...args) => execFileSync(ADB, args, { maxBuffer: 64e6, timeout: 60_000 });
export const sh = command => adb("shell", command).toString().trim();
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function until(what, check, ms = 30_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      if (await check()) return true;
    } catch (error) { last = error; }
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

// Evaluates an expression in the app's page over the DevTools socket, and returns its (serialisable) value.
// One forwarded port per app process, made again only when it does not answer: one made for every call now and then
// dropped the request. close() on the returned function removes it.
export function pageEval(app) {
  let port, forwarded; // forwarded: the pid the port leads to
  const drop = () => {
    if (port) try { adb("forward", "--remove", `tcp:${port}`); } catch { /* adb drops forwards itself when the device goes */ }
    port = forwarded = undefined;
  };
  const pageList = async (tries = 4) => {
    const pid = sh(`pidof ${app}`).split(" ")[0];
    if (pid !== forwarded) {
      drop();
      port = adb("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`).toString().trim();
      forwarded = pid;
    }
    try {
      return await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000), headers: { connection: "close" } })).json();
    } catch (error) {
      drop();
      if (tries <= 1) throw new Error(`the page list did not come: ${error.cause?.code || error.message}`);
      await sleep(500);
      return pageList(tries - 1);
    }
  };
  const evaluate = async expression => {
    const pages = await pageList();
    const socket = new WebSocket(pages.find(page => page.type === "page").webSocketDebuggerUrl);
    let timer;
    try {
      const answer = await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`page did not answer: ${expression.slice(0, 200)}`)), 10_000);
        socket.onerror = () => reject(new Error("debug socket failed"));
        socket.onclose = () => reject(new Error("page closed"));
        socket.onopen = () => socket.send(JSON.stringify({
          id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true },
        }));
        socket.onmessage = event => {
          const data = JSON.parse(event.data);
          if (data.id === 1) resolve(data.result);
        };
      });
      if (answer.exceptionDetails) {
        throw new Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
      }
      return answer.result.value;
    } finally {
      clearTimeout(timer);
      socket.close();
    }
  };
  evaluate.close = drop;
  return evaluate;
}
