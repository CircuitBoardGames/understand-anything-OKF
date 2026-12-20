import type { StructuralAnalysis } from "../../types.js";
import type { TreeSitterNode as Node } from "./types.js";
import { rubyLoaderBindings } from "./ruby-loader-bindings.js";

interface ConstantReference {
  name: string;
  nesting: string[];
  lineNumber: number;
}

export interface RubyDependencies {
  definitions: string[];
  references: ConstantReference[];
  associations: Array<ConstantReference & { className?: string; plural: boolean; polymorphic: boolean }>;
  requires: Array<{ kind: "relative" | "absolute"; source: string; lineNumber: number }>;
  loadPaths: Array<{ path: string; namespace: string; loader?: string }>;
  inflections: Array<[string, string, string]>;
  unresolvedLoaders: string[];
  acronyms: string[];
  diagnostics: string[];
}

export interface RubyStructuralAnalysis extends StructuralAnalysis {
  ruby: RubyDependencies;
}

function literal(node: Node | null | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === "simple_symbol") return node.text.slice(1);
  if (["hash_key_symbol", "constant"].includes(node.type)) return node.text;
  if (["string", "bare_string"].includes(node.type) && node.namedChildren.every(child => child.type === "string_content")) {
    return node.namedChildren.map(child => child.text).join("");
  }
  return undefined;
}

function constant(node: Node): string | undefined {
  if (node.type === "constant") return node.text;
  if (node.type === "scope_resolution" && node.namedChildren.every(child => constant(child) !== undefined)) return node.text;
  return undefined;
}

function staticPath(node: Node): string | undefined {
  const value = node.type === "string" ? literal(node) : undefined;
  if (value !== undefined) return value;
  if (node.type !== "call" || node.childForFieldName("method")?.text !== "join") return undefined;
  if (!["Rails.root", "config.root", "root"].includes(node.childForFieldName("receiver")?.text ?? "")) return undefined;
  const args = node.childForFieldName("arguments")?.namedChildren.map(part => part.type === "string" ? literal(part) : undefined) ?? [];
  return args.length > 0 && args.every(part => part !== undefined) ? args.join("/") : undefined;
}

export function extractRubyDependencies(root: Node): RubyDependencies {
  if (root.hasError) throw new SyntaxError("Ruby parse failed: syntax errors or missing tokens");
  const output: RubyDependencies = { definitions: [], references: [], associations: [], requires: [], loadPaths: [], inflections: [], unresolvedLoaders: [], acronyms: [], diagnostics: [] };
  const loaderIdentity = rubyLoaderBindings(root);
  const definitions = new Set<string>();
  const associations = new Set(["belongs_to", "has_one", "has_many", "has_and_belongs_to_many"]);
  const qualify = (name: string, nesting: string[]) => name.startsWith("::") ? name.slice(2) : nesting.length ? `${nesting[0]}::${name}` : name;
  const addPath = (node: Node, namespace = "", loader?: string) => {
    const path = staticPath(node);
    if (path === undefined) output.diagnostics.push(`Dynamic autoload path at line ${node.startPosition.row + 1}`);
    else output.loadPaths.push({ path, namespace, ...(loader ? { loader } : {}) });
  };
  const visit = (node: Node, nesting: string[]): void => {
    if (["class", "module"].includes(node.type)) {
      const nameNode = node.childForFieldName("name");
      const name = nameNode && constant(nameNode);
      const scope = name ? qualify(name, nesting) : undefined;
      if (scope) definitions.add(scope);
      for (const child of node.namedChildren) {
        if (child.id === nameNode?.id) continue;
        visit(child, child.id === node.childForFieldName("body")?.id && scope ? [scope, ...nesting] : nesting);
      }
      return;
    }
    if (node.type === "assignment") {
      const left = node.childForFieldName("left");
      if (left?.type === "call" && left.childForFieldName("method")?.text === "inflector") {
        const loader = loaderIdentity(left.childForFieldName("receiver"));
        if (loader) output.unresolvedLoaders.push(loader);
        output.diagnostics.push(`Dynamic loader inflector at line ${node.startPosition.row + 1}`);
      }
      const name = left && constant(left);
      if (name) definitions.add(qualify(name, nesting));
      for (const child of node.namedChildren) if (child.id !== left?.id || !name) visit(child, nesting);
      return;
    }
    const name = constant(node);
    if (name) {
      output.references.push({ name, nesting, lineNumber: node.startPosition.row + 1 });
      return;
    }
    if (["binary", "operator_assignment"].includes(node.type)) {
      const left = node.childForFieldName("left");
      const right = node.childForFieldName("right");
      if (left?.type === "call" && ["autoload_paths", "eager_load_paths", "autoload_once_paths"].includes(left.childForFieldName("method")?.text ?? "") && right) {
        const loader = left.childForFieldName("method")?.text === "autoload_once_paths" ? "Rails.autoloaders.once" : "Rails.autoloaders.main";
        for (const path of right.type === "array" ? right.namedChildren : [right]) addPath(path, "", loader);
      }
    }
    if (node.type === "call") {
      const method = node.childForFieldName("method")?.text;
      const receiver = node.childForFieldName("receiver");
      const args = node.childForFieldName("arguments")?.namedChildren ?? [];
      const options = new Map(args.filter(arg => arg.type === "pair").map(pair => [literal(pair.childForFieldName("key")), pair.childForFieldName("value")]));
      if ((!receiver || ["Kernel", "::Kernel"].includes(constant(receiver) ?? "")) && (method === "require" || method === "require_relative")) {
        const source = args[0]?.type === "string" ? literal(args[0]) : undefined;
        if (source !== undefined) output.requires.push({ kind: method === "require_relative" ? "relative" : "absolute", source, lineNumber: node.startPosition.row + 1 });
      }
      if ((!receiver || receiver.text === "self") && method && associations.has(method)) {
        const name = literal(args[0]);
        if (name) {
          const className = literal(options.get("class_name"));
          const dynamic = options.has("class_name") && className === undefined;
          const polymorphic = options.get("polymorphic")?.type === "true";
          if (dynamic || polymorphic) output.diagnostics.push(`Unresolved association ${name} at line ${node.startPosition.row + 1}`);
          if (!dynamic) output.associations.push({ name, className, plural: ["has_many", "has_and_belongs_to_many"].includes(method), polymorphic, nesting, lineNumber: node.startPosition.row + 1 });
        }
      }
      if (method === "push_dir" && args[0]) {
        const loader = loaderIdentity(receiver);
        const namespaceNode = options.get("namespace");
        const namespace = namespaceNode ? constant(namespaceNode) : "";
        if (!loader) output.diagnostics.push(`Dynamic autoload loader at line ${node.startPosition.row + 1}`);
        else if (namespace === undefined) output.diagnostics.push(`Dynamic autoload namespace at line ${node.startPosition.row + 1}`);
        else addPath(args[0], namespace.replace(/^::/, ""), loader);
      }
      if (method === "autoload_lib" || method === "autoload_lib_once") output.loadPaths.push({ path: "lib", namespace: "" });
      if (method === "inflect" && receiver?.type === "call" && receiver.childForFieldName("method")?.text === "inflector") {
        const loader = loaderIdentity(receiver.childForFieldName("receiver"));
        const entries = args.flatMap(arg => arg.type === "hash" ? arg.namedChildren : [arg]);
        const mappings = entries.map(entry => {
          if (entry.type !== "pair") return [];
          const key = entry.childForFieldName("key");
          const value = entry.childForFieldName("value");
          return [key?.type === "string" ? literal(key) : undefined, value?.type === "string" ? literal(value) : undefined];
        });
        if (!loader || mappings.length === 0 || mappings.some(([stem, name]) => !stem || !name)) {
          if (loader) output.unresolvedLoaders.push(loader);
          output.diagnostics.push(`Dynamic loader inflections at line ${node.startPosition.row + 1}`);
        } else for (const [stem, name] of mappings) output.inflections.push([loader, stem!, name!]);
      }
      if (method === "acronym") {
        const acronym = literal(args[0]);
        if (acronym) output.acronyms.push(acronym);
      }
    }
    for (const child of node.namedChildren) visit(child, nesting);
  };
  visit(root, []);
  output.definitions = [...definitions];
  return output;
}
