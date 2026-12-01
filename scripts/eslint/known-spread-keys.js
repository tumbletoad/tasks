// ESLint rule ttasks/known-spread-keys: two places where a key TypeScript does not check would
// travel unseen to a reader that never looks for it, as a renamed field's old name did.
//
// - A key of an object literal spread into a typed object literal (`{ ...(c ? { brief } : {}) }`)
//   must be a key of that type. TypeScript checks a fresh literal's own keys, not a spread one's.
// - What a call of the generated client sends has only keys of the entry's input, at any depth:
//   the service refuses any other, and an object built beside the call is checked by no one.
//
// Needs type information; without it the rule does nothing.
import ts from "typescript";

/** The generated client: every call of it is a request the service checks strictly. */
const CLIENT = "packages/contracts/generated/client.ts";

/** The node under casts and `!`, which do not change what a spread spreads. */
function unwrap(/** @type {any} */ node) {
  let n = node;
  while (
    n?.type === "TSAsExpression" ||
    n?.type === "TSSatisfiesExpression" ||
    n?.type === "TSNonNullExpression"
  ) {
    n = n.expression;
  }
  return n;
}

/** The object literals a spread argument can be: through `?:`, `&&`, `||` and `??`. */
function literalsOf(/** @type {any} */ node, /** @type {any[]} */ out = []) {
  const n = unwrap(node);
  if (n?.type === "ObjectExpression") out.push(n);
  else if (n?.type === "ConditionalExpression") {
    literalsOf(n.consequent, out);
    literalsOf(n.alternate, out);
  } else if (n?.type === "LogicalExpression") {
    literalsOf(n.right, out);
    if (n.operator !== "&&") literalsOf(n.left, out);
  }
  return out;
}

/** A property's static key, else undefined. */
function keyOf(/** @type {any} */ prop) {
  if (prop.type !== "Property") return undefined;
  if (!prop.computed && prop.key.type === "Identifier") return prop.key.name;
  if (prop.key.type === "Literal") return String(prop.key.value);
  return undefined;
}

const LOOSE =
  ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter | ts.TypeFlags.Never;
const NOTHING = ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;

/** The members of a union, nothing aside, each as its apparent type. */
const partsOf = (/** @type {ts.TypeChecker} */ checker, /** @type {ts.Type} */ type) =>
  (type.isUnion() ? type.types : [type])
    .filter((t) => (t.flags & NOTHING) === 0)
    .map((t) => checker.getApparentType(t));

/** Whether a type takes any key: a loose one, an index signature, no keys at all, not an object. */
function open(/** @type {ts.TypeChecker} */ checker, /** @type {ts.Type} */ t) {
  if ((t.flags & LOOSE) !== 0) return true;
  if ((t.flags & ts.TypeFlags.Object) === 0 && !t.isIntersection()) return true;
  if (checker.getIndexInfosOfType(t).length > 0) return true;
  if (t.getCallSignatures().length > 0) return true;
  return checker.getPropertiesOfType(t).length === 0;
}

/** Whether `type` has the key `name`, or might. */
function allows(/** @type {ts.TypeChecker} */ checker, /** @type {ts.Type} */ type, name) {
  const parts = partsOf(checker, type);
  if (parts.length === 0) return true;
  return parts.some((t) => open(checker, t) || checker.getPropertyOfType(t, name) !== undefined);
}

/** The element type of an array or a readonly array, else undefined. */
function elementOf(/** @type {ts.TypeChecker} */ checker, /** @type {ts.Type} */ t) {
  const name = t.getSymbol()?.getName();
  if (name !== "Array" && name !== "ReadonlyArray") return undefined;
  return checker.getTypeArguments(/** @type {ts.TypeReference} */ (t))[0];
}

/**
 * The keys of what is sent (`sent`) that the entry's input (`taken`) does not have, by their path,
 * through objects and arrays.
 */
function excess(
  /** @type {ts.TypeChecker} */ checker,
  /** @type {ts.Type} */ sent,
  /** @type {ts.Type} */ taken,
  /** @type {string} */ path,
  /** @type {Set<string>} */ out,
  depth = 0,
) {
  if (depth > 8) return;
  const takes = partsOf(checker, taken);
  if (takes.length === 0 || takes.some((t) => (t.flags & LOOSE) !== 0)) return;
  for (const part of partsOf(checker, sent)) {
    const element = elementOf(checker, part);
    if (element !== undefined) {
      const elements = takes.map((t) => elementOf(checker, t)).filter((t) => t !== undefined);
      for (const e of elements) excess(checker, element, e, `${path}[]`, out, depth + 1);
      continue;
    }
    if ((part.flags & ts.TypeFlags.Object) === 0 || part.getCallSignatures().length > 0) continue;
    const objects = takes.filter((t) => elementOf(checker, t) === undefined);
    if (objects.length === 0 || objects.some((t) => open(checker, t))) continue;
    for (const key of checker.getPropertiesOfType(part)) {
      const name = key.getName();
      const holders = objects.filter((t) => checker.getPropertyOfType(t, name) !== undefined);
      const at = path === "" ? name : `${path}.${name}`;
      if (holders.length === 0) {
        out.add(at);
        continue;
      }
      const value = checker.getTypeOfSymbol(key);
      for (const holder of holders) {
        const into = checker.getPropertyOfType(holder, name);
        if (into !== undefined) {
          excess(checker, value, checker.getTypeOfSymbol(into), at, out, depth + 1);
        }
      }
    }
  }
}

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: { description: "A key TypeScript does not check is a key of the type it goes into." },
    messages: {
      spread:
        "{{key}} is not a key of {{type}}: TypeScript does not check a key spread into a literal. Use a key of the type.",
      request:
        "{{key}} is not in the entry's input: the service refuses it. Send only the input's keys.",
    },
    schema: [],
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const program = services?.program;
    if (program == null || services.esTreeNodeToTSNodeMap === undefined) return {};
    const checker = program.getTypeChecker();
    const tsOf = (/** @type {any} */ node) => services.esTreeNodeToTSNodeMap.get(node);
    return {
      ObjectExpression(/** @type {any} */ node) {
        const spreads = node.properties.filter((p) => p.type === "SpreadElement");
        if (spreads.length === 0) return;
        const typed = checker.getContextualType(tsOf(node));
        if (typed === undefined) return;
        const shown = checker.typeToString(typed);
        for (const spread of spreads) {
          for (const literal of literalsOf(spread.argument)) {
            for (const prop of literal.properties) {
              const key = keyOf(prop);
              // A CSS custom property is no key of a style's type, and is meant.
              if (key === undefined || key.startsWith("--") || allows(checker, typed, key))
                continue;
              context.report({ node: prop, messageId: "spread", data: { key, type: shown } });
            }
          }
        }
      },
      CallExpression(/** @type {any} */ node) {
        const signature = checker.getResolvedSignature(tsOf(node));
        const declared = signature?.getDeclaration();
        if (declared === undefined) return;
        const file = declared.getSourceFile().fileName.replaceAll("\\", "/");
        if (!file.endsWith(CLIENT)) return;
        const parameters = signature.getParameters();
        node.arguments.forEach((/** @type {any} */ arg, /** @type {number} */ i) => {
          const parameter = parameters[i];
          if (parameter === undefined) return;
          const out = new Set();
          const taken = checker.getTypeOfSymbolAtLocation(parameter, tsOf(node));
          excess(checker, checker.getTypeAtLocation(tsOf(arg)), taken, "", out);
          for (const key of out) context.report({ node: arg, messageId: "request", data: { key } });
        });
      },
    };
  },
};
