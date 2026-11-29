# RatCalc (terminal)

A JavaScript REPL with exact rational arithmetic from
[RatMath Core](../../core), and every library of the
[RatMath Shelf](https://ratmath.com/shelf/) (npm `ratmath`) by name. Input is ordinary JavaScript; Core's
classes and parsers are in scope, and the `R` tag turns exact-number
expressions into Core values. Results that are Core values are shown exactly
(fraction, repeating decimal, interval). RiX is a separate language; this is
not it.

```text
$ bun apps/calc/index.js
> R`1:2 + 3`
4:5
> let x = R`1/3`
1/3 = 0.#3
> R`(${x} + 1) ^ 2`
16/9 = 1.#7
> [1, 2, 3, 4].map(n => R`1/${n}`).reduce((a, b) => a.add(b))
25/12 = 2.08#3
> 0.1 + 0.2
0.30000000000000004 (inexact JS number; R`…` keeps it exact)
> display("mixed"); R`25/12`
2..1/12
```

## Running

```bash
bun apps/calc/index.js                  # interactive
bun apps/calc/index.js -e 'R`1/3 + 1/6`' # one input
printf 'let a = R`2/3`\nR`${a}^3`\n' | bun apps/calc/index.js
bun run calc                            # from the repository root
```

Each line is one input; declarations (`let`, `const`, `var`, `function`,
`class`) persist between inputs and `ans` is the previous result.

## In scope

- `R` — exact expressions with RiX's literal spelling:
  `3`, `1/2`, `1..3/4` (mixed), `0.#3` (repeating), `1.2[3:6]` and
  `1.5[+-0.01]` (uncertainty), `2:5` (interval), `3.~7~15~1` (continued
  fraction), `2.5_^-2` (radix shift; there is no `E` notation), `0xff.8`,
  `0b0.#01`, `0z[7]66` (base prefixes), `1_000`, `1.5?`; operators
  `+ - * / ^ ** ! !! :` and parentheses. `${…}` values stay exact (Core
  values, bigints, safe integers or literal strings). ``R.base(16)`ff.8` ``
  reads unprefixed literals in another base.
- Every `@ratmath/core` export: `Integer`, `Rational`, `RationalInterval`,
  `Fraction`, `parseNumber`, `parseInterval`, `BaseSystem`, and the list
  helpers `sum`, `product`, `seq`, `range`. `range` and `seq` return an
  `ExactList` (still an Array) with `.sum()`, `.product()`, `.add(c)`,
  `.multiply(c)`, `.pow(n)`, `.min()`, `.max()`:
  ``range(1, 4).multiply(R`1/2`)`` → `[1/2, 1, 3/2, 2]`; `exact([...])` wraps a list.
- Display of every result: `display("both" | "exact" | "decimal" | "mixed" |
  "cf" | "sci")`, `digits(n)`, `sciDigits(n)`, and an output base with
  `base(16)`, `hex()`, `bin()`, `oct()` (`dec()` or `base(10)` to stop).
- One value at a time: `hex(x)`, `bin(x)`, `oct(x)`, `inBase(x, 7)`, `cf(x)`,
  `mix(x)`, `deci(x, 40)`, `sci(x, 6)`. Base text uses RiX prefixes, so
  ``R`0x1.#5` `` reads it back.
- `A`: certified functions from `@ratmath/analytic` at 30 digits. Every
  answer is an interval proven to contain the true value:
  ``A.exp(R`1/3`)`` → `1.39561242508608952862812531960[2:3]`,
  ``A.sin(R`-1:1`)`` (the true range), `A.pi`, `A.e`, Taylor models
  (``m = A.model(x => A.exp(A.sin(x)), R`0:1`)``, then `m.at(…)`,
  `m.range()`, `m.integral()`, `m.describe()`), certified integrals
  (`A.integral(x => A.exp(A.sin(x)), 0, 1)`), ranges and user series.
  `analytic({ digits: 60 })` makes another precision; `help("analytic")`
  lists it all with examples. Intervals whose exact form is long display
  rounded outward to `digits(n)` places (`1.2[3:6]` means 1.23:1.26);
  `display("exact")` shows the exact endpoints.
- The RatMath Shelf: each library of the npm `ratmath` bundle is a name —
  `algebraic`, `analytic`, `discrete`, `logic`, `structures`, `linalg`,
  `numtheory`, `geo`, `complex`, `chaos`, `stats`, `symbolic`, `graphics`,
  `finance` — and `Ratmath` is the whole bundle.
  `linalg.det([[1, 2], [3, 4]])` → `-2`, `linalg.inverse([[2, 1], [1, 2]])`,
  `stats.mean([1, 2, 3, 4])` → `5/2 = 2.5`,
  `symbolic.simplify("(x^2 - 1)/(x - 1)")` → `x + 1`, `numtheory.factor(360)`.
  Answers that refine (linalg, graphics, some analytic calls) are shown
  exactly; `.quick` on them is the float preview. Shelf values with their own
  text (matrices, expressions, graphs) print it. `help("shelf")` lists the
  libraries and `help(linalg)` one library's names; the docs are at
  `https://ratmath.com/<library>/`. `analytic` is still the function that
  makes a certified scope (`analytic({ digits: 60 })`) and now also carries
  the library (`analytic.TaylorModel`).
- `help()`, `help(x)` (the methods a value has, with examples), `vars()`,
  `clear()`, `show(value)`, `ans`.
- Terminal commands: `.help`, `.vars`, `.clear`, `.exit`.

### From the old calculator

| Old | Now |
|---|---|
| `1/2 + 3/4`, `5!`, `5!!`, `2^3`, `0.#3`, `1..2/3`, `2:5` | the same inside ``R`…` `` |
| `3.~7~15~1` | ``R`3.~7~15~1` `` |
| `1E3`, `2.5E-2` | ``R`1_^3` ``, ``R`2.5_^-2` `` (RiX spelling) |
| `1.2[3,6]`, `12[34,42]` | ``R`1.2[3:6]` ``, ``R`12[34:42]` `` (RiX needs `:`) |
| `**` multiplicative interval power | `x.mpow(n)` (`**` is the same as `^`, as in RiX) |
| `x = 5`, `P[x,y] = x^2 - y` | ``x = R`5` ``, ``P = (x, y) => R`${x}^2 - ${y}` `` |
| `SUM[i](i^2,1,10)`, `PROD[j](j,1,5)`, `SEQ[k](k^3,0,5,2)` | ``sum(1, 10, i => R`${i}^2`)``, `product(1, 5, j => j)`, ``seq(0, 5, 2, k => R`${k}^3`)`` |
| `DECI`, `RAT`, `BOTH`, `MIX`, `CF`, `SCI` | `display("decimal" / "exact" / "both" / "mixed" / "cf" / "sci")` |
| `LIMIT n`, `SCIPREC n` | `digits(n)`, `sciDigits(n)` |
| `BASE 16`, `HEX`, `BIN`, `OCT`, `DEC`, `BASE 0123456789ab` | `base(16)`, `hex()`, `bin()`, `oct()`, `dec()`, `base("0123456789ab")` |
| input in another base | ``R`0xff` `` or ``R.base(16)`ff.8` `` |
| `expr HEX`, `expr CF`, `expr MIX` | `hex(x)`, `cf(x)`, `mix(x)` |
| `VARS`, `CLEAR`, `HELP` | `vars()`, `clear()`, `help()` |

Network access, `import`/`export`, `process`, `require` and other host
escapes are not available in calculator input. This is a convenience guard, not
a security boundary; the web calculator also sets a Content-Security-Policy.

The session engine (`src/session.js`, exported as `ratcalc/session`) is shared
with the web calculator in `apps/webcalc`. It does not import the Shelf
itself: the host passes it in, `createSession({ shelf })` with
`import * as Ratmath from "ratmath"` (the terminal does this), or
`session.useShelf(Ratmath)` once it has loaded (the web page loads it after
the first paint and passes `shelfLoading: true` until then). Without it the
Shelf names answer with a short explanation and Core and `A` work as before.

## Tests

```bash
bun test apps/calc/tests
```

## What changed from the legacy calculator

Version 2 replaces the legacy expression language (the `VariableManager` from
`@ratmath/algebra` and the grammar in `@ratmath/parser`) with JavaScript plus
`R`; the table above maps the old features. Not carried over: the comma
interval form and `E` notation (RiX spells them `[a:b]` and `_^`), the
multiplicative meaning of `**` (use `.mpow(n)`), `SCIPERIOD`, optional package
loading (`reals`, `oracles`, `arith-funs`), and the strictness/oracle tests of
the old language. RiX remains the full exact-math language.
