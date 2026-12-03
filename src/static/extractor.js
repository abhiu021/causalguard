'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const parser = require('@babel/parser');
const traverseLib = require('@babel/traverse');
const {
  ENCODING_ARGS,
  classifyResolved,
  canonicalCallee,
  normalizeModule,
  isFsModule,
  isHttpClientModule,
  HTTP_CLIENT_DEPS,
} = require('./rules');
const { readPackageJson, installHookSites, siteKey } = require('./pkgjson');

const traverse = typeof traverseLib === 'function' ? traverseLib : traverseLib.default;

const PARSE_PLUGINS = [
  'dynamicImport',
  'importMeta',
  'classProperties',
  'classPrivateProperties',
  'classPrivateMethods',
  'optionalChaining',
  'nullishCoalescingOperator',
  'topLevelAwait',
  'exportDefaultFrom',
  'exportNamespaceFrom',
  'objectRestSpread',
];

const JS_EXT = new Set(['.js', '.cjs', '.mjs']);

function walkJsFiles(rootDir) {
  const out = [];
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name === 'node_modules' || ent.name === '.git') {
        continue;
      }
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && JS_EXT.has(path.extname(ent.name))) {
        out.push(full);
      }
    }
  }
  walk(rootDir);
  return out.sort();
}

function posixRel(rootDir, file) {
  return path.relative(rootDir, file).split(path.sep).join('/');
}

function hashFile(file) {
  const buf = fs.readFileSync(file);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function walkAllFiles(rootDir) {
  const out = [];
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name === 'node_modules' || ent.name === '.git') {
        continue;
      }
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        out.push(full);
      }
    }
  }
  walk(rootDir);
  return out;
}

function parseCode(code, filename) {
  return parser.parse(code, {
    sourceType: 'unambiguous',
    errorRecovery: true,
    plugins: PARSE_PLUGINS,
    sourceFilename: filename,
  });
}

function ident(node) {
  if (!node) {
    return null;
  }
  if (node.type === 'Identifier') {
    return node.name;
  }
  if (node.type === 'StringLiteral') {
    return node.value;
  }
  return null;
}

function requireLiteral(node) {
  if (!node || node.type !== 'CallExpression') {
    return null;
  }
  const callee = node.callee;
  if (callee.type !== 'Identifier' || callee.name !== 'require') {
    return null;
  }
  if (node.arguments.length === 1 && node.arguments[0].type === 'StringLiteral') {
    return node.arguments[0].value;
  }
  return null;
}

function isDynamicRequire(node) {
  if (!node || node.type !== 'CallExpression') {
    return false;
  }
  const callee = node.callee;
  if (callee.type !== 'Identifier' || callee.name !== 'require') {
    return false;
  }
  if (node.arguments.length === 0) {
    return false;
  }
  const arg = node.arguments[0];
  return arg.type !== 'StringLiteral';
}

function bindingFromModule(mod, extra = {}) {
  const n = normalizeModule(mod);
  if (n === 'fs/promises') {
    return { kind: 'promises', module: 'fs', ...extra };
  }
  if (isHttpClientModule(n) || HTTP_CLIENT_DEPS.has(n)) {
    return { kind: 'namespace', module: n, httpClient: true, ...extra };
  }
  return { kind: 'namespace', module: n, ...extra };
}

function recordBinding(table, name, binding) {
  if (!name || !binding) {
    return;
  }
  table.set(name, binding);
}

function bindPattern(table, pattern, sourceBinding) {
  if (!pattern || !sourceBinding) {
    return;
  }
  if (pattern.type === 'Identifier') {
    recordBinding(table, pattern.name, sourceBinding);
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') {
        bindPattern(table, prop.argument, sourceBinding);
        continue;
      }
      if (prop.type !== 'ObjectProperty') {
        continue;
      }
      const imported = ident(prop.key);
      if (imported === 'promises' && isFsModule(sourceBinding.module)) {
        bindPattern(table, prop.value, { kind: 'promises', module: 'fs' });
        continue;
      }
      bindPattern(table, prop.value, {
        kind: 'named',
        module: sourceBinding.module,
        name: imported,
        throughPromises: sourceBinding.kind === 'promises' || sourceBinding.throughPromises,
        httpClient: sourceBinding.httpClient,
      });
    }
  }
}

function collectBindings(ast) {
  const table = new Map();

  function fromRequireLike(init) {
    const lit = requireLiteral(init);
    if (lit) {
      return bindingFromModule(lit);
    }
    if (init && init.type === 'MemberExpression') {
      const objBind = fromRequireLike(init.object) || lookupMemberRoot(init.object, table);
      const prop = ident(init.property);
      if (objBind && prop === 'promises' && isFsModule(objBind.module)) {
        return { kind: 'promises', module: 'fs' };
      }
      if (objBind && prop) {
        return {
          kind: 'named',
          module: objBind.module,
          name: prop,
          throughPromises: objBind.kind === 'promises',
          httpClient: objBind.httpClient,
        };
      }
    }
    if (init && init.type === 'Identifier' && table.has(init.name)) {
      return table.get(init.name);
    }
    return null;
  }

  traverse(ast, {
    ImportDeclaration(p) {
      const mod = p.node.source && p.node.source.value;
      if (!mod) {
        return;
      }
      const base = bindingFromModule(mod);
      for (const spec of p.node.specifiers) {
        if (spec.type === 'ImportNamespaceSpecifier' || spec.type === 'ImportDefaultSpecifier') {
          recordBinding(table, spec.local.name, base);
        } else if (spec.type === 'ImportSpecifier') {
          const imported = ident(spec.imported);
          if (imported === 'promises' && isFsModule(base.module)) {
            recordBinding(table, spec.local.name, { kind: 'promises', module: 'fs' });
          } else {
            recordBinding(table, spec.local.name, {
              kind: 'named',
              module: base.module,
              name: imported,
              throughPromises: base.kind === 'promises',
              httpClient: base.httpClient,
            });
          }
        }
      }
    },
    VariableDeclarator(p) {
      const bind = fromRequireLike(p.node.init);
      if (!bind) {
        return;
      }
      bindPattern(table, p.node.id, bind);
    },
    AssignmentExpression(p) {
      if (p.node.operator !== '=') {
        return;
      }
      const bind = fromRequireLike(p.node.right);
      if (!bind) {
        return;
      }
      if (p.node.left.type === 'Identifier') {
        recordBinding(table, p.node.left.name, bind);
      } else if (p.node.left.type === 'ObjectPattern') {
        bindPattern(table, p.node.left, bind);
      }
    },
  });
  return table;
}

function lookupMemberRoot(node, table) {
  if (!node) {
    return null;
  }
  if (node.type === 'Identifier') {
    return table.get(node.name) || null;
  }
  const lit = requireLiteral(node);
  if (lit) {
    return bindingFromModule(lit);
  }
  if (node.type === 'MemberExpression') {
    const obj = lookupMemberRoot(node.object, table);
    const prop = ident(node.property);
    if (obj && prop === 'promises' && isFsModule(obj.module)) {
      return { kind: 'promises', module: 'fs' };
    }
  }
  return null;
}

function resolveCallee(node, table) {
  if (!node) {
    return null;
  }
  if (node.type === 'Identifier') {
    if (node.name === 'eval' || node.name === 'Function' || node.name === 'fetch' || node.name === 'XMLHttpRequest') {
      const shadowed = table.get(node.name);
      if (!shadowed) {
        return { global: node.name, source: node.name };
      }
    }
    const b = table.get(node.name);
    if (b && b.kind === 'named') {
      return {
        module: b.module,
        method: b.name,
        throughPromises: b.throughPromises,
        httpClient: b.httpClient,
        source: node.name,
      };
    }
    if (b && b.kind === 'namespace' && b.httpClient) {
      return { module: b.module, method: 'request', httpClient: true, source: node.name };
    }
    return null;
  }
  if (node.type === 'MemberExpression') {
    const prop = ident(node.property);
    if (node.object.type === 'MemberExpression') {
      const innerProp = ident(node.object.property);
      const root = lookupMemberRoot(node.object.object, table);
      if (root && innerProp === 'promises' && isFsModule(root.module)) {
        return {
          module: 'fs',
          method: prop,
          throughPromises: true,
          source: `fs.promises.${prop}`,
        };
      }
      if (root && innerProp && prop) {
        return {
          module: root.module,
          method: prop,
          throughPromises: root.kind === 'promises',
          httpClient: root.httpClient,
          source: `${normalizeModule(root.module)}.${innerProp}.${prop}`,
        };
      }
    }
    const root = lookupMemberRoot(node.object, table);
    if (root && prop) {
      if (root.kind === 'named' && root.name === 'promises') {
        return { module: 'fs', method: prop, throughPromises: true, source: `fs.promises.${prop}` };
      }
      return {
        module: root.kind === 'named' ? root.module : root.module,
        method: root.kind === 'named' ? `${root.name}.${prop}` : prop,
        throughPromises: root.kind === 'promises',
        httpClient: root.httpClient,
        source: `${node.object.type === 'Identifier' ? node.object.name : normalizeModule(root.module)}.${prop}`,
      };
    }
    if (node.object.type === 'Identifier' && node.object.name === 'globalThis' && (prop === 'eval' || prop === 'Function')) {
      return { global: prop, source: `globalThis.${prop}` };
    }
    if (node.object.type === 'Identifier' && node.object.name === 'global' && (prop === 'eval' || prop === 'Function')) {
      return { global: prop, source: `global.${prop}` };
    }
  }
  return null;
}

function functionName(fnPath) {
  const node = fnPath.node;
  if (node.id && node.id.name) {
    return node.id.name;
  }
  if (node.key && node.key.name) {
    return node.key.name;
  }
  const parent = fnPath.parent;
  if (parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier') {
    return parent.id.name;
  }
  if (parent.type === 'ObjectProperty' && parent.key && parent.key.type === 'Identifier') {
    return parent.key.name;
  }
  if (parent.type === 'ClassProperty' && parent.key && parent.key.type === 'Identifier') {
    return parent.key.name;
  }
  if (parent.type === 'AssignmentExpression') {
    const left = parent.left;
    if (left.type === 'Identifier') {
      return left.name;
    }
    if (left.type === 'MemberExpression' && left.property.type === 'Identifier') {
      return left.property.name;
    }
  }
  return '<anonymous>';
}

function enclosingFunction(path) {
  const fn = path.findParent((p) => p.isFunction());
  if (!fn) {
    return { name: '<program>', path: null };
  }
  return { name: functionName(fn), path: fn };
}

function isModuleExports(node) {
  return (
    node &&
    node.type === 'MemberExpression' &&
    node.object.type === 'Identifier' &&
    node.object.name === 'module' &&
    ident(node.property) === 'exports'
  );
}

function isExportsIdent(node) {
  return node && node.type === 'Identifier' && node.name === 'exports';
}

function isExportsMember(node) {
  if (!node || node.type !== 'MemberExpression') {
    return false;
  }
  return isExportsIdent(node.object) || isModuleExports(node.object) || isModuleExports(node);
}

function collectExportAndCalls(ast) {
  const exportedNames = new Set();
  const exportedNodes = new WeakSet();
  const callsByFn = new Map();
  const fnNames = new Set();

  function addCall(from, to) {
    if (!from || !to) {
      return;
    }
    if (!callsByFn.has(from)) {
      callsByFn.set(from, new Set());
    }
    callsByFn.get(from).add(to);
  }

  function exportName(n) {
    if (n) {
      exportedNames.add(n);
    }
  }

  function exportObject(obj) {
    if (!obj) {
      return;
    }
    if (obj.type === 'Identifier') {
      exportName(obj.name);
      return;
    }
    if (obj.type === 'FunctionExpression' || obj.type === 'ArrowFunctionExpression' || obj.type === 'FunctionDeclaration') {
      exportedNodes.add(obj);
      if (obj.id && obj.id.name) {
        exportName(obj.id.name);
      }
      return;
    }
    if (obj.type === 'ObjectExpression') {
      for (const prop of obj.properties) {
        if (prop.type === 'ObjectMethod' && prop.key && prop.key.type === 'Identifier') {
          exportName(prop.key.name);
          exportedNodes.add(prop);
        } else if (prop.type === 'ObjectProperty') {
          if (prop.key && prop.key.type === 'Identifier') {
            exportName(prop.key.name);
          }
          if (prop.value && prop.value.type === 'Identifier') {
            exportName(prop.value.name);
          }
          if (prop.value && (prop.value.type === 'FunctionExpression' || prop.value.type === 'ArrowFunctionExpression')) {
            exportedNodes.add(prop.value);
          }
        } else if (prop.type === 'SpreadElement' && prop.argument.type === 'Identifier') {
          exportName(prop.argument.name);
        }
      }
    }
  }

  traverse(ast, {
    Function(p) {
      fnNames.add(functionName(p));
    },
    ExportNamedDeclaration(p) {
      if (p.node.declaration) {
        const d = p.node.declaration;
        if (d.type === 'FunctionDeclaration' && d.id) {
          exportName(d.id.name);
          exportedNodes.add(d);
        }
        if (d.type === 'VariableDeclaration') {
          for (const dec of d.declarations) {
            if (dec.id.type === 'Identifier') {
              exportName(dec.id.name);
            }
            if (dec.init && (dec.init.type === 'FunctionExpression' || dec.init.type === 'ArrowFunctionExpression')) {
              exportedNodes.add(dec.init);
            }
          }
        }
      }
      for (const spec of p.node.specifiers || []) {
        if (spec.exported && spec.exported.name) {
          exportName(spec.local ? spec.local.name : spec.exported.name);
        }
      }
    },
    ExportDefaultDeclaration(p) {
      const d = p.node.declaration;
      if (d.type === 'FunctionDeclaration' || d.type === 'FunctionExpression' || d.type === 'ArrowFunctionExpression') {
        exportedNodes.add(d);
        if (d.id && d.id.name) {
          exportName(d.id.name);
        } else {
          exportName('default');
        }
      } else if (d.type === 'Identifier') {
        exportName(d.name);
      }
    },
    AssignmentExpression(p) {
      const left = p.node.left;
      const right = p.node.right;
      if (isModuleExports(left) || (left.type === 'Identifier' && left.name === 'exports')) {
        exportObject(right);
        return;
      }
      if (left.type === 'MemberExpression' && (isExportsIdent(left.object) || isModuleExports(left.object))) {
        const prop = ident(left.property);
        exportName(prop);
        exportObject(right);
      }
    },
    CallExpression(p) {
      const { name } = enclosingFunction(p);
      const callee = p.node.callee;
      if (callee.type === 'Identifier') {
        addCall(name, callee.name);
      }
    },
  });

  const oneHop = new Set(exportedNames);
  for (const exp of exportedNames) {
    const callees = callsByFn.get(exp);
    if (callees) {
      for (const c of callees) {
        oneHop.add(c);
      }
    }
  }
  return { exportedNames, exportedNodes, oneHop, callsByFn };
}

function isProcessEnv(node) {
  return (
    node &&
    node.type === 'MemberExpression' &&
    node.object.type === 'Identifier' &&
    node.object.name === 'process' &&
    ident(node.property) === 'env'
  );
}

function argSummary(nodes) {
  const args = [];
  const argKinds = [];
  for (const n of nodes || []) {
    if (!n) {
      continue;
    }
    if (n.type === 'StringLiteral') {
      args.push(n.value);
      argKinds.push('string');
    } else if (n.type === 'NumericLiteral') {
      args.push(String(n.value));
      argKinds.push('number');
    } else if (n.type === 'BooleanLiteral') {
      args.push(String(n.value));
      argKinds.push('boolean');
    } else if (n.type === 'NullLiteral') {
      args.push('null');
      argKinds.push('null');
    } else if (n.type === 'TemplateLiteral' && n.expressions.length === 0) {
      args.push(n.quasis.map((q) => q.value.cooked || '').join(''));
      argKinds.push('string');
    } else if (n.type === 'Identifier') {
      args.push(n.name);
      argKinds.push('identifier');
    } else {
      args.push(null);
      argKinds.push('dynamic');
    }
  }
  return { args, argKinds };
}

function keyArgs(args, argKinds) {
  const parts = [];
  for (let i = 0; i < args.length; i += 1) {
    if (argKinds[i] !== 'string') {
      continue;
    }
    const v = args[i];
    if (ENCODING_ARGS.has(String(v).toLowerCase())) {
      continue;
    }
    parts.push(v);
  }
  return parts.join(',');
}

function makeSite({ cls, file, line, fn, callee, args, argKinds, extra }) {
  const key = `${cls}|${file}|${fn}|${callee}|${keyArgs(args, argKinds)}`;
  const site = {
    id: `${cls}@${file}:${line}`,
    class: cls,
    file,
    line,
    function: fn,
    callee,
    args: args.map((a) => (a == null ? null : a)),
    argKinds,
    reachableFromExport: false,
    key,
  };
  if (extra) {
    Object.assign(site, extra);
  }
  return site;
}

function locLine(node) {
  return (node.loc && node.loc.start && node.loc.start.line) || 1;
}

function extractFromAst(ast, { file, packageJson }) {
  const table = collectBindings(ast);
  const { exportedNames, exportedNodes, oneHop } = collectExportAndCalls(ast);
  const sites = [];

  function markReachable(site, fnPath, fnName) {
    if (fnName === '<program>') {
      site.reachableFromExport = true;
      return;
    }
    if (fnPath && exportedNodes.has(fnPath.node)) {
      site.reachableFromExport = true;
      return;
    }
    site.reachableFromExport = oneHop.has(fnName) || exportedNames.has(fnName);
  }

  function pushSite(path, cls, resolved, callNode, extra) {
    const { name, path: fnPath } = enclosingFunction(path);
    const { args, argKinds } = argSummary(callNode.arguments || []);
    const callee = canonicalCallee(resolved) || resolved.source || '';
    const site = makeSite({
      cls,
      file,
      line: locLine(callNode),
      fn: name,
      callee,
      args,
      argKinds,
      extra,
    });
    markReachable(site, fnPath, name);
    sites.push(site);
  }

  traverse(ast, {
    CallExpression(p) {
      if (isDynamicRequire(p.node)) {
        const resolved = { dynamicRequire: true, source: 'require' };
        pushSite(p, 'code.eval', resolved, p.node, { dynamic: true });
        return;
      }
      const resolved = resolveCallee(p.node.callee, table);
      const cls = classifyResolved(resolved, packageJson);
      if (cls) {
        const extra = {};
        if (resolved && resolved.dynamicRequire) {
          extra.dynamic = true;
        }
        pushSite(p, cls, resolved, p.node, extra);
      }
    },
    NewExpression(p) {
      const callee = p.node.callee;
      let resolved = null;
      if (callee.type === 'Identifier' && (callee.name === 'Function' || callee.name === 'XMLHttpRequest')) {
        resolved = { global: callee.name, isNew: true, source: callee.name };
      } else {
        resolved = resolveCallee(callee, table);
        if (resolved) {
          resolved.isNew = true;
        }
      }
      const cls = classifyResolved(resolved, packageJson);
      if (cls) {
        pushSite(p, cls, resolved, p.node, {});
      }
    },
    MemberExpression(p) {
      if (!isProcessEnv(p.node.object)) {
        return;
      }
      if (p.parent.type === 'AssignmentExpression' && p.parent.left === p.node) {
        return;
      }
      const key = p.node.computed
        ? p.node.property.type === 'StringLiteral'
          ? p.node.property.value
          : null
        : ident(p.node.property);
      const { name, path: fnPath } = enclosingFunction(p);
      const args = [key == null ? null : key];
      const argKinds = [key == null ? 'dynamic' : 'string'];
      const site = makeSite({
        cls: 'env.read',
        file,
        line: locLine(p.node),
        fn: name,
        callee: 'process.env',
        args,
        argKinds,
      });
      markReachable(site, fnPath, name);
      sites.push(site);
    },
    VariableDeclarator(p) {
      if (!isProcessEnv(p.node.init) || p.node.id.type !== 'ObjectPattern') {
        return;
      }
      const { name, path: fnPath } = enclosingFunction(p);
      for (const prop of p.node.id.properties) {
        if (prop.type === 'RestElement') {
          const site = makeSite({
            cls: 'env.read',
            file,
            line: locLine(prop),
            fn: name,
            callee: 'process.env',
            args: ['*'],
            argKinds: ['spread'],
          });
          markReachable(site, fnPath, name);
          sites.push(site);
          continue;
        }
        if (prop.type === 'ObjectProperty') {
          const key = ident(prop.key);
          const site = makeSite({
            cls: 'env.read',
            file,
            line: locLine(prop),
            fn: name,
            callee: 'process.env',
            args: [key || null],
            argKinds: [key ? 'string' : 'dynamic'],
          });
          markReachable(site, fnPath, name);
          sites.push(site);
        }
      }
    },
    SpreadElement(p) {
      if (!isProcessEnv(p.node.argument)) {
        return;
      }
      const { name, path: fnPath } = enclosingFunction(p);
      const site = makeSite({
        cls: 'env.read',
        file,
            line: locLine(p.node),
        fn: name,
        callee: 'process.env',
        args: ['*'],
        argKinds: ['spread'],
      });
      markReachable(site, fnPath, name);
      sites.push(site);
    },
  });

  return sites;
}

function extractFromSource(code, options = {}) {
  const file = options.file || options.filename || 'lib/index.js';
  const packageJson = options.packageJson || {};
  const ast = parseCode(code, file);
  return extractFromAst(ast, { file, packageJson });
}

function extractPackage(rootDir) {
  const root = path.resolve(rootDir);
  const { pkg, raw } = readPackageJson(root);
  const files = {};
  for (const f of walkAllFiles(root)) {
    files[posixRel(root, f)] = hashFile(f);
  }
  const sites = [];
  if (pkg) {
    sites.push(...installHookSites(pkg, raw));
  }
  for (const abs of walkJsFiles(root)) {
    const rel = posixRel(root, abs);
    const code = fs.readFileSync(abs, 'utf8');
    try {
      sites.push(...extractFromSource(code, { file: rel, packageJson: pkg || {} }));
    } catch (err) {
      sites.push({
        id: `parse-error@${rel}:1`,
        class: 'code.eval',
        file: rel,
        line: 1,
        function: '<program>',
        callee: 'parse-error',
        args: [String(err.message || err)],
        argKinds: ['string'],
        reachableFromExport: true,
        key: `code.eval|${rel}|<program>|parse-error|`,
        parseError: true,
      });
    }
  }
  return { rootDir: root, sites, files, packageJson: pkg };
}

function extract(dir) {
  return extractPackage(dir).sites;
}

module.exports = {
  extract,
  extractPackage,
  extractFromSource,
  walkJsFiles,
  parseCode,
  siteKey,
};
