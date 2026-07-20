import { describe, it, expect } from "vitest";
import { normalizePlan } from "./base.js";

describe("normalizePlan", () => {
  it("converts plain strings to plan items", () => {
    const result = normalizePlan(["Find the sword", "Defeat the dragon"]);
    expect(result).toEqual([
      { id: 1, description: "Find the sword", status: "to-do" },
      { id: 2, description: "Defeat the dragon", status: "to-do" },
    ]);
  });

  it("preserves structured plan items", () => {
    const input = [
      { id: 1, description: "Quest A", status: "completed", remark: "Done!" },
    ];
    const result = normalizePlan(input);
    expect(result[0]).toEqual(input[0]);
  });

  it("handles mixed string and object items", () => {
    const input = [
      "Simple task",
      { id: 5, description: "Complex task", status: "in-progress" },
    ];
    const result = normalizePlan(input);
    expect(result).toHaveLength(2);
    expect(result[0].status).toBe("to-do");
    expect(result[1].id).toBe(5);
  });

  it("provides defaults for missing fields", () => {
    const result = normalizePlan([{ description: "Partial item" }]);
    expect(result[0].id).toBe(1);
    expect(result[0].status).toBe("to-do");
  });

  it("auto-increments IDs for string items after structured items", () => {
    const input = [
      { id: 10, description: "Quest A", status: "to-do" },
      "Next task",
    ];
    const result = normalizePlan(input);
    expect(result[0].id).toBe(10);
    expect(result[1].id).toBe(2);
  });

  it("converts non-string non-object items to strings", () => {
    const result = normalizePlan([123, null, undefined]);
    expect(result[0].description).toBe("123");
    expect(result[1].description).toBe("null");
    expect(result[2].description).toBe("undefined");
  });

  it("preserves remark when present and omits when absent", () => {
    const result = normalizePlan([
      { id: 1, description: "With remark", status: "to-do", remark: "Note" },
      { id: 2, description: "Without remark", status: "to-do" },
    ]);
    expect(result[0].remark).toBe("Note");
    expect(result[1].remark).toBeUndefined();
  });
});
