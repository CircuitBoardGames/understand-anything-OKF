import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


REPOSITORY = Path(__file__).resolve().parents[3]
SKILL = REPOSITORY / "understand-anything-plugin" / "skills" / "understand"
SPEC = importlib.util.spec_from_file_location("namespace_merge", SKILL / "merge-batch-graphs.py")
MERGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MERGE)


def source_node(path, node_type="file"):
    return {"id": f"{node_type}:{path}", "type": node_type, "name": Path(path).name,
            "filePath": path, "summary": f"Project source {path}", "tags": ["source"], "complexity": "simple"}


class CSharpNamespaceGraphTests(unittest.TestCase):
    def test_project_qualified_namespaces_remain_bounded_and_idempotent(self):
        namespace_ids = [f"module:csharp-namespace:{project}/App.csproj:Shared" for project in ["First", "Second"]]
        scan = {
            "namespaceImportMap": {"Consumer.cs": namespace_ids},
            "csharpNamespaces": {
                namespace_ids[0]: {"name": "Shared", "projectPath": "First/App.csproj", "declaringFiles": ["First/Used.cs", "First/Unused.cs"]},
                namespace_ids[1]: {"name": "Shared", "projectPath": "Second/App.csproj", "declaringFiles": ["Second/Other.cs"]},
            },
        }
        paths = ["Consumer.cs", "First/Used.cs", "First/Unused.cs", "Second/Other.cs"]
        graph = {"nodes": [source_node(path) for path in paths], "edges": []}
        file_nodes = {path: f"file:{path}" for path in paths}
        self.assertEqual(MERGE.materialize_csharp_namespaces(graph, scan, file_nodes), (4, 7))
        edges = {(edge["source"], edge["target"], edge["type"]) for edge in graph["edges"]}
        self.assertEqual({target for source, target, edge_type in edges if source == "file:Consumer.cs"}, set(namespace_ids))
        self.assertFalse(any(source == "file:Consumer.cs" and target.startswith("file:") for source, target, edge_type in edges))
        before = json.dumps(graph, sort_keys=True)
        MERGE.materialize_csharp_namespaces(graph, scan, file_nodes)
        self.assertEqual(json.dumps(graph, sort_keys=True), before)
        self.assertEqual(len(edges), len(graph["edges"]))

    def test_failed_files_never_reappear_and_stale_modules_are_removed(self):
        namespace_id = "module:csharp-namespace::Shared"
        graph = {"nodes": [source_node("Consumer.cs"), source_node("Present.cs")], "edges": []}
        scan = {"namespaceImportMap": {"Consumer.cs": [namespace_id], "Failed.cs": [namespace_id]},
                "csharpNamespaces": {namespace_id: {"name": "Shared", "projectPath": "", "declaringFiles": ["Present.cs", "Failed.cs"]}}}
        file_nodes = {"Consumer.cs": "file:Consumer.cs", "Present.cs": "file:Present.cs"}
        MERGE.materialize_csharp_namespaces(graph, scan, file_nodes)
        self.assertFalse(any("Failed.cs" in json.dumps(item) for item in graph["nodes"] + graph["edges"]))
        scan["csharpNamespaces"][namespace_id]["declaringFiles"] = ["Failed.cs"]
        MERGE.materialize_csharp_namespaces(graph, scan, file_nodes)
        self.assertEqual(graph["nodes"], [source_node("Consumer.cs"), source_node("Present.cs")])
        self.assertEqual(graph["edges"], [])

    def test_real_scan_batch_merge_and_publication_preserve_namespace_contract(self):
        with tempfile.TemporaryDirectory(prefix="ua-csharp-namespace-") as directory:
            root = Path(directory)
            intermediate = root / ".ua" / "intermediate"
            intermediate.mkdir(parents=True)
            sources = {
                "App.csproj": '<Project Sdk="Microsoft.NET.Sdk" />\n',
                "Consumer.cs": "using Shared;\nnamespace App; public class Consumer { public Service service; }\n",
                "Services/Service.cs": "namespace Shared; public class Service {}\n",
                "Services/Unused.cs": "namespace Shared; public class Unused {}\n",
            }
            for path, content in sources.items():
                destination = root / path
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_text(content, encoding="utf-8")

            def run(script, *arguments):
                result = subprocess.run(["node", str(SKILL / script), *map(str, arguments)], capture_output=True, text=True, check=False)
                self.assertEqual(result.returncode, 0, result.stderr)
                return result

            def save(name, data):
                (intermediate / name).write_text(json.dumps(data), encoding="utf-8")

            def read(name):
                return json.loads((intermediate / name).read_text(encoding="utf-8"))

            run("scan-project.mjs", root, intermediate / "inventory.json", "--exclude-analysis-data")
            inventory = read("inventory.json")
            save("imports-input.json", {"projectRoot": str(root), "files": inventory["files"]})
            run("extract-import-map.mjs", intermediate / "imports-input.json", intermediate / "imports.json")
            extracted = read("imports.json")
            self.assertEqual(extracted["importMap"]["Consumer.cs"], ["Services/Service.cs"])
            namespace_id = "module:csharp-namespace:App.csproj:Shared"
            self.assertEqual(extracted["namespaceImportMap"]["Consumer.cs"], [namespace_id])
            self.assertEqual(extracted["csharpNamespaces"][namespace_id], {"name": "Shared", "projectPath": "App.csproj",
                                                                       "declaringFiles": ["Services/Service.cs", "Services/Unused.cs"]})
            save("narrative.json", {"name": "C# fixture", "description": "Namespace dependency fixture", "languages": ["csharp"], "frameworks": []})
            run("assemble-scan-result.mjs", intermediate / "inventory.json", intermediate / "imports.json", intermediate / "narrative.json", intermediate / "scan-result.json")
            run("compute-batches.mjs", root)
            run("prepare-structure.mjs", root, 1)
            manifest = read("batches.json")
            self.assertNotIn("module:csharp-namespace", json.dumps(manifest))
            for batch in manifest["batches"]:
                nodes = [source_node(entry["path"], "config" if entry["fileCategory"] == "config" else "file") for entry in batch["files"]]
                annotations = f"annotations-{batch['batchIndex']}.json"
                save(annotations, {"nodes": nodes, "edges": []})
                run("materialize-batch.mjs", root, intermediate / f"structure-{batch['batchIndex']}.json",
                    intermediate / annotations, intermediate / f"batch-{batch['batchIndex']}.json")
                run("complete-batch.mjs", root, batch["batchIndex"], 1)
            merged = subprocess.run([sys.executable, str(SKILL / "merge-batch-graphs.py"), str(root)], capture_output=True, text=True, check=False)
            self.assertEqual(merged.returncode, 0, merged.stderr)
            graph = read("assembled-graph.json")
            edges = {(edge["source"], edge["target"], edge["type"]) for edge in graph["edges"]}
            self.assertIn(("file:Consumer.cs", namespace_id, "imports"), edges)
            self.assertIn((namespace_id, "file:Services/Unused.cs", "contains"), edges)
            self.assertIn(("file:Consumer.cs", "file:Services/Service.cs", "imports"), edges)
            self.assertNotIn(("file:Consumer.cs", "file:Services/Unused.cs", "imports"), edges)
            self.assertEqual(len(edges), len(graph["edges"]))
            graph.update({"version": "1.0.0", "kind": "codebase", "layers": [], "tour": [],
                          "project": {"name": "C# fixture", "languages": ["csharp"], "frameworks": [],
                                      "description": "Namespace dependency fixture", "analyzedAt": "2026-12-20", "gitCommitHash": ""}})
            save("assembled-graph.json", graph)
            run("finalize-full.mjs", root)
            published = json.loads((root / ".ua" / "knowledge-graph.json").read_text(encoding="utf-8"))
            self.assertEqual(published["analysis"]["status"], "complete")
            self.assertEqual({node["id"] for node in published["nodes"] if node["type"] == "module"},
                             {"module:csharp-project:App.csproj", "module:csharp-namespace:App.csproj:App", namespace_id})
            self.assertEqual({node["filePath"] for node in published["nodes"] if node["type"] in {"file", "config"}}, set(sources))
            self.assertEqual(len({node["id"] for node in published["nodes"]}), len(published["nodes"]))


if __name__ == "__main__":
    unittest.main()
