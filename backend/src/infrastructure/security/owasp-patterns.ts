import type Parser from "tree-sitter";
import type { SampledFile } from "@infra/signals/sample-parser";
import { parseFiles, type AstFile } from "@infra/parsing/ast-utils";

export interface OwaspFinding {
  owaspCategory: string;
  cweId: string;
  file: string;
  line: number;
  snippet: string;
  remediationHint: string;
}

function finding(file: AstFile, node: Parser.SyntaxNode, owaspCategory: string, cweId: string, remediationHint: string): OwaspFinding {
  return {
    owaspCategory,
    cweId,
    file: file.path,
    line: node.startPosition.row + 1,
    snippet: node.text.trim().slice(0, 160),
    remediationHint,
  };
}

function isJsFamily(file: AstFile): boolean {
  return file.language === "javascript" || file.language === "typescript" || file.language === "jsx" || file.language === "tsx";
}

// Structural AST equivalents of the previous regex-on-line OWASP Top 10
// (2021) patterns — matching on call/assignment shape (callee name + whether
// an argument is a literal vs. an interpolated/identifier expression) instead
// of a raw-text regex. This is NOT cross-file taint/data-flow analysis (that
// would trace untrusted input from source to sink across the whole call
// graph) — it flags syntactic patterns known to commonly indicate each
// vulnerability class, same scope as before, just AST-anchored. The
// Python/Java/Go checks are a deliberate starting set, not full parity with
// the JS/TS pattern list.
function isUnsafeSqlArgument(arg: Parser.SyntaxNode): boolean {
  if (arg.type === "template_string") return arg.descendantsOfType(["template_substitution"]).length > 0;
  if (arg.type === "binary_expression") return arg.text.includes("+");
  return false;
}

function scanSqlInjection(file: AstFile, findings: OwaspFinding[]): void {
  for (const call of file.root.descendantsOfType(file.profile.callNodeTypes)) {
    const callee = file.profile.calleeName(call);
    if (!callee || !/\.(query|execute)$/.test(callee)) continue;
    const firstArg = call.childForFieldName("arguments")?.namedChild(0);
    if (firstArg && isUnsafeSqlArgument(firstArg)) {
      findings.push(
        finding(
          file,
          call,
          "A03:2021 - Injection (SQL)",
          "CWE-89",
          "Use parameterised queries / prepared statements instead of building SQL via string concatenation or interpolation."
        )
      );
    }
  }
}

// Node type used for `+` string concatenation, per language — distinct from
// scanSqlInjection above, which only catches SQL handed straight to a
// `.query()`/`.execute()` call. This catches the vulnerability at the point
// the tainted SQL string is *built*, even if the executing call is out of
// view (a different function, a different file) — the common real-world
// shape of `"SELECT ... WHERE x = '" + userInput + "'"`.
const CONCAT_NODE_TYPE: Partial<Record<AstFile["language"], string>> = {
  javascript: "binary_expression",
  typescript: "binary_expression",
  tsx: "binary_expression",
  jsx: "binary_expression",
  java: "binary_expression",
  go: "binary_expression",
  python: "binary_operator",
  c: "binary_expression",
  cpp: "binary_expression",
  csharp: "binary_expression",
};
const SQL_KEYWORD_PATTERN = /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|DROP\s+TABLE|UNION\s+SELECT|ALTER\s+TABLE)\b/i;

function isPlusOperator(node: Parser.SyntaxNode): boolean {
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child && !child.isNamed && child.text === "+") return true;
  }
  return false;
}

function scanSqlStringConcatenation(file: AstFile, findings: OwaspFinding[]): void {
  const nodeType = CONCAT_NODE_TYPE[file.language];
  if (!nodeType) return;

  for (const node of file.root.descendantsOfType([nodeType])) {
    if (!isPlusOperator(node)) continue;
    // Only flag the outermost node of a concatenation chain (a+b)+c+d — an
    // inner +-node's parent is itself a matching +-node.
    if (node.parent?.type === nodeType && isPlusOperator(node.parent)) continue;
    if (!SQL_KEYWORD_PATTERN.test(node.text)) continue;
    if (node.descendantsOfType(["identifier"]).length === 0) continue; // no variable involved — not tainted

    findings.push(
      finding(
        file,
        node,
        "A03:2021 - Injection (SQL)",
        "CWE-89",
        "Use parameterised queries / prepared statements instead of building SQL via string concatenation or interpolation."
      )
    );
  }
}

function scanXssInnerHtml(file: AstFile, findings: OwaspFinding[]): void {
  if (!isJsFamily(file)) return;
  for (const assignment of file.root.descendantsOfType(["assignment_expression"])) {
    const left = assignment.childForFieldName("left");
    if (left?.type === "member_expression" && left.childForFieldName("property")?.text === "innerHTML") {
      findings.push(
        finding(
          file,
          assignment,
          "A03:2021 - Injection (XSS)",
          "CWE-79",
          "Avoid injecting unsanitised content into the DOM; use textContent or a sanitiser (e.g. DOMPurify) before rendering HTML."
        )
      );
    }
  }
  for (const identifier of file.root.descendantsOfType(["property_identifier"])) {
    if (identifier.text === "dangerouslySetInnerHTML") {
      findings.push(
        finding(
          file,
          identifier,
          "A03:2021 - Injection (XSS)",
          "CWE-79",
          "Avoid injecting unsanitised content into the DOM; use textContent or a sanitiser (e.g. DOMPurify) before rendering HTML."
        )
      );
    }
  }
}

const FS_PATH_METHODS = /^fs\.(readFile|writeFile|unlink|readFileSync|writeFileSync)$/;
const UNTRUSTED_PATH_INPUT = /req\.(params|query|body)|userInput/;

function scanPathTraversal(file: AstFile, findings: OwaspFinding[]): void {
  if (!isJsFamily(file)) return;
  for (const call of file.root.descendantsOfType(file.profile.callNodeTypes)) {
    const callee = file.profile.calleeName(call);
    if (!callee || !FS_PATH_METHODS.test(callee)) continue;
    const args = call.childForFieldName("arguments");
    if (args && UNTRUSTED_PATH_INPUT.test(args.text)) {
      findings.push(
        finding(
          file,
          call,
          "A01:2021 - Broken Access Control (Path Traversal)",
          "CWE-22",
          "Validate and normalise file paths derived from user input before passing them to filesystem calls; reject paths containing '..'."
        )
      );
    }
  }
}

function scanInsecureDeserialization(file: AstFile, findings: OwaspFinding[]): void {
  for (const call of file.root.descendantsOfType(file.profile.callNodeTypes)) {
    const callee = file.profile.calleeName(call);
    if (!callee) continue;

    if (isJsFamily(file) && callee === "eval") {
      const firstArg = call.childForFieldName("arguments")?.namedChild(0);
      if (firstArg?.text.startsWith("JSON.")) {
        findings.push(
          finding(
            file,
            call,
            "A08:2021 - Software and Data Integrity Failures (Insecure Deserialization)",
            "CWE-502",
            "Use JSON.parse instead of eval for JSON."
          )
        );
      }
    }

    if (file.language === "python" && callee === "yaml.load") {
      const args = call.childForFieldName("arguments");
      if (!args?.text.includes("SafeLoader")) {
        findings.push(
          finding(
            file,
            call,
            "A08:2021 - Software and Data Integrity Failures (Insecure Deserialization)",
            "CWE-502",
            "Use a safe-mode YAML loader (e.g. yaml.safe_load / yaml.load(..., Loader=yaml.SafeLoader))."
          )
        );
      }
    }
  }
}

const SSRF_CALLEES = new Set(["fetch", "axios", "axios.get", "axios.post", "http.request"]);

function scanSsrf(file: AstFile, findings: OwaspFinding[]): void {
  if (!isJsFamily(file)) return;
  for (const call of file.root.descendantsOfType(file.profile.callNodeTypes)) {
    const callee = file.profile.calleeName(call);
    if (!callee || !SSRF_CALLEES.has(callee)) continue;
    const firstArg = call.childForFieldName("arguments")?.namedChild(0);
    if (firstArg && firstArg.type !== "string" && firstArg.type !== "template_string") {
      findings.push(
        finding(
          file,
          call,
          "A10:2021 - Server-Side Request Forgery (SSRF)",
          "CWE-918",
          "Validate and allowlist any URL built from user input before making an outbound request."
        )
      );
    }
  }
}

const CREDENTIAL_NAME = /password|token|secret/i;
const EQUALITY_OPERATORS = new Set(["==", "==="]);

function scanHardcodedCredentialComparison(file: AstFile, findings: OwaspFinding[]): void {
  const comparisonNodeTypes = file.language === "python" ? ["comparison_operator"] : ["binary_expression"];
  for (const node of file.root.descendantsOfType(comparisonNodeTypes)) {
    const operatorChild = [...Array(node.childCount)].map((_, i) => node.child(i)).find((c) => c && !c.isNamed && EQUALITY_OPERATORS.has(c.text));
    if (!operatorChild) continue;

    const operands = node.namedChildren;
    const hasCredentialName = operands.some((n) => CREDENTIAL_NAME.test(n.text) && !file.profile.stringNodeTypes.includes(n.type));
    const hasStringLiteral = operands.some((n) => file.profile.stringNodeTypes.includes(n.type));
    if (hasCredentialName && hasStringLiteral) {
      findings.push(
        finding(
          file,
          node,
          "A07:2021 - Identification and Authentication Failures",
          "CWE-798",
          "Never compare credentials against a hardcoded literal; use a constant-time comparison against a securely stored, hashed value."
        )
      );
    }
  }
}

function scanPythonCommandInjection(file: AstFile, findings: OwaspFinding[]): void {
  if (file.language !== "python") return;
  for (const call of file.root.descendantsOfType(file.profile.callNodeTypes)) {
    const callee = file.profile.calleeName(call);
    if (!callee || !/^subprocess\.(call|run|Popen|check_call|check_output)$/.test(callee)) continue;
    const args = call.childForFieldName("arguments");
    const shellTrue = args
      ?.descendantsOfType(["keyword_argument"])
      .some((kw) => kw.childForFieldName("name")?.text === "shell" && kw.childForFieldName("value")?.text === "True");
    if (shellTrue) {
      findings.push(
        finding(
          file,
          call,
          "A03:2021 - Injection (Command)",
          "CWE-78",
          "Avoid shell=True with subprocess; pass the command as an argument list instead of letting a shell interpret it."
        )
      );
    }
  }
}

function scanJavaCommandInjection(file: AstFile, findings: OwaspFinding[]): void {
  if (file.language !== "java") return;
  for (const call of file.root.descendantsOfType(file.profile.callNodeTypes)) {
    const callee = file.profile.calleeName(call);
    if (callee && /Runtime.*\.exec$/.test(callee)) {
      findings.push(
        finding(
          file,
          call,
          "A03:2021 - Injection (Command)",
          "CWE-78",
          "Avoid Runtime.exec with untrusted input; validate/allowlist arguments or use a safer process API."
        )
      );
    }
  }
}

function scanGoCommandInjection(file: AstFile, findings: OwaspFinding[]): void {
  if (file.language !== "go") return;
  for (const call of file.root.descendantsOfType(file.profile.callNodeTypes)) {
    const callee = file.profile.calleeName(call);
    if (callee === "exec.Command") {
      findings.push(
        finding(
          file,
          call,
          "A03:2021 - Injection (Command)",
          "CWE-78",
          "Validate/allowlist arguments passed to exec.Command; never build them from unsanitised input."
        )
      );
    }
  }
}

export function scanOwaspPatterns(files: SampledFile[]): OwaspFinding[] {
  const astFiles = parseFiles(files);
  const findings: OwaspFinding[] = [];

  for (const file of astFiles) {
    scanSqlInjection(file, findings);
    scanSqlStringConcatenation(file, findings);
    scanXssInnerHtml(file, findings);
    scanPathTraversal(file, findings);
    scanInsecureDeserialization(file, findings);
    scanSsrf(file, findings);
    scanHardcodedCredentialComparison(file, findings);
    scanPythonCommandInjection(file, findings);
    scanJavaCommandInjection(file, findings);
    scanGoCommandInjection(file, findings);
  }

  return findings;
}
