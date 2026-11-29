/**
 * RatCalc session: a JavaScript REPL with RatMath Core in scope.
 *
 * Input is JavaScript. Top-level `let`/`const`/`var`/`function`/`class`
 * declarations persist between inputs, the value of the last expression is
 * the result, and Core values display exactly (fractions, repeating decimals,
 * intervals). The `R` tag gives exact arithmetic on Core literals:
 *
 *   > x = R`1/3`
 *   1/3 = 0.#3
 *   > R`${x} + 1:2`
 *   4/3:7/3
 *
 * Shared by the terminal calculator (apps/calc) and the web calculator
 * (apps/webcalc). It is a convenience, not a security boundary: the web page
 * adds a Content-Security-Policy that blocks network access and imports.
 */
import * as Core from "@ratmath/core";
import { Refinement } from "@ratmath/core/refine";
import { createScope, TaylorModel } from "@ratmath/analytic";

const { Integer, Rational, RationalInterval } = Core;

// Names hidden from calculator input: network, imports, and escapes to the
// host page. Reading one throws a short explanation.
const BLOCKED = new Set([
  "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "Worker", "SharedWorker",
  "importScripts", "require", "process", "Bun", "Deno", "navigator", "localStorage",
  "sessionStorage", "indexedDB", "document", "window", "self", "top", "parent",
  "globalThis", "global", "opener", "frames",
]);

const SHELF_TAG = Symbol("ratcalc.shelf");

// The RatMath Shelf libraries (npm `ratmath`), each its own namespace. The
// session gets the bundle from its host: createSession({ shelf }) or
// session.useShelf(shelf) once a page has loaded it.
export const SHELF_NAMES = [
  "algebraic", "analytic", "discrete", "logic", "structures", "linalg", "numtheory",
  "geo", "complex", "chaos", "stats", "symbolic", "graphics", "finance",
];
const SHELF_GLOBALS = new Set([...SHELF_NAMES, "Ratmath"]);
const shelfLibraries = new WeakMap(); // namespace -> library name

/**
 * The Shelf namespaces as calculator names. `analytic` was already a function
 * that makes a certified scope (analytic({ digits: 60 })); it stays callable
 * and also carries the library's exports (analytic.TaylorModel, ...).
 */
function shelfBuiltins(shelf) {
  const out = { Ratmath: shelf };
  shelfLibraries.set(shelf, "shelf");
  for (const name of SHELF_NAMES) {
    if (!shelf[name]) continue;
    out[name] = shelf[name];
    shelfLibraries.set(shelf[name], name);
  }
  const library = shelf.analytic;
  const analytic = (options = {}) => createScope(options);
  for (const key of Object.keys(library ?? {})) {
    if (key === "default") continue;
    Object.defineProperty(analytic, key, { value: library[key], enumerable: true, configurable: true, writable: false });
  }
  analytic[SHELF_TAG] = "analytic";
  out.analytic = analytic;
  return out;
}

function isShelfNamespace(value) {
  return (value !== null && typeof value === "object" && shelfLibraries.has(value) && shelfLibraries.get(value) !== "shelf") ||
    (typeof value === "function" && value[SHELF_TAG] !== undefined);
}

const DISPLAY_MODES = ["both", "exact", "decimal", "mixed", "cf", "sci"];

// --- input rewriting -------------------------------------------------------

/**
 * Turn top-level declarations into assignments on the session scope, so
 * `let x = 1` in one input is visible in the next. Strings, template literals,
 * comments and nested braces are skipped.
 */
export function rewriteDeclarations(source) {
  let out = "";
  let depth = 0;
  let statementStart = true;
  for (let i = 0; i < source.length;) {
    const ch = source[i];
    const two = source.slice(i, i + 2);
    if (two === "//") { const end = source.indexOf("\n", i); const stop = end === -1 ? source.length : end; out += source.slice(i, stop); i = stop; continue; }
    if (two === "/*") { const end = source.indexOf("*/", i + 2); const stop = end === -1 ? source.length : end + 2; out += source.slice(i, stop); i = stop; continue; }
    if (ch === '"' || ch === "'" || ch === "`") {
      const stop = skipString(source, i);
      out += source.slice(i, stop); i = stop; statementStart = false; continue;
    }
    if (depth === 0 && statementStart) {
      const rest = source.slice(i);
      const declaration = rest.match(/^(let|const|var)\s+(?=[[{A-Za-z_$])/);
      if (declaration) {
        const after = rest.slice(declaration[0].length);
        // Object destructuring needs parentheses to be an assignment expression.
        if (after.startsWith("{")) {
          const end = findStatementEnd(source, i + declaration[0].length);
          out += `(${source.slice(i + declaration[0].length, end)})`;
          i = end; statementStart = false; continue;
        }
        i += declaration[0].length; statementStart = false; continue;
      }
      const named = rest.match(/^(async\s+function\*?|function\*?|class)\s+([A-Za-z_$][\w$]*)/);
      if (named) {
        const end = findBlockEnd(source, i);
        out += `${named[2]} = ${source.slice(i, end)};`;
        i = end; statementStart = true; continue;
      }
    }
    if (ch === "{" || ch === "(" || ch === "[") depth += 1;
    if (ch === "}" || ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (!/\s/.test(ch)) statementStart = depth === 0 && (ch === ";" || ch === "}") ? true : false;
    if (ch === "\n" && depth === 0) statementStart = true;
    out += ch; i += 1;
  }
  return out;
}

function skipString(source, start) {
  const quote = source[start];
  let i = start + 1;
  let depth = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") { i += 2; continue; }
    if (quote === "`" && ch === "$" && source[i + 1] === "{") { depth += 1; i += 2; continue; }
    if (quote === "`" && depth > 0) {
      if (ch === "}") depth -= 1;
      else if (ch === "`" || ch === '"' || ch === "'") { i = skipString(source, i); continue; }
      i += 1; continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return i;
}

function findStatementEnd(source, start) {
  let depth = 0;
  for (let i = start; i < source.length;) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === "`") { i = skipString(source, i); continue; }
    if (ch === "{" || ch === "(" || ch === "[") depth += 1;
    if (ch === "}" || ch === ")" || ch === "]") depth -= 1;
    if (depth === 0 && (ch === ";" || ch === "\n")) return i;
    i += 1;
  }
  return source.length;
}

function findBlockEnd(source, start) {
  let depth = 0;
  let opened = false;
  for (let i = start; i < source.length;) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === "`") { i = skipString(source, i); continue; }
    if (ch === "{") { depth += 1; opened = true; }
    if (ch === "}") { depth -= 1; if (opened && depth === 0) return i + 1; }
    i += 1;
  }
  return source.length;
}

// --- display ---------------------------------------------------------------

function isCore(value) {
  return value instanceof Integer || value instanceof Rational || value instanceof RationalInterval ||
    value?.isCertifiedApproximation === true || value instanceof Core.Fraction ||
    value instanceof Core.FractionInterval || value instanceof Core.RationalIntervalSet;
}

// A terminating decimal prints without Core's explicit "#0" period.
const plainDecimal = (text) => text?.replace(/#0(?=$|:)/g, "") ?? null;

function repeating(rational, digits) {
  try {
    return plainDecimal(rational.toRepeatingDecimal(digits, "trunc"));
  } catch {
    return null;
  }
}

/** A base system from a radix, a BaseSystem or a string listing the digits. */
export function baseSystemOf(base) {
  const { BaseSystem } = Core;
  if (base instanceof BaseSystem) return base;
  if (typeof base === "string") return new BaseSystem(base);
  const radix = Number(base instanceof Integer ? base.value : base);
  if (!Number.isSafeInteger(radix)) throw new TypeError("a base is a radix (2–62), a BaseSystem or a string of digits");
  return BaseSystem.fromBase(radix);
}

/**
 * RiX-style base text that R reads back: 0xff, -0x1.#5, 0b0.#01, and
 * 0z[n]... for bases without a registered prefix.
 */
export function formatInBase(value, base) {
  const system = baseSystemOf(base);
  if (value instanceof RationalInterval) return `${formatInBase(value.low, system)}:${formatInBase(value.high, system)}`;
  const exact = value instanceof Integer ? value.toRational() : value;
  if (!(exact instanceof Rational)) throw new TypeError("base formatting needs an Integer, Rational or RationalInterval");
  const prefix = Core.BaseSystem.getPrefixForSystem(system);
  const lead = prefix ? `0${prefix}` : `0z[${system.base}]`;
  const negative = exact.numerator < 0n;
  const digits = plainDecimal(exact.abs().toRepeatingBase(system));
  return `${negative ? "-" : ""}${lead}${digits}`;
}

/** Scientific text in RiX's radix-shift spelling, e.g. 1.6667_^-1 (… marks rounding). */
export function formatScientific(value, significant = 10) {
  const exact = value instanceof Integer ? value.toRational() : value;
  if (exact instanceof RationalInterval) return `${formatScientific(exact.low, significant)}:${formatScientific(exact.high, significant)}`;
  if (!(exact instanceof Rational)) throw new TypeError("scientific formatting needs an Integer, Rational or RationalInterval");
  if (exact.numerator === 0n) return "0";
  const negative = exact.numerator < 0n;
  const magnitude = exact.abs();
  const ten = new Rational(10);
  let exponent = magnitude.numerator.toString().length - magnitude.denominator.toString().length;
  while (magnitude.lessThan(ten.pow(exponent))) exponent -= 1;
  while (!magnitude.lessThan(ten.pow(exponent + 1))) exponent += 1;
  const scaled = magnitude.divide(ten.pow(exponent - significant + 1));
  let units = BigInt(scaled.round("half-even"));
  if (units === 10n ** BigInt(significant)) { units /= 10n; exponent += 1; }
  const text = units.toString();
  const mantissa = `${text[0]}${text.length > 1 ? `.${text.slice(1).replace(/0+$/, "")}` : ""}`.replace(/\.$/, "");
  const rounded = !scaled.equals(new Rational(units)) ? "…" : "";
  return `${negative ? "-" : ""}${mantissa}${exponent === 0 ? "" : `_^${exponent}`}${rounded}`;
}

function formatRational(value, mode, digits, settings = {}) {
  const exact = value.toString();
  if (mode === "sci") return formatScientific(value, settings.sciDigits ?? 10);
  if (value.denominator === 1n) return exact;
  if (mode === "exact") return exact;
  const decimal = repeating(value, digits) ?? value.toDecimal(digits);
  if (mode === "decimal") return decimal;
  if (mode === "mixed") return value.toMixedString();
  if (mode === "cf") return value.toContinuedFractionString();
  return decimal === exact ? exact : `${exact} = ${decimal}`;
}

/**
 * An interval containing `interval` with endpoints rounded outward to `places`
 * decimal places, written with the shared prefix factored out when the
 * endpoints agree past the decimal point: 1.2[3:6] means 1.23:1.26.
 */
export function roundedInterval(interval, places) {
  const scale = new Rational(10n ** BigInt(places));
  const lo = BigInt(interval.low.multiply(scale).floor());
  const hi = BigInt(interval.high.multiply(scale).ceil());
  const text = (n) => {
    const digits = (n < 0n ? -n : n).toString().padStart(places + 1, "0");
    const whole = digits.slice(0, digits.length - places);
    const fraction = digits.slice(digits.length - places);
    return `${n < 0n ? "-" : ""}${whole}${places ? `.${fraction}` : ""}`;
  };
  const a = text(lo);
  const b = text(hi);
  if (a === b) return a;
  let shared = 0;
  while (shared < a.length && a.length === b.length && a[shared] === b[shared]) shared += 1;
  const point = a.indexOf(".");
  if (point === -1 || shared <= point + 1) return `${a}:${b}`;
  return `${a.slice(0, shared)}[${a.slice(shared)}:${b.slice(shared)}]`;
}

/** Display text for any session value; Core values are shown exactly. */
export function formatValue(value, options = {}) {
  const { mode = "both", digits = 30, depth = 0, base = null } = options;
  const numeric = value instanceof Rational || value instanceof Integer || value instanceof RationalInterval;
  if (numeric && base && depth === 0) {
    const inner = formatValue(value, { ...options, base: null });
    return `${formatInBase(value, base)} = ${inner}`;
  }
  if (numeric && base) return formatInBase(value, base);
  if (value instanceof Rational) return formatRational(value, mode, digits, options);
  if (value instanceof Integer) return mode === "sci" ? formatScientific(value, options.sciDigits ?? 10) : value.toString();
  if (value instanceof RationalInterval && mode === "sci") return formatScientific(value, options.sciDigits ?? 10);
  if (value instanceof RationalInterval) {
    const exact = `${value.low.toString()}:${value.high.toString()}`;
    if (mode === "exact" || (value.low.denominator === 1n && value.high.denominator === 1n)) return exact;
    let decimal = null;
    try {
      decimal = plainDecimal(value.toRepeatingDecimal({ limit: digits }));
    } catch {
      // A period longer than the limit: fall through to the rounded form.
    }
    // Long endpoints (certified results, for instance): an outward-rounded
    // enclosure at `digits` places, e.g. 1.3956[12:13]; R reads it back.
    if (decimal === null || decimal.length > 2 * digits + 24) {
      const rounded = roundedInterval(value, digits);
      if (mode === "decimal" || exact.length > 2 * digits + 24) return rounded;
      return `${exact} ⊆ ${rounded}`;
    }
    if (mode === "decimal") return decimal;
    return decimal === exact ? exact : `${exact} = ${decimal}`;
  }
  // Shelf answers that refine (linalg, graphics, analytic): show the exact
  // answer; .quick on the value is the float preview.
  if (value instanceof Refinement) return formatValue(value.exact(), options);
  if (isCore(value)) return value.toString();
  if (value instanceof TaylorModel) return value.toString();
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "string") return depth === 0 ? value : JSON.stringify(value);
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "number") return Number.isInteger(value) || !Number.isFinite(value) ? String(value) : `${value} (inexact JS number; R\`…\` keeps it exact)`;
  if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
  if (typeof value === "symbol" || typeof value === "boolean") return String(value);
  if (depth > 3) return Array.isArray(value) ? "[…]" : "{…}";
  const inner = { ...options, mode: mode === "both" ? "exact" : mode, digits, depth: depth + 1 };
  if (Array.isArray(value)) return `[${value.map((item) => formatValue(item, inner)).join(", ")}]`;
  if (value instanceof Map) return `Map {${[...value].map(([k, v]) => `${formatValue(k, inner)} => ${formatValue(v, inner)}`).join(", ")}}`;
  if (value instanceof Set) return `Set {${[...value].map((item) => formatValue(item, inner)).join(", ")}}`;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (shelfLibraries.get(value) === "shelf") return `[Ratmath: Core and the RatMath Shelf; help("shelf") lists the libraries]`;
  if (isShelfNamespace(value)) return `[library ${shelfNameOf(value)}: ${Object.keys(value).length} names; help(${shelfNameOf(value)}) lists them]`;
  // Shelf values (Matrix, Graph, Expr, Complex, ...) describe themselves.
  if (Object.getPrototypeOf(value) !== Object.prototype && typeof value.toString === "function" && value.toString !== Object.prototype.toString) {
    try {
      const text = value.toString();
      if (typeof text === "string") return text;
    } catch {
      // Fall through to the field listing.
    }
  }
  const entries = Object.entries(value);
  return `{${entries.map(([k, v]) => `${k}: ${formatValue(v, inner)}`).join(", ")}}`;
}

function shelfNameOf(value) {
  return (typeof value === "function" ? value[SHELF_TAG] : shelfLibraries.get(value)) ?? "library";
}

// --- help ---------------------------------------------------------------

export const HELP_TEXT = `RatCalc is JavaScript with exact rational arithmetic.
Type any JavaScript; the last expression's value is shown.

Exact values with R (literals are spelled as in RiX):
  R\`1/3 + 1/6\`          -> 1/2          R\`1:2 + 3\`        -> 4:5 (interval)
  R\`1..2/3\`  mixed       R\`0.#3\` repeating   R\`1.2[3:6]\`  R\`1.5[+-0.01]\`
  R\`3.~7~15~1\` continued fraction -> 355/113    R\`2.5_^-2\` -> 1/40 (no E)
  R\`0xff.8\`  R\`0b0.#01\`  R\`0z[7]66\`  base prefixes; R.base(16)\`ff.8\`
  operators + - * / ^ ** ! !! :  and ( );  \${x} inserts a value exactly

JavaScript around R:
  let x = R\`2/3\`; R\`\${x}^2\`        declarations persist; ans = last result
  F = (n) => R\`1/\${n}\`; F(7)       functions are JavaScript functions
  sum(1, 10, i => R\`\${i}^2\`)  -> 385   product(1, 5, j => j) -> 120
  seq(0, 6, 2, k => R\`\${k}^3\`)  range(0, 1, R\`1/4\`)  sum([R\`1/2\`, R\`1/3\`])
  xs = range(1, 4); xs.sum() -> 10; xs.multiply(R\`1/2\`) -> [1/2, 1, 3/2, 2]
  xs.pow(-1).sum() -> 25/12; xs.filter(x => x.isEven()); exact(["1/2", 3]).max()

Display (all results):  display("both" | "exact" | "decimal" | "mixed" | "cf" | "sci")
  digits(n) decimal digits   sciDigits(n) significant digits
  base(16) / hex() / bin() / oct() show results in a base too; dec() or base(10) to stop
One value:  hex(x) bin(x) oct(x) inBase(x, 7) cf(x) mix(x) deci(x, 40) sci(x, 6)
Methods:    help(x) lists what a value can do, e.g. help(R\`355/113\`)
            x.convergents()  x.bestApproximation(100)  x.toContinuedFraction()
Shelf:      every RatMath Shelf library by name: linalg, stats, symbolic, numtheory, ...
            linalg.det([[1, 2], [3, 4]])  numtheory.factor(360)  help("shelf"), help(linalg)
Certified:  A.exp(R\`1/3\`)  A.sin(R\`-1:1\`)  A.integral(t => A.exp(A.sin(t)), 0, 1)
            proven enclosures and Taylor models (@ratmath/analytic); help("analytic")
Commands:   help() vars() clear()   (terminal: .help .vars .clear .exit)
JavaScript numbers like 0.1 are inexact; results that are plain numbers say so.`;

export const ANALYTIC_HELP = `Certified functions: A (@ratmath/analytic at 30 digits)
Every answer is a rational interval proven to contain the true value. Long
intervals display rounded outward (1.2[3:6] means 1.23:1.26); display("exact")
shows the exact endpoints.

Values:   A.exp A.log A.log1p A.sqrt A.sin A.cos A.tan A.atan A.sinh A.cosh A.tanh
  A.exp(R\`1/3\`)       -> 1.39561242508608952862812531960[2:3]   (= ...602:...603)
  A.sin(R\`-1:1\`)      -> about -0.8415:0.8415 (the true range, not the naive ±1.18)
  A.log(R\`0:1\`)       -> AnalyticError: the argument must stay above 0
  A.pi  A.e            30-digit intervals;  deci(A.pi, 40) shows more of one
  B = analytic({ digits: 60 }); B.atan(R\`1/5\`)    another precision (or { bits, order })

Taylor models: a polynomial in (x - centre) with exact coefficients plus a
certified remainder that holds on the whole domain.
  m = A.model(x => A.exp(A.sin(x)), R\`0:1\`)   inside, x is a model: use methods
  m.at(R\`1/3\`)  m.range()  m.integral()  m.integrate()  m.describe()
  m.coefficients  m.remainder
  A.model(x => A.atan(x).divide(x.add(1)), R\`0:1\`).describe()
  Model arithmetic: .add .subtract .multiply .divide .negate .pow(n); numbers mix in.

Integrals and ranges (split into pieces, each a model):
  A.integral(x => A.exp(A.sin(x)), 0, 1)       -> 1.631869608418051[16...:53...]
  A.integral(t => A.exp(t.multiply(t).negate()), 0, 1, { pieces: 8 })  -> 0.746824132812427025[33...:46...]
  A.range(x => x.multiply(A.cos(x)), R\`0:3\`)

Your own power series, with a rule that bounds the tail:
  s = A.series(R\`-1/2:1/2\`, { centre: 0, coefficient: k => R\`1/2^\${k}\`, rule: "ratio", q: R\`1/4\` })
  s.at(R\`1/4\`)   (the sum is 2/(2 - x))
  rules: "lagrange" (M bounds the next derivative), "ratio" (q < 1), "alternating",
  "explicit" (error). ratio and alternating are checked on the next 32 terms.

Hypotheses that fail (log near 0, a point outside a model's domain, a divisor whose
range contains 0) raise AnalyticError with the reason, never an unproven value.`;

const SHELF_BLURBS = {
  algebraic: "exact algebraic numbers, polynomial roots and factoring, number fields",
  analytic: "certified functions, Taylor models, integrals, series, ODEs, Fourier",
  discrete: "graphs, combinatorics, recurrences, linear programming, games, voting",
  logic: "propositional and first-order logic, proofs, automata, Turing machines",
  structures: "groups, rings, several-variable polynomials, Gröbner bases, Galois",
  linalg: "exact matrices: det, inverse, solve, eigenvalues, decompositions",
  numtheory: "primes, factoring, congruences, continued fractions, class groups, p-adics",
  geo: "Euclidean, spherical, hyperbolic, projective and finite geometries; proofs",
  complex: "exact complex numbers, Möbius maps, contours, quaternions (complex.cayley)",
  chaos: "iterated maps, bifurcations, flows, fractals, cellular automata",
  stats: "datasets, distributions, tests, regression, seeded simulation",
  symbolic: "expressions: simplify, solve, differentiate, integrate, limits, sums",
  graphics: "exact plots as SVG and text: functions, curves, regions, charts",
  finance: "interest, annuities, loans, bonds, portfolios, scenario simulation",
};

export const SHELF_HELP = `The RatMath Shelf: every library is a name in RatCalc.
Call its functions with dot notation, e.g. linalg.det(...); help(linalg) lists
one library's names. Ratmath is the whole bundle (Core + Shelf) as one object.

${SHELF_NAMES.map((name) => `  ${name.padEnd(11)}${SHELF_BLURBS[name] ?? ""}`).join("\n")}

Examples:
  M = [[1, 2], [3, 4]]; linalg.det(M)                -> -2
  linalg.inverse([[2, 1], [1, 2]])                   exact inverse
  linalg.det(M).quick                                the float preview of a refining answer
  numtheory.factor(360)                              prime factorisation
  symbolic.simplify("(x^2 - 1)/(x - 1)")             -> x + 1
  stats.mean([1, 2, 3, 4])                           -> 5/2
  analytic({ digits: 60 }) still makes a certified scope; A is the 30-digit one.
Docs: https://ratmath.com/<library>/  (for instance https://ratmath.com/linalg/)`;

/** The names one Shelf library offers, grouped (help(linalg)). */
export function describeLibrary(library, name) {
  const keys = Object.keys(library).filter((key) => key !== "default").sort();
  const classes = keys.filter((key) => typeof library[key] === "function" && /^[A-Z]/.test(key));
  const functions = keys.filter((key) => typeof library[key] === "function" && !/^[A-Z]/.test(key));
  const values = keys.filter((key) => typeof library[key] !== "function");
  const wrap = (list) => {
    const lines = [];
    let line = "";
    for (const key of list) {
      if (line && line.length + key.length + 2 > 76) { lines.push(`    ${line},`); line = ""; }
      line = line ? `${line}, ${key}` : key;
    }
    if (line) lines.push(`    ${line}`);
    return lines.join("\n");
  };
  return [
    `${name}: ${SHELF_BLURBS[name] ?? "a RatMath Shelf library"}`,
    `  docs: https://ratmath.com/${name}/`,
    classes.length ? `  types:\n${wrap(classes)}` : null,
    functions.length ? `  functions:\n${wrap(functions)}` : null,
    values.length ? `  values:\n${wrap(values)}` : null,
    name === "analytic" ? "  analytic(options) also makes a certified scope like A; help(\"analytic\") shows A." : null,
  ].filter(Boolean).join("\n");
}

// One-line notes for the methods people reach for, by Core type.
const METHOD_NOTES = {
  ExactList: [
    ["sum(fn?) / product(fn?)", "range(1, 4).sum() -> 10, .product() -> 24"],
    ["add/subtract/multiply/divide(c)", "range(1, 4).multiply(R`1/2`) -> [1/2, 1, 3/2, 2]; c may be a same-length list"],
    ["pow(n)", "range(1, 4).pow(-1) -> [1, 1/2, 1/3, 1/4]"],
    ["min() / max()", "exact([\"1/2\", -3]).min() -> -3"],
    ["map/filter/slice/reduce/...", "every Array method; map, filter and slice keep ExactList"],
  ],
  Integer: [
    ["add/subtract/multiply/divide(y)", "exact arithmetic (divide gives a Rational)"],
    ["pow(n)", "R`2`.pow(10) -> 1024"],
    ["factorial() / doubleFactorial()", "R`5`.factorial() -> 120"],
    ["gcd(y) / lcm(y)", "R`12`.gcd(R`18`) -> 6"],
    ["floorDivide(y) / floorModulo(y) / divmod(y)", "floor quotient and remainder"],
    ["modulo(y)", "truncated remainder (sign of the dividend)"],
    ["isEven() / isOdd() / sign() / abs()", ""],
    ["toBase(BaseSystem.fromBase(2))", "digits in another base; or bin(x), hex(x)"],
    ["toRational() / toNumber()", "conversions (toNumber is inexact)"],
  ],
  Rational: [
    ["numerator / denominator", "bigint parts"],
    ["add/subtract/multiply/divide(y), pow(n)", "exact arithmetic"],
    ["toContinuedFraction() / toContinuedFractionString()", "R`355/113` -> [3, 7, 16] / 3.~7~16"],
    ["convergents() / getConvergent(n)", "R`355/113`.convergents() -> [3, 22/7, 355/113]"],
    ["bestApproximation(maxDen) / bestConvergent(maxDen)", "R`314159/100000`.bestApproximation(100) -> 311/99"],
    ["approximationError(target)", "distance to another value"],
    ["toRepeatingDecimal() / toDecimal(n)", "0.#142857 / truncated digits"],
    ["toRepeatingBase(system) / toBase(system)", "other bases; or hex(x), inBase(x, 7)"],
    ["toMixedString()", "R`22/7` -> 3..1/7"],
    ["floor() / ceil() / round(mode) / roundTo(places)", "rounding (bigint results)"],
    ["E(n)", "multiply by 10^n"],
    ["reciprocal() / negate() / abs()", ""],
  ],
  RationalInterval: [
    ["low / high", "endpoints"],
    ["add/subtract/multiply/divide(y), pow(n), mpow(n)", "interval arithmetic; mpow multiplies copies"],
    ["midpoint() / mediant()", "R`1:3`.midpoint() -> 2"],
    ["shortestDecimal()", "R`1/3:1/2`.shortestDecimal() -> 2/5"],
    ["contains(x) / containsValue(x) / overlaps(y)", "membership and overlap"],
    ["intersection(y) / union(y)", ""],
    ["relativeMidDecimalInterval() / compactedDecimalInterval()", "decimal interval text"],
    ["toRepeatingDecimal() / toMixedString()", ""],
  ],
};

/** Methods and short examples for a value (help(x)). */
export function describeMethods(value) {
  const type = value?.constructor?.name;
  const notes = METHOD_NOTES[type];
  const names = new Set();
  for (let proto = Object.getPrototypeOf(value ?? {}); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name !== "constructor" && !name.startsWith("_") && typeof Object.getOwnPropertyDescriptor(proto, name)?.value === "function") names.add(name);
    }
  }
  const all = [...names].sort();
  if (!notes) return all.length ? `${type ?? typeof value} methods: ${all.join(", ")}` : `${formatValue(value)} has no methods`;
  const width = Math.max(...notes.map(([name]) => name.length));
  return [`${type} ${formatValue(value, { mode: "exact" })}`, ...notes.map(([name, note]) => `  .${name.padEnd(width)}  ${note}`), `All methods: ${all.join(", ")}`].join("\n");
}

// --- session ---------------------------------------------------------------

/**
 * Create a calculator session. evaluate(source) returns
 * { ok: true, value, text } or { ok: false, error, text }.
 */
export function createSession(options = {}) {
  const settings = { mode: "both", digits: 30, sciDigits: 10, base: null };
  const variables = new Map();
  const blocked = new Set([...BLOCKED, ...(options.blocked ?? [])]);
  const actions = { clear: options.onClear ?? (() => {}) };
  let shelfLoading = Boolean(options.shelfLoading);
  const shelfMissing = (name) => new ReferenceError(shelfLoading
    ? `${name} is still loading (the RatMath Shelf); try again in a moment`
    : `${name} needs the RatMath Shelf, which this calculator was started without`);

  const builtins = {
    ...Core,
    R: Core.R,
    help: (...args) => {
      if (!args.length) return HELP_TEXT;
      if (args[0] === "analytic" || args[0] === builtins.A) return ANALYTIC_HELP;
      if (args[0] === "shelf" || args[0] === "Ratmath" || (args[0] && args[0] === builtins.Ratmath)) return SHELF_HELP;
      if (isShelfNamespace(args[0])) {
        const name = shelfNameOf(args[0]);
        return describeLibrary(name === "analytic" ? builtins.Ratmath.analytic : args[0], name);
      }
      if (typeof args[0] === "string" && SHELF_NAMES.includes(args[0])) {
        if (!builtins.Ratmath) return shelfMissing(args[0]).message;
        return describeLibrary(builtins.Ratmath[args[0]], args[0]);
      }
      if (args[0] instanceof TaylorModel) return `${args[0].describe()}\n\n${describeMethods(args[0])}`;
      return describeMethods(args[0]);
    },
    A: createScope({ digits: 30 }),
    analytic: (options = {}) => createScope(options),
    display(mode) {
      if (mode === undefined) return settings.mode;
      if (!DISPLAY_MODES.includes(mode)) throw new Error(`display mode must be one of ${DISPLAY_MODES.join(", ")}`);
      settings.mode = mode;
      return `display ${mode}`;
    },
    sciDigits(n) {
      if (n === undefined) return settings.sciDigits;
      if (!Number.isSafeInteger(n) || n < 1 || n > 1000) throw new Error("sciDigits(n) needs a whole number from 1 to 1000");
      settings.sciDigits = n;
      return `sciDigits ${n}`;
    },
    base(radix) {
      if (radix === undefined) return settings.base ? `base ${settings.base.base}` : "base 10";
      const system = baseSystemOf(radix);
      settings.base = system.base === 10 && radix !== undefined && typeof radix !== "string" ? null : system;
      return settings.base ? `base ${system.base}` : "base 10";
    },
    // With a value: format it once. Without: show every result in that base too.
    hex: (...args) => (args.length ? formatInBase(args[0], 16) : builtins.base(16)),
    bin: (...args) => (args.length ? formatInBase(args[0], 2) : builtins.base(2)),
    oct: (...args) => (args.length ? formatInBase(args[0], 8) : builtins.base(8)),
    dec: (...args) => (args.length ? formatValue(args[0], { ...settings, mode: "decimal", base: null }) : builtins.base(10)),
    inBase: (value, radix) => formatInBase(value, radix),
    cf: (value) => (value instanceof Integer ? value.toRational() : value).toContinuedFractionString(),
    mix: (value) => value.toMixedString(),
    deci: (value, n = settings.digits) => formatValue(value, { ...settings, mode: "decimal", digits: n, base: null }),
    sci: (value, n = settings.sciDigits) => formatScientific(value, n),
    digits(n) {
      if (n === undefined) return settings.digits;
      if (!Number.isSafeInteger(n) || n < 1 || n > 10000) throw new Error("digits(n) needs a whole number from 1 to 10000");
      settings.digits = n;
      return `digits ${n}`;
    },
    vars: () => [...variables.keys()].filter((name) => name !== "ans").map((name) => `${name} = ${formatValue(variables.get(name), settings)}`).join("\n") || "(no variables)",
    clear() { variables.clear(); actions.clear(); return "cleared"; },
    show: (value) => formatValue(value, settings),
  };

  const scope = new Proxy(variables, {
    has(_target, name) {
      if (typeof name !== "string") return false;
      if (name === "eval" || name === "__ratcalcSource") return false;
      if (blocked.has(name) || variables.has(name) || Object.hasOwn(builtins, name) || SHELF_GLOBALS.has(name)) return true;
      return !(name in globalThis);
    },
    get(_target, name) {
      if (name === Symbol.unscopables) return undefined;
      if (blocked.has(name)) throw new ReferenceError(`${String(name)} is not available in RatCalc`);
      if (variables.has(name)) return variables.get(name);
      if (Object.hasOwn(builtins, name)) return builtins[name];
      if (SHELF_GLOBALS.has(name)) throw shelfMissing(name);
      throw new ReferenceError(`${String(name)} is not defined`);
    },
    set(_target, name, value) {
      if (blocked.has(name)) throw new ReferenceError(`${String(name)} is not available in RatCalc`);
      variables.set(name, value);
      return true;
    },
    deleteProperty(_target, name) { return variables.delete(name); },
  });

  // Sloppy-mode Function so `with` is allowed; direct eval returns the
  // completion value of the last statement, like a console.
  // eslint-disable-next-line no-new-func
  const run = new Function("__ratcalcScope", "__ratcalcSource", "with (__ratcalcScope) { return eval(__ratcalcSource); }");

  function evaluate(source) {
    const code = String(source ?? "");
    try {
      if (/\bimport\s*[(\s{*]|\bimport\.meta\b|\bexport\s/.test(code.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, ""))) {
        throw new SyntaxError("import and export are not available in RatCalc");
      }
      const value = run(scope, rewriteDeclarations(code));
      if (value !== undefined) variables.set("ans", value);
      return { ok: true, value, text: formatValue(value, settings) };
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      return { ok: false, error, text: message };
    }
  }

  /** Make the RatMath Shelf (the npm `ratmath` bundle) available by name. */
  function useShelf(shelf) {
    Object.assign(builtins, shelfBuiltins(shelf));
    shelfLoading = false;
  }
  /** The page could not load the Shelf: say so instead of "still loading". */
  function shelfFailed() { shelfLoading = false; }
  if (options.shelf) useShelf(options.shelf);

  return { evaluate, settings, variables, useShelf, shelfFailed, format: (value) => formatValue(value, settings) };
}
