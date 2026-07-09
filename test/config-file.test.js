import { describe, it, expect, beforeEach } from "vitest";
import { resolveConfig } from "../src/libs/config-file.js";

describe("resolveConfig", () => {
  const emptyFlags = {};

  it("uses defaults when no flags or config", () => {
    const result = resolveConfig(emptyFlags, null);
    expect(result.env).toBeUndefined();
    expect(result.baseUrlVar).toBeUndefined();
    expect(result.format).toBe("json");
    expect(result.getOnly).toBe(true);
    expect(result.includeFolders).toEqual([]);
    expect(result.excludeFolders).toEqual([]);
    expect(result.out).toBe(".");
    expect(result.forceArrayJPaths).toEqual([]);
  });

  it("uses config file values when no flags", () => {
    const configFileResult = {
      config: {
        env: "Staging",
        baseUrlVar: "ApiUrl",
        format: "xml",
        getOnly: false,
        include: ["Stores", "Products"],
        out: "./specs",
        forceArrayJPaths: ["Stores", "Order.Payments"],
      },
      warnings: [],
    };
    const result = resolveConfig(emptyFlags, configFileResult);
    expect(result.env).toBe("Staging");
    expect(result.baseUrlVar).toBe("ApiUrl");
    expect(result.format).toBe("xml");
    expect(result.getOnly).toBe(false);
    expect(result.includeFolders).toEqual(["Stores", "Products"]);
    expect(result.out).toBe("./specs");
    expect(result.forceArrayJPaths).toEqual(["Stores", "Order.Payments"]);
  });

  it("CLI flags override config file values", () => {
    const flags = {
      env: "Production",
      "base-url-var": "ProdUrl",
      format: "json",
      "get-only": true,
      include: "Orders",
      out: "./output",
    };
    const configFileResult = {
      config: {
        env: "Staging",
        baseUrlVar: "ApiUrl",
        format: "xml",
        getOnly: false,
        include: ["Stores", "Products"],
        out: "./specs",
      },
      warnings: [],
    };
    const result = resolveConfig(flags, configFileResult);
    expect(result.env).toBe("Production");
    expect(result.baseUrlVar).toBe("ProdUrl");
    expect(result.format).toBe("json");
    expect(result.getOnly).toBe(true);
    expect(result.includeFolders).toEqual(["Orders"]);
    expect(result.out).toBe("./output");
  });

  it("include ALL returns empty array (meaning all folders)", () => {
    const flags = { include: "ALL" };
    const result = resolveConfig(flags, null);
    expect(result.includeFolders).toEqual([]);
  });

  it("include ALL is case-insensitive", () => {
    expect(resolveConfig({ include: "all" }, null).includeFolders).toEqual([]);
    expect(resolveConfig({ include: "All" }, null).includeFolders).toEqual([]);
  });

  it("include ALL in config file works", () => {
    const configFileResult = {
      config: { include: "ALL" },
      warnings: [],
    };
    const result = resolveConfig(emptyFlags, configFileResult);
    expect(result.includeFolders).toEqual([]);
  });

  it("CLI --include ALL overrides config include list", () => {
    const flags = { include: "ALL" };
    const configFileResult = {
      config: { include: ["Stores", "Products"] },
      warnings: [],
    };
    const result = resolveConfig(flags, configFileResult);
    expect(result.includeFolders).toEqual([]);
  });

  it("parses comma-separated include", () => {
    const flags = { include: "Stores, Products, Orders" };
    const result = resolveConfig(flags, null);
    expect(result.includeFolders).toEqual(["Stores", "Products", "Orders"]);
  });

  it("parses comma-separated exclude", () => {
    const flags = { exclude: "Returns, Coupons" };
    const result = resolveConfig(flags, null);
    expect(result.excludeFolders).toEqual(["Returns", "Coupons"]);
  });

  it("CLI exclude overrides config exclude", () => {
    const flags = { exclude: "Orders" };
    const configFileResult = {
      config: { exclude: ["Returns", "Coupons"] },
      warnings: [],
    };
    const result = resolveConfig(flags, configFileResult);
    expect(result.excludeFolders).toEqual(["Orders"]);
  });

  it("--include ALL,Stores throws an error", () => {
    const flags = { include: "ALL,Stores" };
    expect(() => resolveConfig(flags, null)).toThrow(
      "'ALL' cannot be combined with specific folder names"
    );
  });

  it("--include all,Products throws (case-insensitive)", () => {
    const flags = { include: "all,Products" };
    expect(() => resolveConfig(flags, null)).toThrow(
      "'ALL' cannot be combined with specific folder names"
    );
  });
});
