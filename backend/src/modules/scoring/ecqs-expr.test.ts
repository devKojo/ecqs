import { describe, expect, it } from "vitest";
import { ExprError, evaluateExpression, expressionVariables } from "./ecqs-expr";

describe("ECQS-Expr evaluator", () => {
  it("evaluates decimal literals and respects precedence and parentheses", () => {
    expect(evaluateExpression("1 + 2 * 3")).toBe(7);
    expect(evaluateExpression("(1 + 2) * 3")).toBe(9);
    expect(evaluateExpression("10 - 4 - 3")).toBe(3);
    expect(evaluateExpression("8 / 4 / 2")).toBe(1);
    expect(evaluateExpression("0.5 + .25")).toBe(0.75);
    expect(evaluateExpression("-3 + 5")).toBe(2);
    expect(evaluateExpression("2 * -3")).toBe(-6);
    expect(evaluateExpression("--4")).toBe(4);
  });

  it("evaluates named variables", () => {
    expect(evaluateExpression("a * b + c", { a: 2, b: 3, c: 4 })).toBe(10);
    expect(evaluateExpression("w_ms * C_ms", { w_ms: 0.25, C_ms: 80 })).toBe(20);
  });

  it("supports clamp, max, min, mean and sum", () => {
    expect(evaluateExpression("clamp(150, 0, 100)")).toBe(100);
    expect(evaluateExpression("clamp(-5, 0, 100)")).toBe(0);
    expect(evaluateExpression("clamp(42, 0, 100)")).toBe(42);
    expect(evaluateExpression("max(1, 9, 3)")).toBe(9);
    expect(evaluateExpression("min(4, 2, 8)")).toBe(2);
    expect(evaluateExpression("mean(90, 80, 40, 70, 80, 100)")).toBeCloseTo(76.6666666667, 9);
    expect(evaluateExpression("sum(1, 2, 3.5)")).toBe(6.5);
    expect(evaluateExpression("sum()")).toBe(0);
  });

  it("nests function calls", () => {
    expect(evaluateExpression("clamp(100 - max(0, v - 25) * 2, 0, 100)", { v: 40 })).toBe(70);
  });

  it("rejects anything outside the language", () => {
    expect(() => evaluateExpression("1 +")).toThrow(ExprError);
    expect(() => evaluateExpression("(1 + 2")).toThrow(ExprError);
    expect(() => evaluateExpression("1 2")).toThrow(ExprError);
    expect(() => evaluateExpression("x")).toThrow(/Unknown variable/);
    expect(() => evaluateExpression("eval(1)")).toThrow(/Unknown function/);
    expect(() => evaluateExpression("process.exit(1)")).toThrow(ExprError);
    expect(() => evaluateExpression("1 ** 2")).toThrow(ExprError);
    expect(() => evaluateExpression("a; b")).toThrow(ExprError);
    expect(() => evaluateExpression("clamp(1, 2)")).toThrow(/clamp takes/);
    expect(() => evaluateExpression("max()")).toThrow(ExprError);
    expect(() => evaluateExpression("mean()")).toThrow(ExprError);
    expect(() => evaluateExpression("1 / 0")).toThrow(/Division by zero/);
    expect(() => evaluateExpression("")).toThrow(ExprError);
  });

  it("cannot reach the host: object properties and constructors are not variables", () => {
    expect(() => evaluateExpression("constructor", {})).toThrow(/Unknown variable/);
    expect(() => evaluateExpression("__proto__", {})).toThrow(/Unknown variable/);
    expect(() => evaluateExpression("toString", {})).toThrow(/Unknown variable/);
  });

  it("lists the variables an expression reads", () => {
    expect(expressionVariables("clamp(100 - v * 20, 0, 100)")).toEqual(["v"]);
    expect(expressionVariables("w_ms * C_ms + w_ss * C_ss")).toEqual(["C_ms", "C_ss", "w_ms", "w_ss"]);
    expect(expressionVariables("1 + 2")).toEqual([]);
  });
});
