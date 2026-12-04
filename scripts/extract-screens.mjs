// Visual testing, Phase 1 (#867; apps/bloodtower/plans/visual-testing-design.md). Reads every
// Bloodtower screen declaration out of the web components with the TypeScript compiler API and
// lists the declared (screen, variant, componentFile, mockupRef) rows: the expected-screens
// catalog that `pnpm check:shots` and the shots viewer compare captures with.
//
// A screen is declared in its component's own file:
//   const STATES = ["map", "listen"] as const;
//   const TOMB = defineScreen({ screen: "c4.12-tomb", role: "storyboard", variants: STATES,
//     source: "<this file, from the repo root>", mockupRef: "...mockup.html#hash" | { variant: ref } });
// and stamped with `{...screenMark(TOMB, variant, meta)}` on the component's root element.
//
// Fails on: a screen key declared twice; a variant declared twice; variants that are not a tuple
// of string literals in the same file; a literal variant passed to screenMark that the screen does
// not declare; a `source` that is not the file's own path; a mockupRef file that does not exist; a
// screen declared and never stamped; a data-bt-* attribute written by hand.
//
// Branch completeness (a narrow heuristic, no ESLint): inside a stamped root, a conditional JSX
// child (`a ? x : y`, `a && x`, `a ?? x`) whose result is JSX or literal copy must be one of:
//   - keyed on the variant: its condition uses an identifier or property the root's variant
//     argument uses, or compares with a declared variant's string;
//   - a stamped screen: every result is null or an element of a component that stamps itself;
//   - marked `{/* @bt-visual-ignore: <reason> */}` just before it (a reason is required).
// It looks through plain elements and fragments under the root, one level of conditional deep:
// it does not look inside a conditional's results, inside callbacks such as `.map(...)`, at
// early `return`s of other JSX, or at helper components the root renders. Those are not checked.
//
// Usage: node scripts/extract-screens.mjs [--out <file>]. Part of `pnpm check:repo`, with no
// --out: the catalog is generated, never committed.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const COMPONENTS_DIR = "apps/bloodtower/src/web/components";
const ROLES = new Set(["storyboard", "device"]);
const HAND_ATTR = /^data-bt-(?:screen|variant|role|meta|source|mockup)$/;
const IGNORE = /@bt-visual-ignore:\s*\S/;

const unwrap = (node) => {
  let current = node;
  while (
    current &&
    (ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current))
  ) {
    current = current.expression;
  }
  return current;
};

const isText = (node) =>
  node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));

const isJsx = (node) =>
  ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);

const walk = (node, visit) => {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
};

const isScreenMarkCall = (node) => {
  const call = unwrap(node);
  return (
    call !== undefined &&
    ts.isCallExpression(call) &&
    ts.isIdentifier(call.expression) &&
    call.expression.text === "screenMark"
  );
};

/** The screenMark call spread onto a JSX opening element, or null. */
const markOf = (opening) => {
  for (const attribute of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(attribute) && isScreenMarkCall(attribute.expression)) {
      return unwrap(attribute.expression);
    }
  }
  return null;
};

/** The top-level function or const a node sits in: the component's name. */
const componentOf = (node) => {
  let current = node;
  while (current.parent && !ts.isSourceFile(current.parent)) current = current.parent;
  if (ts.isFunctionDeclaration(current)) return current.name?.text ?? null;
  if (ts.isVariableStatement(current)) {
    const name = current.declarationList.declarations[0]?.name;
    return name && ts.isIdentifier(name) ? name.text : null;
  }
  return null;
};

const tagName = (node) => {
  if (ts.isJsxElement(node)) return node.openingElement.tagName.getText();
  if (ts.isJsxSelfClosingElement(node)) return node.tagName.getText();
  return null;
};

const literalLeaves = (node, out = []) => {
  const value = unwrap(node);
  if (isText(value)) out.push(value.text);
  else if (value && ts.isConditionalExpression(value)) {
    literalLeaves(value.whenTrue, out);
    literalLeaves(value.whenFalse, out);
  }
  return out;
};

/** An identifier on its own: not a part of a property chain such as `view.screen`. */
const isBareIdentifier = (node) =>
  ts.isIdentifier(node) &&
  !ts.isPropertyAccessExpression(node.parent) &&
  !(ts.isPropertyAssignment(node.parent) && node.parent.name === node);

/** The bare identifiers and property chains an expression reads, as source text. */
const readsOf = (node, sf) => {
  const keys = new Set();
  walk(node, (child) => {
    if (ts.isPropertyAccessExpression(child)) keys.add(child.getText(sf).replaceAll("?.", "."));
    else if (isBareIdentifier(child)) keys.add(child.text);
  });
  return keys;
};

/** A conditional's conditions and results, with nested ternaries and && chains flattened. */
const branchParts = (node, parts = { conditions: [], leaves: [] }) => {
  const value = unwrap(node);
  if (ts.isConditionalExpression(value)) {
    parts.conditions.push(value.condition);
    for (const side of [value.whenTrue, value.whenFalse]) {
      const inner = unwrap(side);
      if (ts.isConditionalExpression(inner) || isLogical(inner)) branchParts(inner, parts);
      else parts.leaves.push(inner);
    }
    return parts;
  }
  if (isLogical(value)) {
    const op = value.operatorToken.kind;
    parts.conditions.push(value.left);
    if (op !== ts.SyntaxKind.AmpersandAmpersandToken) parts.leaves.push(unwrap(value.left));
    const right = unwrap(value.right);
    if (ts.isConditionalExpression(right) || isLogical(right)) branchParts(right, parts);
    else parts.leaves.push(right);
    return parts;
  }
  return null;
};

function isLogical(node) {
  return (
    ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ].includes(node.operatorToken.kind)
  );
}

const isEmptyLeaf = (node) =>
  node.kind === ts.SyntaxKind.NullKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  (ts.isIdentifier(node) && node.text === "undefined");

/** Reads one file: its screen declarations, its screenMark calls and its stamped roots. */
function readFile({ path, text }, { exists }) {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const errors = [];
  const at = (node) => `${path}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
  const consts = new Map();
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer) {
        consts.set(declaration.name.text, declaration.initializer);
      }
    }
  }
  const defs = new Map();
  const calls = [];
  const roots = [];
  const stamped = new Set();

  const readDef = (call) => {
    const holder = call.parent;
    if (!ts.isVariableDeclaration(holder) || !ts.isIdentifier(holder.name)) {
      errors.push(`${at(call)}: defineScreen(...) must be assigned to a const.`);
      return;
    }
    const arg = unwrap(call.arguments[0]);
    if (!arg || !ts.isObjectLiteralExpression(arg)) {
      errors.push(`${at(call)}: defineScreen takes an object literal.`);
      return;
    }
    const props = new Map();
    for (const prop of arg.properties) {
      if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
        props.set(prop.name.text, unwrap(prop.initializer));
      } else {
        errors.push(`${at(prop)}: defineScreen fields must be written out as \`name: value\`.`);
      }
    }
    const screen = props.get("screen");
    if (!isText(screen)) {
      errors.push(`${at(call)}: screen must be a string literal.`);
      return;
    }
    const key = screen.text;
    const role = props.get("role");
    if (!isText(role) || !ROLES.has(role.text)) {
      errors.push(`${at(call)}: ${key}: role must be "storyboard" or "device".`);
    }
    const source = props.get("source");
    if (!isText(source) || source.text !== path) {
      errors.push(`${at(call)}: ${key}: source must be "${path}".`);
    }
    let tuple = props.get("variants");
    if (tuple && ts.isIdentifier(tuple)) tuple = unwrap(consts.get(tuple.text));
    if (!tuple || !ts.isArrayLiteralExpression(tuple) || !tuple.elements.every(isText)) {
      errors.push(
        `${at(call)}: ${key}: variants must be an \`as const\` tuple of string literals in this file.`,
      );
      return;
    }
    const variants = [];
    for (const element of tuple.elements) {
      if (variants.includes(element.text)) {
        errors.push(`${at(element)}: ${key}: declares variant "${element.text}" twice.`);
      } else {
        variants.push(element.text);
      }
    }
    if (variants.length === 0) errors.push(`${at(call)}: ${key}: declares no variants.`);
    const mockups = new Map();
    const mockup = props.get("mockupRef");
    if (mockup && isText(mockup)) {
      for (const variant of variants) mockups.set(variant, mockup.text);
    } else if (mockup && ts.isObjectLiteralExpression(mockup)) {
      for (const prop of mockup.properties) {
        const name =
          prop.name && (ts.isIdentifier(prop.name) || isText(prop.name)) ? prop.name.text : null;
        const value = ts.isPropertyAssignment(prop) ? unwrap(prop.initializer) : undefined;
        if (name === null || !isText(value)) {
          errors.push(`${at(prop)}: ${key}: a mockupRef entry is \`variant: "path#hash"\`.`);
        } else if (!variants.includes(name)) {
          errors.push(`${at(prop)}: ${key}: mockupRef names undeclared variant "${name}".`);
        } else {
          mockups.set(name, value.text);
        }
      }
    } else if (mockup) {
      errors.push(`${at(call)}: ${key}: mockupRef must be a string or an object literal.`);
    }
    for (const ref of new Set(mockups.values())) {
      const target = ref.split("#")[0];
      if (!exists(target)) errors.push(`${at(call)}: ${key}: mockup ${target} does not exist.`);
    }
    defs.set(holder.name.text, {
      key,
      role: isText(role) ? role.text : null,
      variants,
      mockups,
      node: call,
    });
  };

  walk(sf, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === "defineScreen") readDef(node);
      if (node.expression.text === "screenMark") calls.push(node);
    }
    if (ts.isJsxAttribute(node) && HAND_ATTR.test(node.name.getText(sf))) {
      errors.push(
        `${at(node)}: ${node.name.getText(sf)} by hand. Spread screenMark(...) on the root instead.`,
      );
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const call = markOf(node);
      if (call) {
        roots.push({ opening: node, call });
        const name = componentOf(node);
        if (name) stamped.add(name);
      }
    }
  });

  for (const call of calls) {
    const target = call.arguments[0];
    const def = target && ts.isIdentifier(target) ? defs.get(target.text) : undefined;
    if (!def) {
      errors.push(`${at(call)}: screenMark needs a defineScreen const from this file.`);
      continue;
    }
    def.used = true;
    for (const variant of literalLeaves(call.arguments[1])) {
      if (!def.variants.includes(variant)) {
        errors.push(`${at(call)}: ${def.key}: undeclared variant "${variant}".`);
      }
    }
    call.def = def;
  }
  for (const def of defs.values()) {
    if (!def.used) errors.push(`${at(def.node)}: ${def.key} is declared but never stamped.`);
  }
  return { path, sf, at, errors, defs, roots, stamped };
}

/** Branch completeness for one file's stamped roots (see the header). */
function checkBranches(file, stampedComponents) {
  const { sf, at } = file;
  const errors = [];
  for (const { opening, call } of file.roots) {
    if (!ts.isJsxOpeningElement(opening) || !call.def) continue;
    const reads = call.arguments[1] ? readsOf(call.arguments[1], sf) : new Set();
    const variants = new Set(call.def.variants);
    const keyedOnVariant = (condition) => {
      let hit = false;
      walk(condition, (child) => {
        if (hit) return;
        if (ts.isPropertyAccessExpression(child)) {
          if (reads.has(child.getText(sf).replaceAll("?.", "."))) hit = true;
        } else if (isBareIdentifier(child) && reads.has(child.text)) hit = true;
        else if (isText(child) && variants.has(child.text)) hit = true;
      });
      return hit;
    };
    const ignored = (children, index) => {
      const own = children[index];
      if (
        own.expression &&
        IGNORE.test(sf.text.slice(own.getStart(sf), own.expression.getStart(sf)))
      ) {
        return true;
      }
      for (let back = index - 1; back >= 0; back -= 1) {
        const prev = children[back];
        if (ts.isJsxText(prev) && prev.text.trim() === "") continue;
        return ts.isJsxExpression(prev) && !prev.expression && IGNORE.test(prev.getText(sf));
      }
      return false;
    };
    const visit = (children) => {
      children.forEach((child, index) => {
        if (ts.isJsxElement(child)) {
          if (!markOf(child.openingElement)) visit(child.children);
          return;
        }
        if (ts.isJsxFragment(child)) {
          visit(child.children);
          return;
        }
        if (!ts.isJsxExpression(child) || !child.expression) return;
        const parts = branchParts(child.expression);
        if (!parts) return;
        const swaps = parts.leaves.some(
          (leaf) => isJsx(leaf) || isText(leaf) || ts.isTemplateExpression(leaf),
        );
        if (!swaps) return;
        if (parts.conditions.some(keyedOnVariant)) return;
        const allStamped = parts.leaves.every(
          (leaf) => isEmptyLeaf(leaf) || stampedComponents.has(tagName(leaf) ?? ""),
        );
        if (allStamped) return;
        if (ignored(children, index)) return;
        errors.push(
          `${at(child)}: ${call.def.key}: a conditional branch swaps layout or copy, but is not keyed on the variant, a stamped screen, or marked {/* @bt-visual-ignore: <reason> */}.`,
        );
      });
    };
    visit(opening.parent.children);
  }
  return errors;
}

/** The catalog and every error, from in-memory sources (`exists` checks a repo path). */
export function analyzeSources(files, { exists }) {
  const read = files.map((file) => readFile(file, { exists }));
  const errors = read.flatMap((file) => file.errors);
  const stampedComponents = new Set(read.flatMap((file) => [...file.stamped]));
  for (const file of read) errors.push(...checkBranches(file, stampedComponents));
  const seen = new Map();
  const screens = [];
  for (const file of read) {
    for (const def of file.defs.values()) {
      const first = seen.get(def.key);
      if (first) {
        errors.push(`${file.at(def.node)}: duplicate screen "${def.key}" (also in ${first}).`);
        continue;
      }
      seen.set(def.key, file.path);
      for (const variant of def.variants) {
        screens.push({
          screen: def.key,
          variant,
          role: def.role,
          componentFile: file.path,
          mockupRef: def.mockups.get(variant) ?? null,
        });
      }
    }
  }
  return { screens, errors };
}

const sourceFiles = (root, dir) => {
  const out = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFiles(root, path));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
};

/** Reads the repo's components under `root` and returns { screens, errors }. */
export function extractScreens(root, dir = COMPONENTS_DIR) {
  const files = sourceFiles(root, dir)
    .sort()
    .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
  return analyzeSources(files, { exists: (path) => existsSync(join(root, path)) });
}

/** Writes the catalog as JSON: `{ generatedFrom, screens }`. */
export function writeCatalog(file, screens) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ generatedFrom: COMPONENTS_DIR, screens }, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const { screens, errors } = extractScreens(root);
  for (const error of errors) console.error(error);
  if (errors.length > 0) {
    console.error("\nSee apps/bloodtower/plans/visual-testing-design.md (Phase 1).");
    process.exit(1);
  }
  const keys = new Set(screens.map((row) => row.screen));
  if (outAt >= 0) {
    const out = args[outAt + 1];
    if (!out) {
      console.error("--out needs a file path.");
      process.exit(1);
    }
    writeCatalog(resolve(out), screens);
    console.log(`Wrote ${relative(process.cwd(), resolve(out)).split(sep).join("/")}.`);
  }
  console.log(`extract-screens: ${keys.size} screens, ${screens.length} variants.`);
}
