import { describe, expect, it } from "vitest";
import { formatEuros, parseEuros } from "../src/index.js";

describe("money", () => {
  it("formats cents as euros in French", () => {
    expect(formatEuros(4550).replace(/\s/g, " ")).toBe("45,50 €");
  });
  it("parses euro input", () => {
    expect(parseEuros("45")).toBe(4500);
    expect(parseEuros("45,5")).toBe(4550);
    expect(parseEuros(" 12.34 € ")).toBe(1234);
    expect(parseEuros("abc")).toBeNull();
    expect(parseEuros("1.234")).toBeNull();
  });
});
