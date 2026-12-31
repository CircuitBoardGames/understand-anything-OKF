import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = await createServer({
  root, configFile: false, plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", port: 0 },
});
let browser;

try {
  await server.listen();
  browser = await chromium.launch({
    headless: true,
    channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  });
  console.log(`Browser: ${process.env.PLAYWRIGHT_BROWSER_CHANNEL ?? 'chromium'} ${browser.version()}`);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  const failure = Promise.withResolvers();
  page.on("pageerror", error => {
    errors.push(error.message);
    failure.reject(error);
  });
  page.on("console", message => {
    if (["error", "warning"].includes(message.type()) && !message.text().includes("Download the React DevTools")) {
      errors.push(message.text());
      failure.reject(new Error(message.text()));
    }
  });
  await Promise.race([failure.promise, verifyNavigation(page, errors)]);
} finally {
  try {
    await browser?.close();
  } finally {
    await server.close();
  }
}

async function verifyNavigation(page, errors) {
  await page.goto(`${server.resolvedUrls.local[0]}tests/browser/`);
  await page.locator('.react-flow__node[data-id="application"]').click();
  await page.waitForFunction(() => globalThis.document.querySelectorAll('.react-flow__node-container').length === 2);
  await page.waitForFunction(() => globalThis.document.querySelectorAll('.react-flow__edge').length === 2);
  for (const container of await page.locator('.react-flow__node-container').all()) {
    assert.equal(await container.locator('.react-flow__handle.source').count(), 1);
    assert.equal(await container.locator('.react-flow__handle.target').count(), 1);
  }
  await page.getByTestId("search-input").fill("login");
  await page.locator('button').filter({ has: page.locator('span', { hasText: /^function$/ }) }).click();
  await page.waitForFunction(() => globalThis.window.dashboardStore.getState().selectedNodeId === "login");
  await page.locator('.react-flow__node[data-id="login.java"]').waitFor();
  await page.waitForFunction(() => {
    const flow = globalThis.window.dashboardStore.getState().reactFlowInstance;
    return flow && flow.getEdges().every(edge => flow.getNode(edge.source) && flow.getNode(edge.target));
  });
  assert.equal(await page.locator('aside h2').textContent(), "login");
  await page.getByTestId("search-input").fill("storage");
  await page.locator('button').filter({ has: page.locator('span', { hasText: /^storage.java$/ }) }).click();
  await page.locator('.react-flow__node[data-id="storage.java"]').waitFor();
  assert.equal(await page.locator('aside h2').textContent(), "storage.java");
  assert.deepEqual(errors, []);
  console.log("Search navigation, container handles, expanded edges and repeated selection passed.");

  await page.getByTestId("search-input").fill("");
  await page.evaluate(() => globalThis.window.dashboardStore.getState().collapseAllContainers());
  await page.waitForFunction(() => globalThis.document.querySelectorAll('.react-flow__node-custom').length === 0);
  const authContainer = page.locator('.react-flow__node[data-id="container:auth"]');
  await authContainer.evaluate(element => {
    const walker = globalThis.document.createTreeWalker(element, globalThis.NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (textNode.textContent === "auth") {
        const translation = globalThis.document.createElement("font");
        translation.textContent = textNode.textContent;
        textNode.parentNode.replaceChild(translation, textNode);
        return;
      }
    }
    throw new Error("Container label was not found");
  });
  await authContainer.click();
  await page.locator('.react-flow__node[data-id="login.java"]').waitFor();
  assert.deepEqual(errors, []);
  await page.locator('.react-flow__node[data-id="login.java"]').click();
  await page.locator('aside span').filter({ hasText: /^Login$/ }).click();
  assert.equal(await page.locator('aside h2').textContent(), "Login");
  await page.locator('aside span').filter({ hasText: /^login$/ }).click();
  assert.equal(await page.locator('aside h2').textContent(), "login");
  await page.getByRole("button", { name: "← Back", exact: true }).click();
  assert.equal(await page.locator('aside h2').textContent(), "Login");
  await page.evaluate(() => globalThis.window.dashboardStore.getState().drillIntoLayer("empty"));
  await page.waitForFunction(() => globalThis.window.dashboardStore.getState().reactFlowInstance.getNodes().length === 0);
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await page.locator('.react-flow__node[data-id="application"]').waitFor();
  assert.deepEqual(errors, []);
  console.log("Translated DOM ownership, file/class/function drilldown, back navigation and empty layers passed.");
}
