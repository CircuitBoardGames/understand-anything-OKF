import type { TreeSitterNode } from "./types.js";

export const KOTLIN_CLASS_NODES = new Set(["class_declaration", "object_declaration", "companion_object"]);

export function kotlinIdentifier(node: TreeSitterNode | null | undefined): string | null {
  if (node?.type !== "identifier") return null;
  return node.text.startsWith("`") && node.text.endsWith("`") ? node.text.slice(1, -1) : node.text;
}

export function kotlinDeclarationName(node: TreeSitterNode): string | null {
  const name = kotlinIdentifier(node.childForFieldName("name")
    ?? node.namedChildren.find(child => child.type === "identifier"));
  return name ?? (node.type === "companion_object" ? "Companion" : null);
}

export function kotlinReceiver(node: TreeSitterNode): TreeSitterNode | null {
  const name = node.childForFieldName("name") ?? node.namedChildren.find(child => child.type === "variable_declaration");
  if (!name || name.previousSibling?.type !== ".") return null;
  return name.previousSibling.previousNamedSibling;
}
