import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { GraphNode, KnowledgeGraph } from "@understand-anything/core/types";
import GraphView from "../../src/components/GraphView";
import SearchBar from "../../src/components/SearchBar";
import NodeInfo from "../../src/components/NodeInfo";
import { useDashboardStore } from "../../src/store";
import { I18nProvider } from "../../src/contexts/I18nContext";
import { ThemeProvider } from "../../src/themes/ThemeContext";
import "../../src/index.css";

const node = (id: string, type: GraphNode["type"], filePath: string): GraphNode => ({
  id, type, name: id, filePath, summary: id, tags: [], complexity: "simple",
});

const graph: KnowledgeGraph = {
  version: "1.0.0",
  project: {
    name: "Navigation", languages: ["java"], frameworks: [], description: "",
    analyzedAt: "2026-12-20T00:00:00Z", gitCommitHash: "fixture",
  },
  nodes: [
    node("login.java", "file", "auth/login.java"),
    node("session.java", "file", "auth/session.java"),
    node("storage.java", "file", "data/storage.java"),
    node("query.java", "file", "data/query.java"),
    node("Login", "class", "auth/login.java"),
    node("login", "function", "auth/login.java"),
    node("external.java", "file", "external.java"),
  ],
  edges: [
    { source: "login.java", target: "session.java", type: "imports" },
    { source: "login.java", target: "storage.java", type: "imports" },
    { source: "storage.java", target: "query.java", type: "imports" },
    { source: "login.java", target: "Login", type: "contains" },
    { source: "Login", target: "login", type: "contains" },
    { source: "login.java", target: "external.java", type: "imports" },
  ],
  layers: [
    { id: "application", name: "Application", description: "", nodeIds: ["login.java", "session.java", "storage.java", "query.java"] },
    { id: "external", name: "External", description: "", nodeIds: ["external.java"] },
    { id: "empty", name: "Empty", description: "", nodeIds: [] },
  ],
  tour: [],
};

useDashboardStore.getState().setGraph(graph);
Object.assign(window, { dashboardStore: useDashboardStore });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider language="en">
      <ThemeProvider>
        <SearchBar />
        <div style={{ display: "flex", height: 800 }}>
          <div style={{ width: 1000 }}><GraphView /></div>
          <aside style={{ width: 360 }}><NodeInfo /></aside>
        </div>
      </ThemeProvider>
    </I18nProvider>
  </StrictMode>,
);
