import type { TreeSitterNode as Node } from "./types.js";

interface Binding {
  id: string;
  values: Array<Node | null>;
}

interface Scope {
  id: string;
  parent?: Scope;
  bindings: Map<string, Binding>;
}

export function rubyLoaderBindings(root: Node) {
  const scopes = new Map<number, Scope>();
  const walk = (node: Node, inherited: Scope): void => {
    const isolated = ["method", "singleton_method", "class", "module"].includes(node.type);
    const scope = isolated || ["block", "do_block", "lambda"].includes(node.type)
      ? { id: `${node.type}:${node.startIndex}`, parent: isolated ? undefined : inherited, bindings: new Map<string, Binding>() } : inherited;
    scopes.set(node.id, scope);
    const bind = (name: string, value: Node | null) => {
      if (!scope.bindings.has(name)) scope.bindings.set(name, { id: `${scope.id}:${name}`, values: [] });
      scope.bindings.get(name)!.values.push(value);
    };
    if (node.type === "assignment") {
      const left = node.childForFieldName("left");
      if (left?.type === "identifier") bind(left.text, node.childForFieldName("right"));
    }
    if (["method_parameters", "block_parameters", "lambda_parameters"].includes(node.type)) {
      for (const parameter of node.namedChildren) {
        const name = parameter.type === "identifier" ? parameter : parameter.childForFieldName("name");
        if (name) bind(name.text, null);
      }
    }
    for (const child of node.namedChildren) walk(child, scope);
  };
  walk(root, { id: "root", bindings: new Map() });
  const identities = new Map<Binding, string | undefined>();
  const resolving = new Set<Binding>();
  const identity = (node: Node | null): string | undefined => {
    if (!node) return undefined;
    if (node.type === "call" && ["Rails.autoloaders.main", "Rails.autoloaders.once"].includes(node.text)) return node.text;
    if (node.type !== "identifier") return undefined;
    let scope = scopes.get(node.id);
    let binding: Binding | undefined;
    while (scope) {
      binding = scope.bindings.get(node.text);
      if (binding) break;
      scope = scope.parent;
    }
    if (!binding) return `${scopes.get(node.id)?.id}:${node.text}`;
    if (identities.has(binding)) return identities.get(binding);
    if (resolving.has(binding) || binding.values.length !== 1) return undefined;
    resolving.add(binding);
    const value = binding.values[0];
    const constructor = value?.type === "call" && ["Zeitwerk::Loader", "::Zeitwerk::Loader"].includes(value.childForFieldName("receiver")?.text ?? "")
      && ["new", "for_gem", "for_gem_extension"].includes(value.childForFieldName("method")?.text ?? "");
    const result = constructor ? binding.id : identity(value);
    resolving.delete(binding);
    identities.set(binding, result);
    return result;
  };
  return identity;
}
