import type { StructuralAnalysis } from "../types.js";
import type { TreeSitterNode } from "./extractors/types.js";
import { KOTLIN_CLASS_NODES, kotlinDeclarationName, kotlinIdentifier, kotlinReceiver } from "./extractors/kotlin-ast.js";
import type { SymbolEvidence, SymbolEvidenceEntry } from "./symbol-evidence.js";
import { FILE_SCOPE, UNKNOWN_SCOPE, type SymbolScope } from "./symbol-scopes.js";

export function collectKotlinSymbolEvidence(root: TreeSitterNode, structure: StructuralAnalysis): SymbolEvidence {
  const evidence: SymbolEvidence = {
    version: 2, effects: [], functions: [], classes: [],
    coverage: { profile: "structural-declarations-v1", gaps: [] },
  };
  const key = (name: string, range: [number, number]) => JSON.stringify([name, ...range]);
  const functions = new Set(structure.functions.map(declaration => key(declaration.name, declaration.lineRange)));
  const classes = new Set(structure.classes.map(declaration => key(declaration.name, declaration.lineRange)));
  const visit = (node: TreeSitterNode, scope: SymbolScope) => {
    const lineRange: [number, number] = [node.startPosition.row + 1, node.endPosition.row + 1];
    const gap = (kind: SymbolEvidenceEntry["kind"], name: string | null, reason: string, owner = scope) => {
      evidence.coverage.gaps.push({ kind, scope: owner, name, lineRange, reason });
    };
    let childScope = scope;
    if (KOTLIN_CLASS_NODES.has(node.type)) {
      const declaredName = kotlinDeclarationName(node);
      const name = declaredName && scope.kind === "class" ? `${scope.name}.${declaredName}` : declaredName;
      const classScope = scope.kind === "local" ? scope : FILE_SCOPE;
      if (name && classes.has(key(name, lineRange))) evidence.classes.push({ name, scope: classScope, lineRange });
      else gap("class", name, "Class declaration is not covered by structural extraction", classScope);
      childScope = scope.kind === "local" ? scope : name ? { kind: "class", name } : UNKNOWN_SCOPE;
    } else if (node.type === "function_declaration") {
      const name = kotlinDeclarationName(node);
      const receiver = kotlinReceiver(node);
      const owner = receiver && scope.kind !== "local"
        ? scope.kind === "file" ? { kind: "class" as const, name: receiver.text } : UNKNOWN_SCOPE
        : scope;
      if (name && functions.has(key(name, lineRange))) evidence.functions.push({ name, scope: owner, lineRange });
      else gap("callable", name, "Callable declaration is not covered by structural extraction", owner);
      if (owner.kind === "unknown") gap("callable", name, "Unresolved extension receiver ownership", owner);
      if (receiver && scope.kind === "file") gap("callable", name, "Extension receiver type equivalence is not verified", UNKNOWN_SCOPE);
      childScope = { kind: "local", id: node.id };
    } else if (["lambda_literal", "anonymous_function", "object_literal", "secondary_constructor", "anonymous_initializer"].includes(node.type)) {
      if (node.type === "secondary_constructor") gap("callable", "constructor", "Constructor declaration is not structurally inventoried");
      childScope = { kind: "local", id: node.id };
    } else if (node.type === "property_declaration") {
      const declaration = node.namedChildren.find(child => child.type === "variable_declaration");
      const name = kotlinIdentifier(declaration?.namedChildren.find(child => child.type === "identifier"));
      const receiver = kotlinReceiver(node);
      const owner = receiver && scope.kind !== "local"
        ? scope.kind === "file" ? { kind: "class" as const, name: receiver.text } : UNKNOWN_SCOPE
        : scope;
      gap("callable", name, "Property callability is not structurally verified",
        receiver && scope.kind !== "local" ? UNKNOWN_SCOPE : owner);
    } else if (node.type === "class_parameter" && node.children.some(child => ["val", "var"].includes(child.type))) {
      gap("callable", kotlinIdentifier(node.namedChildren.find(child => child.type === "identifier")),
        "Parameter-property callability is not structurally verified");
    } else if (node.type === "type_alias") {
      gap("class", kotlinIdentifier(node.childForFieldName("type")), "Type alias identity is not structurally verified");
    }
    for (const child of node.namedChildren) visit(child, childScope);
  };
  visit(root, FILE_SCOPE);
  return evidence;
}
