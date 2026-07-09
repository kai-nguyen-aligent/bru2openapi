import { describe, it, expect } from "vitest";
import { buildDockerRunArgs } from "../src/libs/docker.js";
import { resolve } from "node:path";

describe("buildDockerRunArgs", () => {
  const tag = "bru2openapi:0.1.0";
  const collectionDir = "./my-collection";

  it("builds basic docker run args", () => {
    const resolved = {
      env: "Development",
      baseUrlVar: "BaseUrl",
      format: "json",
      getOnly: true,
      includeFolders: [],
      excludeFolders: [],
      out: "./.out-data",
      forceArrayJPaths: [],
    };

    const args = buildDockerRunArgs(tag, { collectionDir, resolved });

    expect(args[0]).toBe("run");
    expect(args[1]).toBe("--rm");
    expect(args).toContain("-e");
    expect(args).toContain("BRUNO_ENV=Development");
    expect(args).toContain("BRUNO_BASE_URL_VAR=BaseUrl");
    expect(args).toContain("RESPONSE_FORMAT=json");
    expect(args).toContain("GET_REQUESTS_ONLY=true");

    // Volume mounts
    const absCollection = resolve(collectionDir);
    const absOutput = resolve(resolved.out);
    expect(args).toContain(`${absCollection}:/collection:ro`);
    expect(args).toContain(`${absOutput}:/.out-data`);

    // Image tag is last
    expect(args[args.length - 1]).toBe(tag);
  });

  it("includes INCLUDE_FOLDERS when set", () => {
    const resolved = {
      env: "Dev",
      baseUrlVar: "Url",
      format: "json",
      getOnly: true,
      includeFolders: ["Stores", "Products"],
      excludeFolders: [],
      out: ".",
      forceArrayJPaths: [],
    };

    const args = buildDockerRunArgs(tag, { collectionDir, resolved });
    expect(args).toContain("INCLUDE_FOLDERS=Stores,Products");
  });

  it("includes EXCLUDE_FOLDERS when set", () => {
    const resolved = {
      env: "Dev",
      baseUrlVar: "Url",
      format: "json",
      getOnly: true,
      includeFolders: [],
      excludeFolders: ["Returns", "Coupons"],
      out: ".",
      forceArrayJPaths: [],
    };

    const args = buildDockerRunArgs(tag, { collectionDir, resolved });
    expect(args).toContain("EXCLUDE_FOLDERS=Returns,Coupons");
  });

  it("includes FORCE_ARRAY_JPATHS when set", () => {
    const resolved = {
      env: "Dev",
      baseUrlVar: "Url",
      format: "xml",
      getOnly: true,
      includeFolders: [],
      excludeFolders: [],
      out: ".",
      forceArrayJPaths: ["Stores", "Order.Payments"],
    };

    const args = buildDockerRunArgs(tag, { collectionDir, resolved });
    expect(args).toContain("FORCE_ARRAY_JPATHS=Stores,Order.Payments");
  });

  it("does not include optional env vars when empty", () => {
    const resolved = {
      env: "Dev",
      baseUrlVar: "Url",
      format: "json",
      getOnly: false,
      includeFolders: [],
      excludeFolders: [],
      out: ".",
      forceArrayJPaths: [],
    };

    const args = buildDockerRunArgs(tag, { collectionDir, resolved });
    const envArgs = args.filter(a => typeof a === "string" && a.startsWith("INCLUDE_FOLDERS"));
    expect(envArgs).toHaveLength(0);
  });
});
