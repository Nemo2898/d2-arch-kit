#!/usr/bin/env node
import { D2 } from "@d2lang/d2";
import { Resvg } from "@resvg/resvg-js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const execFileAsync = promisify(execFile);

/**
 * Strip D2 v0.10+ .appendix-icon nested <svg> which causes resvg geom.rs Option::unwrap() panic
 */
export function sanitizeSvgForResvg(rawSvg) {
  return rawSvg.replace(/<g transform="[^"]*" class="appendix-icon">.*?<\/svg><\/g>/g, "");
}

/**
 * Flatten D2's double-<svg> wrapper and crop to exact (vx, vy, vw, vh) bounding box
 */
export function cropD2Svg(rawSvg, bbox) {
  const cleanSvg = sanitizeSvgForResvg(rawSvg);
  const { x, y, width, height } = bbox;
  return cleanSvg
    .replace(/^<\?xml[^?]*\?>/, "")
    .replace(
      /^<svg[^>]*><svg class="([^"]+)" width="\d+" height="\d+" viewBox="[-0-9.]+ [-0-9.]+ \d+ \d+">/,
      `<svg xmlns="http://www.w3.org/2000/svg" class="$1" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">`
    )
    .replace(
      /<rect x="[-0-9.]+" y="[-0-9.]+" width="\d+" height="\d+" fill="([^"]+)" class="([^"]+)" stroke-width="0"\/>/,
      `<rect x="${x - 500}" y="${y - 500}" width="${width + 1000}" height="${height + 1000}" fill="$1" class="$2" stroke-width="0"/>`
    )
    .replace(/<\/svg><\/svg>$/, "</svg>");
}

/**
 * Compile D2 source and return { diagram, renderOptions, svgRaw, svgClean }
 */
export async function compileD2(d2, source, options = {}) {
  const compileOpts = {
    layout: options.layout ?? "dagre",
    themeID: options.themeId ?? 0,
    sketch: options.sketch ?? false,
    pad: options.pad ?? 60,
  };
  const res = await d2.compile(source, compileOpts);
  const svgRaw = await d2.render(res.diagram, res.renderOptions);
  const svgClean = sanitizeSvgForResvg(svgRaw);
  return {
    diagram: res.diagram,
    renderOptions: res.renderOptions,
    svgRaw,
    svgClean,
    shapes: res.diagram?.shapes ?? [],
    connections: res.diagram?.connections ?? [],
  };
}

/**
 * Compute union BoundingBox around focusIds + k-hop neighbors
 */
export function computeZoomBBox(shapes, connections, focusIds = [], hopDepth = 1, pad = 48) {
  const active = new Set();
  for (const rawId of focusIds) {
    for (const s of shapes) {
      if (s.id === rawId || s.id.endsWith(`.${rawId}`) || s.id.startsWith(`${rawId}.`)) {
        active.add(s.id);
      }
    }
  }
  if (active.size === 0) {
    for (const s of shapes) active.add(s.id);
  } else {
    for (let hop = 0; hop < hopDepth; hop++) {
      for (const id of Array.from(active)) {
        for (const c of connections) {
          if (c.src === id) active.add(c.dst);
          if (c.dst === id) active.add(c.src);
        }
      }
    }
  }

  const targets = shapes.filter((s) => active.has(s.id));
  if (targets.length === 0) {
    return { expandedIds: [], bbox: { x: 0, y: 0, width: 800, height: 600 } };
  }

  let minX = Math.min(...targets.map((s) => s.pos.x));
  let minY = Math.min(...targets.map((s) => s.pos.y - (s.level === 1 ? 40 : 12)));
  let maxX = Math.max(...targets.map((s) => s.pos.x + s.width));
  let maxY = Math.max(...targets.map((s) => s.pos.y + s.height));

  for (const c of connections) {
    if (active.has(c.src) && active.has(c.dst)) {
      for (const pt of c.route ?? []) {
        minX = Math.min(minX, pt.x);
        minY = Math.min(minY, pt.y);
        maxX = Math.max(maxX, pt.x);
        maxY = Math.max(maxY, pt.y);
      }
    }
  }

  return {
    expandedIds: Array.from(active),
    bbox: {
      x: Math.floor(minX - pad),
      y: Math.floor(minY - pad),
      width: Math.max(120, Math.ceil(maxX - minX + pad * 2)),
      height: Math.max(120, Math.ceil(maxY - minY + pad * 2)),
    },
  };
}

/**
 * High-Signal Codebase Scanner -> Container-Scoped D2
 * Fixes the "Flat Spaghetti Call Graph" defect of naive tree-sitter visualizers:
 * 1. Encloses symbols in File/Module & Class/Interface containers
 * 2. Distinguishes exported/public entrypoints from private leaf helpers
 * 3. Supports `--fold-leaves` (default true): pure internal leaf helpers (out-degree == 0 within same file)
 *    are folded into their caller's metadata tooltip instead of polluting the 2D canvas with spaghetti edges!
 */
export async function scanCodebaseToD2(projectDir, options = {}) {
  const absDir = path.resolve(projectDir);
  const exts = new Set(
    options.exts ?? [".cs", ".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs", ".java", ".cpp", ".c", ".kt"]
  );
  const maxFiles = options.maxFiles ?? 100;
  const foldLeaves = options.foldLeaves ?? true;
  const crossModuleOnly = options.crossModuleOnly ?? false;

  const files = [];
  async function walk(dir) {
    if (files.length >= maxFiles) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      if (
        entry.name.startsWith(".") ||
        ["node_modules", "dist", "build", "target", "bin", "obj", "coverage", "__pycache__"].includes(entry.name)
      ) {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (exts.has(path.extname(entry.name).toLowerCase())) {
        files.push(full);
      }
    }
  }
  await walk(absDir);

  const sanitizeId = (s) => s.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^_+|_+$/g, "") || "mod";
  const symbols = [];
  const modules = new Map();

  // Detect ast-grep binary
  let astGrepBin = null;
  for (const candidate of ["ast-grep", "/home/nemo/.nvm/versions/node/v26.8.1/bin/ast-grep"]) {
    try {
      await execFileAsync(candidate, ["--version"]);
      astGrepBin = candidate;
      break;
    } catch {}
  }

  for (const file of files) {
    const relFile = path.relative(absDir, file);
    const ext = path.extname(file).toLowerCase();
    const modId = sanitizeId(relFile.replace(/\.[^.]+$/, ""));
    modules.set(modId, { label: relFile, relFile });

    const content = await fs.readFile(file, "utf-8");
    const lines = content.split("\n");

    if (ext === ".cs" && astGrepBin) {
      try {
        const ruleYaml = [
          "id: cs-symbols",
          "language: csharp",
          "rule:",
          "  any:",
          "    - kind: class_declaration",
          "    - kind: interface_declaration",
          "    - kind: struct_declaration",
          "    - kind: record_declaration",
          "    - kind: method_declaration",
          "    - kind: constructor_declaration",
        ].join("\n");

        const { stdout } = await execFileAsync(astGrepBin, ["scan", "--inline-rules", ruleYaml, "--json", file], {
          maxBuffer: 16 * 1024 * 1024,
        });
        const matches = JSON.parse(stdout || "[]");
        const typeSpans = [];

        for (const m of matches) {
          const firstLine = m.text.split("\n")[0].trim();
          const typeMatch = firstLine.match(
            /\b(class|interface|struct|record)\s+([A-Za-z_][A-Za-z0-9_]*)(?:<[^>]+>)?(?:\s*:\s*([^{]+))?/
          );
          if (typeMatch) {
            const rawKind = typeMatch[1];
            const name = typeMatch[2];
            const bases = typeMatch[3]
              ? typeMatch[3]
                  .split(",")
                  .map((b) => b.trim().replace(/<.*>$/, ""))
                  .filter(Boolean)
              : [];
            const startLine = m.range.start.line + 1;
            const endLine = m.range.end.line + 1;
            const kind = rawKind === "interface" ? "interface" : rawKind === "struct" ? "struct" : "class";
            typeSpans.push({ name, kind, startLine, endLine, baseTypes: bases });
            symbols.push({
              id: `${modId}.${sanitizeId(name)}`,
              modId,
              name,
              kind,
              isExported: /\bpublic\b/.test(firstLine),
              baseTypes: bases,
              relFile,
              startLine,
              endLine,
              bodyText: m.text,
            });
          }
        }

        for (const m of matches) {
          const firstLine = m.text.split("\n")[0].trim();
          if (/\b(class|interface|struct|record)\s+/.test(firstLine)) continue;
          const methodMatch = firstLine.match(/([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]+>)?\s*\(/);
          if (!methodMatch) continue;
          const name = methodMatch[1];
          if (["if", "for", "foreach", "while", "switch", "catch", "using", "lock"].includes(name)) continue;

          const startLine = m.range.start.line + 1;
          const endLine = m.range.end.line + 1;
          const enclosing = typeSpans.find((t) => startLine >= t.startLine && endLine <= t.endLine);
          const parentClass = enclosing?.name;
          const symId = parentClass
            ? `${modId}.${sanitizeId(parentClass)}.${sanitizeId(name)}`
            : `${modId}.${sanitizeId(name)}`;

          symbols.push({
            id: symId,
            modId,
            parentClass,
            name,
            kind: "function",
            isExported: /\b(public|protected|internal)\b/.test(firstLine),
            baseTypes: [],
            relFile,
            startLine,
            endLine,
            bodyText: m.text,
          });
        }
        continue;
      } catch {}
    }

    // Generic deterministic line-indexed scanner
    const fnRegex =
      /^(export\s+)?(public\s+|private\s+|protected\s+|internal\s+|static\s+|virtual\s+|override\s+|async\s+)*(?:function\s+([a-zA-Z0-9_]+)|class\s+([a-zA-Z0-9_]+)|interface\s+([a-zA-Z0-9_]+)|def\s+([a-zA-Z0-9_]+)|func\s+(?:\([^)]+\)\s*)?([a-zA-Z0-9_]+)|(?:pub\s+)?fn\s+([a-zA-Z0-9_]+)|const\s+([a-zA-Z0-9_]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/;

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*")) continue;
      const m = trimmed.match(fnRegex);
      if (!m) continue;
      const isExported = Boolean(m[1] || /\b(public|pub)\b/.test(trimmed) || (ext === ".py" && !trimmed.startsWith("def _")));
      const name = m[3] || m[4] || m[5] || m[6] || m[7] || m[8] || m[9];
      if (!name || ["if", "for", "foreach", "while", "switch", "catch", "return", "new"].includes(name)) continue;
      const kind = m[4] ? "class" : m[5] ? "interface" : "function";
      const startLine = i + 1;

      let endLine = Math.min(lines.length, startLine + 25);
      let braceDepth = 0;
      let seenBrace = false;
      for (let j = i; j < lines.length; j++) {
        for (const ch of lines[j]) {
          if (ch === "{") {
            braceDepth++;
            seenBrace = true;
          } else if (ch === "}") {
            braceDepth--;
          }
        }
        if (seenBrace && braceDepth <= 0) {
          endLine = j + 1;
          break;
        }
      }

      symbols.push({
        id: `${modId}.${sanitizeId(name)}`,
        modId,
        name,
        kind,
        isExported,
        baseTypes: [],
        relFile,
        startLine,
        endLine,
        bodyText: lines.slice(i, endLine).join("\n"),
      });
    }
  }

  // Compute call graph edges first so we can identify noisy internal leaf helpers
  const callableSymbols = symbols.filter((s) => s.kind === "function");
  const rawCallEdges = [];
  const outDegree = new Map();
  const inEdgesByTarget = new Map();

  for (const s of callableSymbols) {
    outDegree.set(s.id, 0);
    inEdgesByTarget.set(s.id, []);
  }

  for (const caller of callableSymbols) {
    const bodyWithoutHeader = caller.bodyText.split("\n").slice(1).join("\n");
    for (const callee of callableSymbols) {
      if (caller.id === callee.id) continue;
      if (crossModuleOnly && caller.modId === callee.modId) continue;
      const callPattern = new RegExp(`\\b${callee.name}\\s*\\(`);
      if (callPattern.test(bodyWithoutHeader)) {
        rawCallEdges.push({ src: caller.id, dst: callee.id, crossModule: caller.modId !== callee.modId });
        outDegree.set(caller.id, (outDegree.get(caller.id) ?? 0) + 1);
        inEdgesByTarget.get(callee.id)?.push(caller.id);
      }
    }
  }

  // Leaf-Folding Filter: fold unexported internal leaf helpers (outDegree === 0 and all callers are in the same module)
  const foldedLeafIds = new Set();
  const foldedHelpersByCaller = new Map();

  if (foldLeaves) {
    for (const sym of callableSymbols) {
      const degOut = outDegree.get(sym.id) ?? 0;
      const callers = inEdgesByTarget.get(sym.id) ?? [];
      const allCallersSameMod = callers.length > 0 && callers.every((cId) => cId.startsWith(`${sym.modId}.`));
      if (!sym.isExported && degOut === 0 && allCallersSameMod) {
        foldedLeafIds.add(sym.id);
        for (const cId of callers) {
          if (!foldedHelpersByCaller.has(cId)) foldedHelpersByCaller.set(cId, []);
          foldedHelpersByCaller.get(cId).push(sym.name);
        }
      }
    }
  }

  // Emit High-Signal D2
  const d2Lines = ["direction: right"];

  for (const [modId, mod] of modules.entries()) {
    const modSyms = symbols.filter((s) => s.modId === modId && !foldedLeafIds.has(s.id));
    if (modSyms.length === 0) continue;

    d2Lines.push(`${modId}: {`);
    d2Lines.push(`  label: "${mod.label}"`);

    const topTypes = modSyms.filter((s) => s.kind !== "function" && !s.parentClass);
    const topFuncs = modSyms.filter((s) => s.kind === "function" && !s.parentClass);

    for (const t of topTypes) {
      const typeKey = sanitizeId(t.name);
      const childMethods = modSyms.filter((s) => s.parentClass === t.name);
      const badge = t.kind === "interface" ? "«interface» " : t.kind === "struct" ? "«struct» " : "";
      d2Lines.push(`  ${typeKey}: "${badge}${t.name}" {`);
      d2Lines.push(`    tooltip: "span://${t.relFile}#L${t.startLine}-L${t.endLine}"`);
      if (t.kind === "interface") d2Lines.push(`    style.stroke-dash: 4`);
      for (const fn of childMethods) {
        const folded = foldedHelpersByCaller.get(fn.id);
        const foldSuffix = folded?.length ? ` [helpers: ${folded.join(", ")}]` : "";
        d2Lines.push(`    ${sanitizeId(fn.name)}: "${fn.name}()"` + ` {`);
        d2Lines.push(`      shape: rectangle`);
        d2Lines.push(`      tooltip: "span://${fn.relFile}#L${fn.startLine}-L${fn.endLine}${foldSuffix}"`);
        if (fn.isExported) d2Lines.push(`      style.bold: true`);
        d2Lines.push(`    }`);
      }
      d2Lines.push(`  }`);
    }

    for (const fn of topFuncs) {
      const folded = foldedHelpersByCaller.get(fn.id);
      const foldSuffix = folded?.length ? ` [helpers: ${folded.join(", ")}]` : "";
      d2Lines.push(`  ${sanitizeId(fn.name)}: "${fn.name}()" {`);
      d2Lines.push(`    shape: rectangle`);
      d2Lines.push(`    tooltip: "span://${fn.relFile}#L${fn.startLine}-L${fn.endLine}${foldSuffix}"`);
      if (fn.isExported) d2Lines.push(`    style.bold: true`);
      d2Lines.push(`  }`);
    }

    d2Lines.push(`}`);
  }

  // Emit inheritance edges
  const seenEdges = new Set();
  const typeSymbols = symbols.filter((s) => s.kind !== "function");
  for (const t of typeSymbols) {
    for (const baseName of t.baseTypes) {
      const targetType = typeSymbols.find((cand) => cand.name === baseName && cand.id !== t.id);
      if (targetType) {
        const key = `${t.id} -> ${targetType.id}`;
        if (!seenEdges.has(key)) {
          seenEdges.add(key);
          d2Lines.push(`${t.id} -> ${targetType.id}: "implements/extends" { style.stroke-dash: 3 }`);
        }
      }
    }
  }

  // Emit call edges (excluding folded leaf helpers)
  for (const edge of rawCallEdges) {
    if (foldedLeafIds.has(edge.src) || foldedLeafIds.has(edge.dst)) continue;
    const key = `${edge.src} -> ${edge.dst}`;
    if (!seenEdges.has(key)) {
      seenEdges.add(key);
      if (edge.crossModule) {
        d2Lines.push(`${edge.src} -> ${edge.dst}: "call" { style.stroke: "#0d32b2"; style.stroke-width: 3 }`);
      } else {
        d2Lines.push(`${edge.src} -> ${edge.dst}: "call" { style.opacity: 0.65 }`);
      }
    }
  }

  return {
    d2Source: d2Lines.join("\n"),
    fileCount: files.length,
    symbolCount: symbols.length,
    foldedLeafCount: foldedLeafIds.size,
  };
}

/**
 * Visual Alignment Diff (Target D2 vs Actual D2)
 */
export async function buildVisualDiffD2(d2, targetSource, actualSource) {
  const target = await compileD2(d2, targetSource);
  const actual = await compileD2(d2, actualSource);

  const targetMap = new Map(target.shapes.map((s) => [s.id, s]));
  const actualMap = new Map(actual.shapes.map((s) => [s.id, s]));

  const missingShapes = [];
  const extraShapes = [];
  const matchedShapes = [];

  for (const [id, tShape] of targetMap.entries()) {
    if (!actualMap.has(id)) missingShapes.push(tShape);
    else matchedShapes.push(tShape);
  }
  for (const [id, aShape] of actualMap.entries()) {
    if (!targetMap.has(id)) extraShapes.push(aShape);
  }

  const edgeKey = (c) => `${c.src} -> ${c.dst}`;
  const targetEdges = new Map(target.connections.map((c) => [edgeKey(c), c]));
  const actualEdges = new Map(actual.connections.map((c) => [edgeKey(c), c]));

  const missingConnections = [];
  const extraConnections = [];

  for (const [k, tc] of targetEdges.entries()) {
    if (!actualEdges.has(k)) missingConnections.push(tc);
  }
  for (const [k, ac] of actualEdges.entries()) {
    if (!targetEdges.has(k)) extraConnections.push(ac);
  }

  const lines = ["# === VISUAL ALIGNMENT DIFF (TARGET vs ACTUAL) ===", "direction: right"];

  for (const tShape of target.shapes) {
    const isMissing = !actualMap.has(tShape.id);
    const cleanLabel = (tShape.label || tShape.id).replace(/"/g, '\\"');
    const shapeAttr = tShape.type && tShape.type !== "rectangle" ? `shape: ${tShape.type}; ` : "";
    if (isMissing) {
      lines.push(
        `${tShape.id}: "[MISSING] ${cleanLabel}" { ${shapeAttr}style.stroke: "#ff0055"; style.stroke-width: 4; style.stroke-dash: 5; style.fill: "#ffe4e6"; style.font-color: "#be123c"; style.bold: true }`
      );
    } else {
      const isContainer = target.shapes.some((child) => child.id.startsWith(`${tShape.id}.`));
      if (isContainer) {
        lines.push(`${tShape.id}: "${cleanLabel}" { style.stroke: "#16a34a"; style.fill: "#f0fdf4" }`);
      } else {
        lines.push(
          `${tShape.id}: "[ALIGNED] ${cleanLabel}" { ${shapeAttr}style.stroke: "#16a34a"; style.stroke-width: 2; style.fill: "#dcfce7"; style.font-color: "#166534" }`
        );
      }
    }
  }

  for (const es of extraShapes) {
    const cleanLabel = (es.label || es.id).replace(/"/g, '\\"');
    const shapeAttr = es.type && es.type !== "rectangle" ? `shape: ${es.type}; ` : "";
    lines.push(
      `${es.id}: "[UNPLANNED] ${cleanLabel}" { ${shapeAttr}style.stroke: "#d97706"; style.stroke-width: 3; style.stroke-dash: 3; style.fill: "#fef3c7"; style.font-color: "#92400e" }`
    );
  }

  const focusIds = [...missingShapes.map((s) => s.id), ...extraShapes.map((s) => s.id)];

  for (const [key, tConn] of targetEdges.entries()) {
    if (!actualEdges.has(key)) {
      focusIds.push(tConn.src, tConn.dst);
      const lbl = tConn.label ? `[MISSING] ${tConn.label}` : "[MISSING EDGE]";
      lines.push(
        `${tConn.src} -> ${tConn.dst}: "${lbl.replace(/"/g, '\\"')}" { style.stroke: "#ff0055"; style.stroke-width: 4; style.stroke-dash: 5; style.font-color: "#ff0055"; style.bold: true }`
      );
    } else {
      const lbl = tConn.label ? `${tConn.label} (OK)` : "OK";
      lines.push(
        `${tConn.src} -> ${tConn.dst}: "${lbl.replace(/"/g, '\\"')}" { style.stroke: "#16a34a"; style.stroke-width: 2; style.font-color: "#15803d" }`
      );
    }
  }

  for (const ec of extraConnections) {
    focusIds.push(ec.src, ec.dst);
    const lbl = ec.label ? `[UNPLANNED] ${ec.label}` : "[UNPLANNED EDGE]";
    lines.push(
      `${ec.src} -> ${ec.dst}: "${lbl.replace(/"/g, '\\"')}" { style.stroke: "#d97706"; style.stroke-width: 3; style.stroke-dash: 3; style.font-color: "#b45309" }`
    );
  }

  return {
    diffD2Source: lines.join("\n"),
    missingShapes: missingShapes.map((s) => ({ id: s.id, label: s.label, span: s.tooltip })),
    extraShapes: extraShapes.map((s) => ({ id: s.id, label: s.label, span: s.tooltip })),
    missingConnections: missingConnections.map((c) => ({ src: c.src, dst: c.dst, label: c.label })),
    extraConnections: extraConnections.map((c) => ({ src: c.src, dst: c.dst, label: c.label })),
    focusIds: Array.from(new Set(focusIds)),
  };
}
