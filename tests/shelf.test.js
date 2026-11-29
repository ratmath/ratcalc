import { describe, expect, test } from "bun:test";
import { Rational } from "@ratmath/core";
import * as Ratmath from "ratmath";
import { SHELF_HELP, SHELF_NAMES, createSession, describeLibrary } from "../src/session.js";

const run = (session, code) => {
  const result = session.evaluate(code);
  if (!result.ok) throw result.error;
  return result;
};

describe("the RatMath Shelf in RatCalc", () => {
  test("every Shelf library is a name", () => {
    const s = createSession({ shelf: Ratmath });
    expect(SHELF_NAMES.length).toBe(14);
    for (const name of SHELF_NAMES) {
      if (name === "analytic") continue;
      expect(run(s, name).value).toBe(Ratmath[name]);
    }
    expect(run(s, "Ratmath.linalg === linalg").value).toBe(true);
    expect(run(s, "Ratmath").text).toBe(`[Ratmath: Core and the RatMath Shelf; help("shelf") lists the libraries]`);
    expect(run(s, "linalg").text).toBe("[library linalg: 62 names; help(linalg) lists them]".replace("62", String(Object.keys(Ratmath.linalg).length)));
  });

  test("analytic stays a scope maker and carries the library", () => {
    const s = createSession({ shelf: Ratmath });
    expect(run(s, "analytic.TaylorModel === Ratmath.analytic.TaylorModel").value).toBe(true);
    expect(run(s, "analytic({ digits: 40 }).exp(R`1`).high.subtract(analytic({ digits: 40 }).exp(R`1`).low).lessThan(R`1/10^40`)").value).toBe(true);
  });

  test("refining answers show exactly, .quick is the preview", () => {
    const s = createSession({ shelf: Ratmath });
    const det = run(s, "M = [[1, 2], [3, 4]]; linalg.det(M)");
    expect(det.text).toBe("-2");
    expect(run(s, "linalg.det(M).quick.value").value).toBe(-2);
    expect(run(s, "linalg.inverse([[2, 1], [1, 2]])").text).toBe("[2/3, -1/3]\n[-1/3, 2/3]");
  });

  test("values from several libraries", () => {
    const s = createSession({ shelf: Ratmath });
    expect(run(s, "stats.mean([1, 2, 3, 4])").value).toEqual(new Rational(5, 2));
    expect(run(s, 'symbolic.simplify("(x^2 - 1)/(x - 1)")').text).toBe("x + 1");
    expect(run(s, "numtheory.factor(360).map(f => `${f.prime}^${f.exponent}`).join(' ')").text).toBe("2^3 3^2 5^1");
  });

  test("help covers the Shelf", () => {
    const s = createSession({ shelf: Ratmath });
    expect(run(s, 'help("shelf")').text).toBe(SHELF_HELP);
    expect(run(s, "help(Ratmath)").text).toBe(SHELF_HELP);
    for (const name of SHELF_NAMES) expect(SHELF_HELP).toContain(name);
    expect(run(s, "help(linalg)").text).toBe(describeLibrary(Ratmath.linalg, "linalg"));
    expect(run(s, 'help("stats")').text).toContain("functions:");
    expect(run(s, "help(analytic)").text).toContain("TaylorModel");
    expect(run(s, 'help("analytic")').text).toContain("Taylor models:");
    expect(run(s, "help()").text).toContain('help("shelf")');
  });

  test("without the Shelf, its names explain themselves", () => {
    const bare = createSession();
    expect(bare.evaluate("linalg").text).toBe("ReferenceError: linalg needs the RatMath Shelf, which this calculator was started without");
    expect(run(bare, "R`1/2 + 1/3`").text).toBe("5/6 = 0.8#3");
    expect(run(bare, "analytic({ digits: 20 }).pi").value).toBeDefined();
    const loading = createSession({ shelfLoading: true });
    expect(loading.evaluate("stats.mean([1, 2])").text).toBe("ReferenceError: stats is still loading (the RatMath Shelf); try again in a moment");
    expect(run(loading, 'help("linalg")').text).toContain("still loading");
    loading.useShelf(Ratmath);
    expect(run(loading, "stats.mean([1, 2])").value).toEqual(new Rational(3, 2));
  });
});
