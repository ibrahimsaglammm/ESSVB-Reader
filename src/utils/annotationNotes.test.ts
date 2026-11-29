import { describe, expect, it } from "vitest";
import {
  appendExtraNote,
  parseAnnotationNotes,
  removeExtraNoteAt,
  updateExtraNoteAt,
} from "./annotationNotes";

describe("annotationNotes", () => {
  it("preserves legacy single plain-text note and appends extra notes", () => {
    const first = parseAnnotationNotes("Birinci not");
    expect(first).toEqual(["Birinci not"]);

    const combined = appendExtraNote("Birinci not", "İkinci ekstra not");
    expect(parseAnnotationNotes(combined)).toEqual(["Birinci not", "İkinci ekstra not"]);

    const updated = updateExtraNoteAt(combined, 1, "Güncel ikinci not");
    expect(parseAnnotationNotes(updated)).toEqual(["Birinci not", "Güncel ikinci not"]);

    const removed = removeExtraNoteAt(updated, 0);
    expect(parseAnnotationNotes(removed)).toEqual(["Güncel ikinci not"]);
  });

  it("returns empty array for empty or whitespace notes", () => {
    expect(parseAnnotationNotes("")).toEqual([]);
    expect(parseAnnotationNotes("   ")).toEqual([]);
  });
});
