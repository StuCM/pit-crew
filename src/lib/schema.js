// The files crew keeps a project's memory in (work files, the parked list,
// task frontmatter) are written by commands, by the orchestrator and by hand.
// Their schemas live in schema/, beside the config's, and this checks a value
// against one.
//
// It covers the part of JSON Schema those files use (type, enum, pattern,
// required, properties, additionalProperties, items, minimum, minLength,
// anyOf, oneOf and local $ref), so crew stays free of runtime dependencies.
// A keyword it does not know is ignored, not guessed at.

import { readFileSync } from 'node:fs';

const SCHEMA_DIR = new URL('../../schema/', import.meta.url);

const cache = new Map();

/** A schema from schema/, by file name: `work`, `parked`, `task` or `crew.config`. */
export const loadSchema = (name) => {
  if (!cache.has(name))
    cache.set(name, JSON.parse(readFileSync(new URL(`${name}.schema.json`, SCHEMA_DIR), 'utf8')));
  return cache.get(name);
};

const typeOf = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
};

const fits = (type, value) => {
  const actual = typeOf(value);
  return actual === type || (type === 'number' && actual === 'integer');
};

const resolveRef = (root, ref) => {
  if (!ref.startsWith('#/')) throw new Error(`schema: only local $ref is supported, not ${ref}`);
  return ref
    .slice(2)
    .split('/')
    .reduce((node, key) => node?.[key], root);
};

const at = (path, key) =>
  typeof key === 'number' ? `${path}[${key}]` : path ? `${path}.${key}` : key;

const check = (root, schema, value, path, out) => {
  if (schema.$ref) return check(root, resolveRef(root, schema.$ref), value, path, out);
  const where = path || '(top)';

  if (schema.type) {
    const types = [schema.type].flat();
    if (!types.some((t) => fits(t, value))) {
      out.push(`${where}: expected ${types.join(' or ')}, found ${typeOf(value)}`);
      return out;
    }
  }
  if (schema.enum && !schema.enum.includes(value))
    out.push(`${where}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`);

  if (typeof value === 'string') {
    if (schema.minLength && value.length < schema.minLength) out.push(`${where}: is empty`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      out.push(`${where}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum)
    out.push(`${where}: below ${schema.minimum}`);

  if (Array.isArray(value) && schema.items)
    value.forEach((item, i) => check(root, schema.items, item, at(path, i), out));

  if (typeOf(value) === 'object') {
    for (const key of schema.required ?? [])
      if (!(key in value)) out.push(`${at(path, key)}: missing`);
    const props = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      if (props[key]) check(root, props[key], item, at(path, key), out);
      else if (schema.additionalProperties === false)
        out.push(`${at(path, key)}: not a known field`);
      else if (typeof schema.additionalProperties === 'object')
        check(root, schema.additionalProperties, item, at(path, key), out);
    }
  }

  for (const keyword of ['anyOf', 'oneOf']) {
    if (!schema[keyword]) continue;
    const passing = schema[keyword].filter(
      (option) => !check(root, option, value, path, []).length,
    );
    if (!passing.length) {
      // Report the closest option, so the message names the field that is wrong.
      // An option of the wrong type is never the closest.
      const wrongType = (found) => found.some((p) => p.startsWith(`${where}: expected `));
      const attempts = schema[keyword].map((option) => check(root, option, value, path, []));
      const rank = (found) => (wrongType(found) ? 1e6 : 0) + found.length;
      out.push(...attempts.toSorted((a, b) => rank(a) - rank(b))[0]);
    } else if (keyword === 'oneOf' && passing.length > 1)
      out.push(`${where}: matches more than one of the allowed shapes`);
  }
  return out;
};

/** What is wrong with `value` against `schema`, one line each; empty when it fits. */
export const validate = (schema, value) => check(schema, schema, value, '', []);
