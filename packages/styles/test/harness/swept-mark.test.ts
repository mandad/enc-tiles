/**
 * SNDFRM04 swept-sounding mark (owner ruling 2026-12-30), evaluated by the
 * real MapLibre expression engine.
 *
 * TECSOU 4 (diver) or 6 (wire drag), as a whole list token, puts SOUNDSB1
 * (depth <= safety depth) or SOUNDGB1 (deeper) on the digits' own layer.
 */
import {
  createExpression,
  v8,
  validateStyleMin,
} from "@maplibre/maplibre-gl-style-spec";
import type { LayerSpecification } from "maplibre-gl";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  SNDFRM04,
  SWEPT_MARK_OFFSET_Y,
} from "../../src/instructions/CALLSYMPROC.js";
import { buildStyle, mentions } from "./evaluate.js";

const SAFETY_DEPTH = 10;
const style = buildStyle({ safetyDepth: SAFETY_DEPTH });

const ORIGINAL_KEYS = [
  "text-field",
  "text-font",
  "text-size",
  "text-allow-overlap",
  "symbol-placement",
];

type Layout = Record<string, unknown>;

/** Evaluate a layer's icon-image for one feature; "" means no mark. */
function marker(layout: Layout, attr: string) {
  const compiled = createExpression(
    layout["icon-image"],
    v8.layout_symbol["icon-image"] as never,
  );
  if (compiled.result === "error") {
    throw new Error(compiled.value.map(String).join(", "));
  }
  const expression = compiled.value as unknown as { evaluate: Function };
  return (depth: unknown, tecsou?: unknown): string => {
    const properties: Record<string, unknown> = {};
    if (depth !== undefined) properties[attr] = depth;
    if (tecsou !== undefined) properties["TECSOU"] = tecsou;
    const image = expression.evaluate({ zoom: 14 }, {
      type: "Point",
      properties,
    } as never) as { name: string } | null;
    return image?.name ?? "";
  };
}

const MARKED: unknown[] = ["6", "4", "3,6", "6,3", "4,6", 6, 4];
const UNMARKED: unknown[] = ["3", "16", "46", "64", "12", "2,3", "7,10", ""];

function checkTable(layout: Layout, attr: string, label: string) {
  const mark = marker(layout, attr);
  const got: string[] = [];
  const want: string[] = [];
  const row = (depth: unknown, tecsou: unknown, expected: string) => {
    const name = `${label} depth=${JSON.stringify(depth)} TECSOU=${JSON.stringify(tecsou)}`;
    got.push(`${name} => ${mark(depth, tecsou)}`);
    want.push(`${name} => ${expected}`);
  };
  for (const tecsou of MARKED) row(5, tecsou, "SOUNDSB1");
  for (const tecsou of UNMARKED) row(5, tecsou, "");
  row(5, null, "");
  row(5, undefined, "");
  row(10, "6", "SOUNDSB1");
  row(10.1, "6", "SOUNDGB1");
  row(-1.2, "6", "SOUNDSB1");
  row(45.72, "4", "SOUNDGB1");
  row("5", "6", "");
  row(null, "6", "");
  row(undefined, "6", "");
  expect(got).toEqual(want);
}

/** Every layer of the generated style whose text-field reads `attr`. */
function soundingLayers(sourceLayer: string, attr: string) {
  return (style.layers as LayerSpecification[]).filter((layer) => {
    const layout = (layer as { layout?: Layout }).layout;
    return (
      (layer as { "source-layer"?: string })["source-layer"] === sourceLayer &&
      layout?.["text-field"] !== undefined &&
      mentions(layout["text-field"], attr)
    );
  });
}

const CALLERS: [string, string][] = [
  ["SOUNDG", "DEPTH"],
  ["UWTROC", "VALSOU"],
  ["OBSTRN", "VALSOU"],
  ["WRECKS", "VALSOU"],
];

describe("SNDFRM04 swept mark", () => {
  test("mark table through the function (DEPTH)", () => {
    const layer = SNDFRM04(
      { mode: "DAY", safetyDepth: SAFETY_DEPTH } as never,
      "DEPTH",
    );
    checkTable(layer.layout as Layout, "DEPTH", "SNDFRM04");
  });

  test("both bracket sprites exist in every theme sheet", () => {
    for (const theme of ["day", "dusk", "night"]) {
      const sheet = JSON.parse(
        readFileSync(
          new URL(`../../../s52/sprites/${theme}.json`, import.meta.url),
          "utf8",
        ),
      ) as Record<string, unknown>;
      expect(sheet, theme).toHaveProperty("SOUNDGB1");
      expect(sheet, theme).toHaveProperty("SOUNDSB1");
    }
  });

  test("the generated style validates", () => {
    const errors = validateStyleMin(style).map((e) => e.message);
    expect(errors).toEqual([]);
  });
});

describe.each(CALLERS)("%s swept mark (%s)", (sourceLayer, attr) => {
  const layers = soundingLayers(sourceLayer, attr);

  test("the generated style has at least one sounding layer", () => {
    expect(layers.length).toBeGreaterThan(0);
  });

  test("mark table", () => {
    for (const layer of layers) {
      checkTable(layer.layout as Layout, attr, layer.id);
    }
  });

  test("the shoal test is the text-color predicate", () => {
    for (const layer of layers) {
      const image = (layer.layout as Layout)["icon-image"] as unknown[];
      const color = (layer.paint as Layout)["text-color"] as unknown[];
      expect(image[0]).toBe("case");
      expect((image[2] as unknown[])[1]).toEqual(color[1]);
    }
  });

  test("layout keys: originals first, then the fitted icon, nothing optional", () => {
    for (const layer of layers) {
      const layout = layer.layout as Layout;
      expect(Object.keys(layout).slice(0, ORIGINAL_KEYS.length)).toEqual(
        ORIGINAL_KEYS,
      );
      expect(layout["icon-text-fit"]).toBe("width");
      expect(layout["icon-text-fit-padding"]).toEqual([0, 1, 0, 1]);
      // Centred (0) runs the bracket through the digits; the ink starts 6.5 px
      // below the sprite centre, so more than ~4 px leaves a visible gap.
      expect(layout["icon-offset"]).toEqual([0, SWEPT_MARK_OFFSET_Y]);
      expect(SWEPT_MARK_OFFSET_Y).toBeGreaterThan(1.5);
      expect(SWEPT_MARK_OFFSET_Y).toBeLessThan(4);
      for (const key of [
        "icon-allow-overlap",
        "icon-ignore-placement",
        "icon-optional",
        "text-optional",
      ]) {
        expect(layout).not.toHaveProperty(key);
      }
    }
  });
});
