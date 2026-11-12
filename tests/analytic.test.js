import { describe, expect, test } from "bun:test";
import { R, RationalInterval } from "@ratmath/core";
import { TaylorModel } from "@ratmath/analytic";
import { ANALYTIC_HELP, HELP_TEXT, createSession, roundedInterval } from "../src/session.js";

const run = (session, code) => {
  const result = session.evaluate(code);
  if (!result.ok) throw result.error;
  return result;
};

describe("certified functions (A, @ratmath/analytic)", () => {
  test("A.exp and A.pi give 30-digit enclosures, shown rounded outward", () => {
    const s = createSession();
    const exp = run(s, "A.exp(R`1/3`)");
    expect(exp.value).toBeInstanceOf(RationalInterval);
    expect(exp.value.high.subtract(exp.value.low).lessThan(R`1/10^30`)).toBe(true);
    expect(exp.text).toBe("1.39561242508608952862812531960[2:3]");
    expect(run(s, "A.pi").text).toBe("3.1415926535897932384626433832[79:80]");
    const pi = run(s, "A.pi").value;
    // π lies in [below, above]; a valid enclosure at any precision overlaps it.
    const below = R`3.141592653589793238462643383279502884197169399375105820974944592`;
    const above = R`3.141592653589793238462643383279502884197169399375105820974944593`;
    expect(pi.low.lessThanOrEqual(above) && below.lessThanOrEqual(pi.high)).toBe(true);
  });

  test("intervals give their range; failed hypotheses raise AnalyticError", () => {
    const s = createSession();
    expect(run(s, "A.sin(R`-1:1`).high.lessThan(R`0.8415`)").value).toBe(true);
    const log = s.evaluate("A.log(R`0:1`)");
    expect(log.ok).toBe(false);
    expect(log.text).toContain("AnalyticError");
  });

  test("analytic({ digits }) makes another precision", () => {
    const s = createSession();
    const v = run(s, "B = analytic({ digits: 60 }); B.atan(R`1/5`)").value;
    expect(v.high.subtract(v.low).lessThan(R`1/10^60`)).toBe(true);
  });

  test("Taylor models display, evaluate, integrate and describe themselves", () => {
    const s = createSession();
    const m = run(s, "m = A.model(x => A.exp(A.sin(x)), R`0:1`)");
    expect(m.value).toBeInstanceOf(TaylorModel);
    expect(m.text).toContain("·(x - 1/2)");
    expect(run(s, "m.at(R`1/3`)").text).toStartWith("1.387071");
    expect(run(s, "m.integral()").text).toStartWith("1.631869");
    expect(run(s, "help(m)").text).toStartWith("Taylor model on [0, 1]");
  });

  test("integrals, ranges and user series", () => {
    const s = createSession();
    expect(run(s, "A.integral(x => A.exp(A.sin(x)), 0, 1)").text).toStartWith("1.631869608418051[");
    expect(run(s, "A.range(x => x.multiply(A.cos(x)), R`0:3`)").value.low.lessThan(R`-2.96`)).toBe(true);
    const sum = run(s, "A.series(R`-1/2:1/2`, { centre: 0, coefficient: k => R`1/2^${k}`, rule: \"ratio\", q: R`1/4` }).at(R`1/4`)").value;
    expect(sum.containsValue(R`8/7`)).toBe(true);
  });

  test("help covers it", () => {
    const s = createSession();
    expect(HELP_TEXT).toContain('help("analytic")');
    expect(run(s, 'help("analytic")').text).toBe(ANALYTIC_HELP);
    expect(run(s, "help(A)").text).toBe(ANALYTIC_HELP);
  });

  test("every A. example line in the help runs", () => {
    const s = createSession();
    const lines = ANALYTIC_HELP.split("\n").map((line) => line.trim())
      .filter((line) => /^(A\.|B = |m = |s = |m\.at|s\.at)/.test(line))
      .map((line) => line.split(/\s{2,}|\s->|\s\(the/)[0])
      .filter((line) => !line.startsWith("A.log"));
    expect(lines.length).toBeGreaterThan(8);
    for (const line of lines) expect(s.evaluate(line).ok, line).toBe(true);
  });
});

describe("roundedInterval", () => {
  test("rounds outward and factors the shared prefix", () => {
    expect(roundedInterval(R`1/3:1/2`, 3)).toBe("0.333:0.500");
    expect(roundedInterval(R`1231/1000:1259/1000`, 2)).toBe("1.2[3:6]");
    expect(roundedInterval(R`-1/3:1/3`, 2)).toBe("-0.34:0.34");
    expect(roundedInterval(R`1/4:1/4`, 2)).toBe("0.25");
    const iv = R`1.2[3:6]`;
    expect(iv.containsValue(R`1231/1000`) && iv.containsValue(R`1259/1000`)).toBe(true);
  });

  test("a long-period interval no longer breaks the display", () => {
    const s = createSession();
    expect(s.evaluate("R`1/19683:2/19683`").ok).toBe(true);
  });
});

