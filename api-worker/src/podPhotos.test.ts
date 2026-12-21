import { describe, expect, it } from "vitest";
import { podPhotoKeys } from "./podPhotos";

describe("podPhotoKeys", () => {
  it("returns nothing when there is no photo", () => {
    expect(podPhotoKeys([])).toEqual([]);
  });

  it("takes only the newest photo when none has a slot (legacy upload)", () => {
    expect(podPhotoKeys([{ object_key: "new", slot: null }, { object_key: "old", slot: null }])).toEqual(["new"]);
  });

  it("orders slotted photos as Foto 1..3 and skips empty slots", () => {
    expect(
      podPhotoKeys([
        { object_key: "c", slot: 3 },
        { object_key: "a", slot: 1 },
        { object_key: "legacy", slot: null },
      ]),
    ).toEqual(["a", "c"]);
  });

  it("ignores slots outside 1..3", () => {
    expect(podPhotoKeys([{ object_key: "x", slot: 7 }, { object_key: "b", slot: 2 }])).toEqual(["b"]);
  });
});
