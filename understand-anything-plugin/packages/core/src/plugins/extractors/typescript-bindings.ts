import type { TreeSitterNode as Node } from "./types.js";
import { getStringValue } from "./base-extractor.js";

interface Binding {
  role?: string;
  initializer?: Node;
}

interface Scope {
  parent?: Scope;
  functionScope: boolean;
  bindings: Map<string, Binding>;
}

const FUNCTIONS = new Set(["function_declaration", "generator_function_declaration", "function_expression", "generator_function", "arrow_function", "method_definition"]);

function bindingNames(pattern: Node | null): string[] {
  if (!pattern) return [];
  if (["identifier", "shorthand_property_identifier_pattern"].includes(pattern.type)) return [pattern.text];
  if (pattern.type === "pair_pattern") return bindingNames(pattern.childForFieldName("value"));
  if (["assignment_pattern", "object_assignment_pattern"].includes(pattern.type)) return bindingNames(pattern.childForFieldName("left"));
  if (["required_parameter", "optional_parameter"].includes(pattern.type)) return bindingNames(pattern.childForFieldName("pattern") ?? pattern.childForFieldName("name"));
  if (["object_pattern", "array_pattern", "rest_pattern", "formal_parameters"].includes(pattern.type)) return pattern.namedChildren.flatMap(bindingNames);
  return [];
}

export function createTypeScriptBindings(root: Node) {
  const scopes = new Map<number, Scope>();
  const walk = (node: Node, inherited: Scope): void => {
    if (["function_declaration", "generator_function_declaration", "class_declaration"].includes(node.type)) {
      const name = node.childForFieldName("name");
      if (name) inherited.bindings.set(name.text, {});
    }
    const functionScope = FUNCTIONS.has(node.type);
    const scope = node !== root && (functionScope || ["statement_block", "switch_body", "catch_clause", "for_statement", "for_in_statement"].includes(node.type))
      ? { parent: inherited, functionScope, bindings: new Map<string, Binding>() } : inherited;
    scopes.set(node.id, scope);
    if (functionScope) {
      for (const name of bindingNames(node.childForFieldName("parameters") ?? node.childForFieldName("parameter"))) scope.bindings.set(name, {});
      const name = node.childForFieldName("name");
      if (name && ["function_expression", "generator_function"].includes(node.type)) scope.bindings.set(name.text, {});
    }
    if (node.type === "catch_clause") for (const name of bindingNames(node.childForFieldName("parameter"))) scope.bindings.set(name, {});
    if (node.type === "for_in_statement") {
      const kind = node.childForFieldName("kind");
      if (kind) {
        let target = scope;
        if (kind.text === "var") while (!target.functionScope && target.parent) target = target.parent;
        for (const name of bindingNames(node.childForFieldName("left"))) target.bindings.set(name, {});
      }
    }
    if (node.type === "variable_declarator") {
      let target = scope;
      if (node.parent?.type === "variable_declaration") while (!target.functionScope && target.parent) target = target.parent;
      const pattern = node.childForFieldName("name");
      const initializer = node.childForFieldName("value") ?? undefined;
      for (const name of bindingNames(pattern)) target.bindings.set(name, { initializer });
      if (pattern?.type === "object_pattern") {
        for (const property of pattern.namedChildren) {
          const original = property.type === "shorthand_property_identifier_pattern" ? property.text : property.childForFieldName("key")?.text;
          if (!["memo", "forwardRef"].includes(original ?? "")) continue;
          for (const name of bindingNames(property)) target.bindings.set(name, { initializer, role: original });
        }
      }
    }
    if (node.type === "import_statement") {
      const source = node.childForFieldName("source");
      const react = source?.type === "string" && getStringValue(source) === "react";
      const clause = node.namedChildren.find(child => child.type === "import_clause");
      for (const child of clause?.namedChildren ?? []) {
        if (child.type === "identifier") scope.bindings.set(child.text, { role: react ? "namespace" : undefined });
        if (child.type === "namespace_import") {
          const name = child.namedChildren.find(part => part.type === "identifier");
          if (name) scope.bindings.set(name.text, { role: react ? "namespace" : undefined });
        }
        if (child.type === "named_imports") {
          for (const specifier of child.namedChildren) {
            const original = specifier.childForFieldName("name");
            const name = specifier.childForFieldName("alias") ?? original;
            if (name) scope.bindings.set(name.text, { role: react ? original?.text : undefined });
          }
        }
      }
    }
    for (const child of node.namedChildren) walk(child, scope);
  };
  walk(root, { functionScope: true, bindings: new Map() });
  const lookup = (name: string, node: Node): Binding | undefined => {
    let scope = scopes.get(node.id);
    while (scope) {
      const binding = scope.bindings.get(name);
      if (binding) return binding;
      scope = scope.parent;
    }
    return undefined;
  };
  const role = (binding: Binding): string | undefined => {
    if (!binding.initializer) return binding.role;
    const value = binding.initializer;
    const source = value.childForFieldName("arguments")?.namedChildren[0];
    return value.type === "call_expression" && value.childForFieldName("function")?.text === "require"
      && source?.type === "string" && getStringValue(source) === "react" && !lookup("require", value)
      ? binding.role ?? "namespace" : undefined;
  };
  return {
    isUnbound: (name: string, node: Node) => !lookup(name, node),
    isReactWrapper(callee: Node | null): boolean {
      if (!callee) return false;
      if (callee.type === "identifier") {
        const binding = lookup(callee.text, callee);
        return ["memo", "forwardRef"].includes(binding ? role(binding) ?? "" : callee.text);
      }
      if (callee.type !== "member_expression") return false;
      const object = callee.childForFieldName("object");
      const property = callee.childForFieldName("property");
      if (object?.type !== "identifier" || !["memo", "forwardRef"].includes(property?.text ?? "")) return false;
      const binding = lookup(object.text, object);
      return binding ? role(binding) === "namespace" : object.text === "React";
    },
  };
}

export type TypeScriptBindings = ReturnType<typeof createTypeScriptBindings>;
