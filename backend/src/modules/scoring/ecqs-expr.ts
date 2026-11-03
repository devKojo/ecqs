// ECQS-Expr v1: the deliberately small expression language the method registry uses to describe a formula
// (traceability spec 6.5). Decimal literals, + - * /, parentheses, named variables, and the functions clamp, max, min,
// mean and sum. There is no general eval and no way to reach anything outside the variables passed in.
//
// A registered expression must give the same answer as the code it describes; ecqs-expr.test.ts and
// method-registry.test.ts check that over a grid of inputs.

export class ExprError extends Error {}

type Token = { kind: "num"; value: number } | { kind: "id"; name: string } | { kind: "op"; op: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
    } else if (/[0-9.]/.test(ch)) {
      const match = /^(?:\d+\.?\d*|\.\d+)/.exec(source.slice(i));
      if (!match) throw new ExprError(`Bad number at position ${i}`);
      tokens.push({ kind: "num", value: Number(match[0]) });
      i += match[0].length;
    } else if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i))!;
      tokens.push({ kind: "id", name: match[0] });
      i += match[0].length;
    } else if ("+-*/(),".includes(ch)) {
      tokens.push({ kind: "op", op: ch });
      i++;
    } else {
      throw new ExprError(`Unexpected character "${ch}" at position ${i}`);
    }
  }
  return tokens;
}

type Node =
  | { t: "num"; v: number }
  | { t: "var"; name: string }
  | { t: "neg"; x: Node }
  | { t: "bin"; op: string; l: Node; r: Node }
  | { t: "call"; fn: string; args: Node[] };

const FUNCTIONS = new Set(["clamp", "max", "min", "mean", "sum"]);

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    const node = this.expr();
    if (this.pos < this.tokens.length) throw new ExprError("Unexpected input after the end of the expression");
    return node;
  }

  private peekOp(): string | null {
    const t = this.tokens[this.pos];
    return t && t.kind === "op" ? t.op : null;
  }

  private expect(op: string): void {
    if (this.peekOp() !== op) throw new ExprError(`Expected "${op}"`);
    this.pos++;
  }

  private expr(): Node {
    let left = this.term();
    for (let op = this.peekOp(); op === "+" || op === "-"; op = this.peekOp()) {
      this.pos++;
      left = { t: "bin", op, l: left, r: this.term() };
    }
    return left;
  }

  private term(): Node {
    let left = this.unary();
    for (let op = this.peekOp(); op === "*" || op === "/"; op = this.peekOp()) {
      this.pos++;
      left = { t: "bin", op, l: left, r: this.unary() };
    }
    return left;
  }

  private unary(): Node {
    if (this.peekOp() === "-") {
      this.pos++;
      return { t: "neg", x: this.unary() };
    }
    return this.primary();
  }

  private primary(): Node {
    const token = this.tokens[this.pos];
    if (!token) throw new ExprError("Unexpected end of expression");
    if (token.kind === "num") {
      this.pos++;
      return { t: "num", v: token.value };
    }
    if (token.kind === "id") {
      this.pos++;
      if (this.peekOp() !== "(") return { t: "var", name: token.name };
      if (!FUNCTIONS.has(token.name)) throw new ExprError(`Unknown function "${token.name}"`);
      this.pos++;
      const args: Node[] = [];
      if (this.peekOp() !== ")") {
        args.push(this.expr());
        while (this.peekOp() === ",") {
          this.pos++;
          args.push(this.expr());
        }
      }
      this.expect(")");
      return { t: "call", fn: token.name, args };
    }
    if (token.op === "(") {
      this.pos++;
      const inner = this.expr();
      this.expect(")");
      return inner;
    }
    throw new ExprError(`Unexpected "${token.op}"`);
  }
}

function evalNode(node: Node, vars: Readonly<Record<string, number>>): number {
  switch (node.t) {
    case "num":
      return node.v;
    case "var": {
      // Own properties holding numbers only: a name like "constructor" or "__proto__" must not resolve through the
      // prototype chain to a host object.
      if (!Object.prototype.hasOwnProperty.call(vars, node.name) || typeof vars[node.name] !== "number") {
        throw new ExprError(`Unknown variable "${node.name}"`);
      }
      return vars[node.name]!;
    }
    case "neg":
      return -evalNode(node.x, vars);
    case "bin": {
      const l = evalNode(node.l, vars);
      const r = evalNode(node.r, vars);
      if (node.op === "+") return l + r;
      if (node.op === "-") return l - r;
      if (node.op === "*") return l * r;
      if (r === 0) throw new ExprError("Division by zero");
      return l / r;
    }
    case "call": {
      const args = node.args.map((a) => evalNode(a, vars));
      switch (node.fn) {
        case "clamp":
          if (args.length !== 3) throw new ExprError("clamp takes (x, lo, hi)");
          return Math.min(args[2]!, Math.max(args[1]!, args[0]!));
        case "max":
          if (args.length === 0) throw new ExprError("max needs at least one argument");
          return Math.max(...args);
        case "min":
          if (args.length === 0) throw new ExprError("min needs at least one argument");
          return Math.min(...args);
        case "sum":
          return args.reduce((a, b) => a + b, 0);
        default: {
          if (args.length === 0) throw new ExprError("mean needs at least one argument");
          return args.reduce((a, b) => a + b, 0) / args.length;
        }
      }
    }
  }
}

export function evaluateExpression(source: string, vars: Readonly<Record<string, number>> = {}): number {
  return evalNode(new Parser(tokenize(source)).parse(), vars);
}

// The variable names an expression reads, so a registry check can confirm every variable is accounted for.
export function expressionVariables(source: string): string[] {
  const names = new Set<string>();
  const walk = (node: Node): void => {
    if (node.t === "var") names.add(node.name);
    else if (node.t === "neg") walk(node.x);
    else if (node.t === "bin") {
      walk(node.l);
      walk(node.r);
    } else if (node.t === "call") node.args.forEach(walk);
  };
  walk(new Parser(tokenize(source)).parse());
  return [...names].sort();
}
