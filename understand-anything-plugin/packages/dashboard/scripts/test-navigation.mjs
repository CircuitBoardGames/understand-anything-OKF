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
await server.listen();
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (["error", "warning"].includes(message.type()) && !message.text().includes("Download the React DevTools")) {
      errors.push(message.text());
    }
  });
  await page.goto(`${server.resolvedUrls.local[0]}tests/browser/`);
  await page.locator('.react-flow__node[data-id="application"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node-container').length === 2);
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__edge').length === 2);
  for (const container of await page.locator('.react-flow__node-container').all()) {
    assert.equal(await container.locator('.react-flow__handle.source').count(), 1);
    assert.equal(await container.locator('.react-flow__handle.target').count(), 1);
  }
  await page.getByTestId("search-input").fill("login");
  await page.locator('button').filter({ has: page.locator('span', { hasText: /^function$/ }) }).click();
  await page.waitForFunction(() => window.dashboardStore.getState().selectedNodeId === "login");
  await page.locator('.react-flow__node[data-id="login.java"]').waitFor();
  await page.waitForFunction(() => {
    const flow = window.dashboardStore.getState().reactFlowInstance;
    return flow && flow.getEdges().every(edge => flow.getNode(edge.source) && flow.getNode(edge.target));
  });
  assert.equal(await page.locator('aside h2').textContent(), "login");
  await page.getByTestId("search-input").fill("storage");
  await page.locator('button').filter({ has: page.locator('span', { hasText: /^storage.java$/ }) }).click();
  await page.locator('.react-flow__node[data-id="storage.java"]').waitFor();
  assert.equal(await page.locator('aside h2').textContent(), "storage.java");
  assert.deepEqual(errors, []);
  console.log("Search navigation, container handles, expanded edges and repeated selection passed.");
} finally {
  await browser.close();
  await server.close();
}
