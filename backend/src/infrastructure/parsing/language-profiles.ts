import type Parser from "tree-sitter";
import type { CanonicalLanguage } from "./grammars";

type SyntaxNode = Parser.SyntaxNode;

// The "unified AST API" every signal extractor is written against: instead of
// hand-writing per-language logic in every signal module, each module asks a
// LanguageProfile "which node types are a function/class/import/etc for this
// language" and walks the tree generically. Node-type names below were
// confirmed by parsing representative snippets with each grammar (see the
// investigation that preceded this module) rather than guessed from docs.
export interface LanguageProfile {
  functionNodeTypes: string[];
  classNodeTypes: string[];
  methodNodeTypes: string[];
  commentNodeTypes: string[];
  stringNodeTypes: string[];
  importNodeTypes: string[];
  callNodeTypes: string[];
  tryNodeTypes: string[];
  catchNodeTypes: string[];

  /** Does this node contribute +1 to cyclomatic complexity (a decision point)? */
  isBranchNode(node: SyntaxNode): boolean;
  /** Short-circuit logical operator (&&/||/and/or) — also +1 to cyclomatic complexity. */
  isLogicalOperator(node: SyntaxNode): boolean;
  /** await / .then(): marks a call site as doing async work, for the error-handling signal. */
  isAsyncConstruct(node: SyntaxNode): boolean;
  /** Relative import target text (e.g. "./foo"), or null if not a resolvable relative import. */
  resolveImportTarget(node: SyntaxNode): string | null;
  /** Text of the thing being called, e.g. "console.error", "doThing". */
  calleeName(callNode: SyntaxNode): string | null;
  /** Does this declaration have an immediately-preceding (or, for Python, a leading-statement) doc comment? */
  hasLeadingDoc(declarationNode: SyntaxNode): boolean;
}

function anonChildTextIn(node: SyntaxNode, values: Set<string>): boolean {
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child && !child.isNamed && values.has(child.text)) return true;
  }
  return false;
}

function firstDescendantOfType(node: SyntaxNode, types: string[]): SyntaxNode | null {
  const matches = node.descendantsOfType(types);
  return matches.length > 0 ? matches[0]! : null;
}

function stripQuotes(text: string): string {
  return text.replace(/^["'`]/, "").replace(/["'`]$/, "");
}

function leadingCommentSibling(node: SyntaxNode): SyntaxNode | null {
  // A declaration is often wrapped (JS/TS `export function foo() {}` puts the
  // doc comment before the export_statement, not before function_declaration).
  const anchor = node.parent && node.parent.type === "export_statement" ? node.parent : node;
  return anchor.previousNamedSibling;
}

const LOGICAL_TOKENS = new Set(["&&", "||", "??"]);

function jsFamilyProfile(): LanguageProfile {
  return {
    functionNodeTypes: ["function_declaration", "function_expression", "arrow_function", "method_definition", "generator_function", "generator_function_declaration"],
    classNodeTypes: ["class_declaration", "class"],
    methodNodeTypes: ["method_definition"],
    commentNodeTypes: ["comment"],
    stringNodeTypes: ["string", "template_string"],
    importNodeTypes: ["import_statement"],
    callNodeTypes: ["call_expression"],
    tryNodeTypes: ["try_statement"],
    catchNodeTypes: ["catch_clause"],

    isBranchNode(node) {
      return ["if_statement", "for_statement", "for_in_statement", "while_statement", "do_statement", "switch_case", "catch_clause", "ternary_expression"].includes(
        node.type
      );
    },
    isLogicalOperator(node) {
      return node.type === "binary_expression" && anonChildTextIn(node, LOGICAL_TOKENS);
    },
    isAsyncConstruct(node) {
      if (node.type === "await_expression") return true;
      if (node.type === "call_expression") {
        const callee = node.childForFieldName("function");
        return !!callee && /\.then$/.test(callee.text);
      }
      return false;
    },
    resolveImportTarget(node) {
      const str = firstDescendantOfType(node, ["string"]);
      if (!str) return null;
      const target = stripQuotes(str.text);
      return target.startsWith(".") ? target : null;
    },
    calleeName(callNode) {
      return callNode.childForFieldName("function")?.text ?? null;
    },
    hasLeadingDoc(declarationNode) {
      let sibling = leadingCommentSibling(declarationNode);
      while (sibling && sibling.type === "comment" && !sibling.text.startsWith("/*")) {
        sibling = sibling.previousNamedSibling;
      }
      return !!sibling && sibling.type === "comment" && sibling.text.startsWith("/*");
    },
  };
}

function pythonProfile(): LanguageProfile {
  return {
    functionNodeTypes: ["function_definition"],
    classNodeTypes: ["class_definition"],
    methodNodeTypes: ["function_definition"],
    commentNodeTypes: ["comment"],
    stringNodeTypes: ["string"],
    importNodeTypes: ["import_statement", "import_from_statement"],
    callNodeTypes: ["call"],
    tryNodeTypes: ["try_statement"],
    catchNodeTypes: ["except_clause"],

    isBranchNode(node) {
      return ["if_statement", "elif_clause", "for_statement", "while_statement", "except_clause", "conditional_expression"].includes(node.type);
    },
    isLogicalOperator(node) {
      return node.type === "boolean_operator";
    },
    isAsyncConstruct(node) {
      if (node.type === "await") return true;
      if (node.type === "call") {
        const callee = node.childForFieldName("function");
        return !!callee && /\.then$/.test(callee.text);
      }
      return false;
    },
    resolveImportTarget(node) {
      const dotted = firstDescendantOfType(node, ["dotted_name", "relative_import"]);
      if (!dotted) return null;
      return dotted.text.startsWith(".") ? dotted.text : null;
    },
    calleeName(callNode) {
      return callNode.childForFieldName("function")?.text ?? null;
    },
    hasLeadingDoc(declarationNode) {
      const body = declarationNode.childForFieldName("body");
      const first = body?.firstNamedChild;
      return !!first && first.type === "expression_statement" && first.firstNamedChild?.type === "string";
    },
  };
}

function javaProfile(): LanguageProfile {
  return {
    functionNodeTypes: ["method_declaration", "constructor_declaration"],
    classNodeTypes: ["class_declaration", "interface_declaration"],
    methodNodeTypes: ["method_declaration"],
    commentNodeTypes: ["line_comment", "block_comment"],
    stringNodeTypes: ["string_literal"],
    importNodeTypes: ["import_declaration"],
    callNodeTypes: ["method_invocation"],
    tryNodeTypes: ["try_statement"],
    catchNodeTypes: ["catch_clause"],

    isBranchNode(node) {
      return ["if_statement", "for_statement", "while_statement", "do_statement", "catch_clause", "switch_label", "ternary_expression"].includes(node.type);
    },
    isLogicalOperator(node) {
      return node.type === "binary_expression" && anonChildTextIn(node, LOGICAL_TOKENS);
    },
    // Java has no async/await — reliability signal degrades to its "no async work found" default for this language.
    isAsyncConstruct() {
      return false;
    },
    // Java imports are absolute package paths, not paths onto the sampled file set — no relative-import coupling to resolve.
    resolveImportTarget() {
      return null;
    },
    calleeName(callNode) {
      const object = callNode.childForFieldName("object");
      const name = callNode.childForFieldName("name");
      if (!name) return null;
      return object ? `${object.text}.${name.text}` : name.text;
    },
    hasLeadingDoc(declarationNode) {
      const sibling = leadingCommentSibling(declarationNode);
      return !!sibling && sibling.type === "block_comment" && sibling.text.startsWith("/**");
    },
  };
}

function goProfile(): LanguageProfile {
  return {
    functionNodeTypes: ["function_declaration", "method_declaration"],
    classNodeTypes: [], // Go has no classes — god-class detection legitimately never fires for this language
    methodNodeTypes: ["method_declaration"],
    commentNodeTypes: ["comment"],
    stringNodeTypes: ["interpreted_string_literal", "raw_string_literal"],
    importNodeTypes: ["import_spec"],
    callNodeTypes: ["call_expression"],
    tryNodeTypes: [], // Go has no try/catch — reliability signal degrades to its "no async work found" default
    catchNodeTypes: [],

    isBranchNode(node) {
      return ["if_statement", "for_statement", "expression_case", "type_case", "communication_case"].includes(node.type);
    },
    isLogicalOperator(node) {
      return node.type === "binary_expression" && anonChildTextIn(node, LOGICAL_TOKENS);
    },
    isAsyncConstruct() {
      return false;
    },
    // Go import paths (package paths or module paths) don't map onto sampled file paths.
    resolveImportTarget() {
      return null;
    },
    calleeName(callNode) {
      return callNode.childForFieldName("function")?.text ?? null;
    },
    hasLeadingDoc(declarationNode) {
      return declarationNode.previousNamedSibling?.type === "comment";
    },
  };
}

const PROFILES: Record<CanonicalLanguage, LanguageProfile> = {
  javascript: jsFamilyProfile(),
  jsx: jsFamilyProfile(),
  typescript: jsFamilyProfile(),
  tsx: jsFamilyProfile(),
  python: pythonProfile(),
  java: javaProfile(),
  go: goProfile(),
};

export function profileFor(language: CanonicalLanguage): LanguageProfile {
  return PROFILES[language];
}
