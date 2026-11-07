// A tiny stand-in for Postman's `pm` object, so the collection's own test scripts can be run
// by shazlo/api/tests/test_postman_run.py without Postman. It supports exactly the calls and
// assertions the scripts in postman/shazlo-core.postman_collection.json use (a Chai subset).
//
// Input (stdin, JSON):  { script, status, body, variables }
// Output (stdout, JSON): { tests: [{ name, passed, error? }], variables: { changed values } }

const fs = require("fs");
const crypto = require("crypto");

const input = JSON.parse(fs.readFileSync(0, "utf8"));
const variables = { ...input.variables };
const changed = {};
const tests = [];

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys(value[k])]));
  }
  return value;
}
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const show = (v) => (v === undefined ? "undefined" : JSON.stringify(v));

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function chain(actual, negated) {
  const o = {};
  const check = (ok, message) => {
    if (negated ? ok : !ok) throw new Error((negated ? "not: " : "") + message);
    return o;
  };
  for (const word of ["to", "be", "at", "have"]) Object.defineProperty(o, word, { get: () => o });
  Object.defineProperty(o, "not", { get: () => chain(actual, !negated) });
  Object.defineProperty(o, "undefined", {
    get: () => check(actual === undefined, `expected ${show(actual)} to be undefined`),
  });
  o.eql = (expected) => check(same(actual, expected), `expected ${show(actual)} to deeply equal ${show(expected)}`);
  o.a = o.an = (type) => check(typeOf(actual) === type, `expected ${show(actual)} to be ${type}`);
  o.include = (item) =>
    check(
      (Array.isArray(actual) || typeof actual === "string") && actual.includes(item),
      `expected ${show(actual)} to include ${show(item)}`
    );
  o.satisfy = (fn) => check(!!fn(actual), `expected ${show(actual)} to satisfy the condition`);
  o.match = (re) => check(typeof actual === "string" && re.test(actual), `expected ${show(actual)} to match ${re}`);
  o.above = (n) => check(actual > n, `expected ${show(actual)} to be above ${n}`);
  o.least = (n) => check(actual >= n, `expected ${show(actual)} to be at least ${n}`);
  o.most = (n) => check(actual <= n, `expected ${show(actual)} to be at most ${n}`);
  return o;
}

const pm = {
  test(name, fn) {
    try {
      fn();
      tests.push({ name, passed: true });
    } catch (error) {
      tests.push({ name, passed: false, error: String(error.message || error) });
    }
  },
  expect: (actual) => chain(actual, false),
  response: {
    code: input.status,
    json: () => JSON.parse(input.body),
    to: {
      have: {
        status: (code) => {
          if (input.status !== code) throw new Error(`expected status ${code} but got ${input.status}`);
        },
      },
    },
  },
  collectionVariables: {
    get: (key) => variables[key],
    set: (key, value) => {
      variables[key] = value;
      changed[key] = value;
    },
  },
  variables: {
    replaceIn: (text) => text.replace(/\{\{\$guid\}\}/g, () => crypto.randomUUID()),
  },
};

try {
  new Function("pm", input.script)(pm);
} catch (error) {
  tests.push({ name: "the script itself", passed: false, error: String(error.message || error) });
}
process.stdout.write(JSON.stringify({ tests, variables: changed }));
