/**
 * SNDFRM04 sounding digits, printed by the real MapLibre expression engine.
 *
 * The S-52 / S-101 rule TRUNCATES: integer part below 10 always shows one
 * decimal, below 31 shows one decimal when the fraction is non-zero, and
 * everything else is the whole number with no thousands separator. Drying
 * heights keep a leading "-" (deliberate deviation, see CALLSYMPROC.ts).
 */
import { createExpression, v8 } from "@maplibre/maplibre-gl-style-spec";
import type { LayerSpecification } from "maplibre-gl";
import { describe, expect, test } from "vitest";
import { listIncludes } from "../../src/filters.js";
import { SNDFRM04 } from "../../src/instructions/CALLSYMPROC.js";
import { buildStyle, mentions } from "./evaluate.js";

const SAFETY_DEPTH = 10;
const style = buildStyle({ safetyDepth: SAFETY_DEPTH });

type Printer = (value: number) => string;

function printer(textField: unknown, attr: string): Printer {
  const compiled = createExpression(
    textField,
    v8.layout_symbol["text-field"] as never,
  );
  if (compiled.result === "error") {
    throw new Error(compiled.value.map(String).join(", "));
  }
  const expression = compiled.value as unknown as { evaluate: Function };
  return (value) =>
    String(
      expression.evaluate({ zoom: 14 }, {
        type: "Point",
        properties: { [attr]: value },
      } as never),
    );
}

/** The rule applied to the value's decimal string; no float arithmetic. */
function expected(value: number): string {
  let text = String(value);
  if (/e/i.test(text)) throw new Error(`unexpected exponent form ${text}`);
  const negative = text.startsWith("-");
  if (negative) text = text.slice(1);
  const [integer, fraction = ""] = text.split(".");
  const whole = Number(integer); // an integer string: exact
  const digits =
    whole < 10 || (whole < 31 && /[1-9]/.test(fraction))
      ? `${integer}.${fraction[0] ?? "0"}`
      : integer;
  return (negative ? "-" : "") + digits;
}

const TABLE: [number, string][] = [
  [0, "0.0"],
  [0.4, "0.4"],
  [4.57, "4.5"],
  [5, "5.0"],
  [9.99, "9.9"],
  [10, "10"],
  [10.04, "10.0"],
  [18.2, "18.2"],
  [29.95, "29.9"],
  [30, "30"],
  [30.9, "30.9"],
  [31, "31"],
  [31.4, "31"],
  [45.72, "45"],
  [99.9, "99"],
  [100, "100"],
  [999.99, "999"],
  [1000, "1000"],
  [1234.5, "1234"],
  [12345.6, "12345"],
  [-0.05, "-0.0"],
  [-1.2, "-1.2"],
  [-12.3, "-12.3"],
  [-45.72, "-45"],
];

/** Every layer of the generated style whose text-field reads `attr`. */
function soundingLayers(sourceLayer: string, attr: string) {
  return (style.layers as LayerSpecification[]).filter((layer) => {
    const layout = (layer as { layout?: Record<string, unknown> }).layout;
    return (
      (layer as { "source-layer"?: string })["source-layer"] === sourceLayer &&
      layout?.["text-field"] !== undefined &&
      mentions(layout["text-field"], attr)
    );
  });
}

/** SNDFRM04's own text-field for `attr`. */
function textFieldOf(attr: string): unknown {
  const layer = SNDFRM04(
    { mode: "DAY", safetyDepth: SAFETY_DEPTH } as never,
    attr,
  );
  return (layer.layout as Record<string, unknown>)["text-field"];
}

const CALLERS: [string, string][] = [
  ["SOUNDG", "DEPTH"],
  ["UWTROC", "VALSOU"],
  ["OBSTRN", "VALSOU"],
  ["WRECKS", "VALSOU"],
];

describe("SNDFRM04 digits", () => {
  const print = printer(textFieldOf("DEPTH"), "DEPTH");

  test("the expected() oracle agrees with the hand table", () => {
    for (const [value, text] of TABLE) expect(expected(value)).toBe(text);
  });

  test.each(TABLE)("%s prints %s", (value, text) => {
    expect(print(value)).toBe(text);
  });

  test("every hundredth from 0.00 to 120.00, and negated, prints exactly", () => {
    const wrong: string[] = [];
    for (let hundredths = 0; hundredths <= 12000; hundredths++) {
      for (const value of [hundredths / 100, -hundredths / 100]) {
        const got = print(value);
        if (got !== expected(value)) wrong.push(`${value} => ${got}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  // A float32 property sits just under some tenths (fround(2.3) = 2.2999999);
  // this loop fails if the epsilon guard is removed.
  test("the same hundredths stored as float32 print as their decimal", () => {
    const wrong: string[] = [];
    for (let hundredths = 0; hundredths <= 12000; hundredths++) {
      for (const value of [hundredths / 100, -hundredths / 100]) {
        const got = print(Math.fround(value));
        if (got !== expected(value)) wrong.push(`${value} => ${got}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("no number-format, and the attribute is findable by string search", () => {
    for (const attr of ["DEPTH", "VALSOU"]) {
      const json = JSON.stringify(textFieldOf(attr));
      expect(json).not.toContain("number-format");
      expect(json).toContain(`["get","${attr}"]`);
    }
  });
});

describe.each(CALLERS)("%s sounding layers (%s)", (sourceLayer, attr) => {
  const layers = soundingLayers(sourceLayer, attr);

  test("the generated style has at least one", () => {
    expect(layers.length).toBeGreaterThan(0);
  });

  test("print the table", () => {
    for (const layer of layers) {
      const print = printer(
        (layer.layout as Record<string, unknown>)["text-field"],
        attr,
      );
      for (const [value, text] of TABLE) {
        expect(`${layer.id} ${value} => ${print(value)}`).toBe(
          `${layer.id} ${value} => ${text}`,
        );
      }
    }
  });

  test("keep the safety-depth text-color and draw only the swept mark", () => {
    for (const layer of layers) {
      const color = (layer.paint as Record<string, unknown>)["text-color"];
      expect(Array.isArray(color) && color.length).toBe(4);
      expect((color as unknown[])[0]).toBe("case");
      expect((color as unknown[])[1]).toEqual([
        "<=",
        ["get", attr],
        SAFETY_DEPTH,
      ]);
      // The only icon is the swept bracket (swept-mark.test.ts).
      expect((layer.layout as Record<string, unknown>)["icon-image"]).toEqual([
        "case",
        [
          "all",
          ["==", ["typeof", ["get", attr]], "number"],
          listIncludes("TECSOU", "4", "6"),
        ],
        ["case", ["<=", ["get", attr], SAFETY_DEPTH], "SOUNDSB1", "SOUNDGB1"],
        "",
      ]);
    }
  });
});
