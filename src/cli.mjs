#!/usr/bin/env node
import { D2 } from "@d2lang/d2";
import { Resvg } from "@resvg/resvg-js";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  compileD2,
  computeZoomBBox,
  cropD2Svg,
  scanCodebaseToD2,
  buildVisualDiffD2,
} from "./core.mjs";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        args[k] = true;
      } else {
        args[k] = next;
        i++;
      }
    } else if (a.startsWith("-") && a.length === 2) {
      const k = a.slice(1);
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        args[k] = true;
      } else {
        args[k] = next;
        i++;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function printHelp() {
  console.log(`
d2-arch — High-Signal Codebase Parser + D2 SVG/PNG Architecture & Visual Diff CLI

Usage:
  d2-arch scan <project_dir> [-o actual.d2] [--png actual.png] [--no-fold-leaves] [--cross-module-only]
  d2-arch render <input.d2> [-o out.png] [--svg out.svg] [--width 1200] [--layout dagre|elk]
  d2-arch zoom <input.d2> --focus <id1,id2> [--hops 1] [--pad 50] [-o zoom.png]
  d2-arch diff <target.d2> <actual.d2> [-o diff.png] [--d2 diff.d2] [--zoom-missing]
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (!cmd || args.help || args.h) {
    printHelp();
    process.exit(0);
  }

  const d2 = new D2();
  try {
    if (cmd === "scan") {
      const projectDir = args._[1] || ".";
      const outD2 = args.o || args.out || "actual.d2";
      const outPng = args.png || null;
      const foldLeaves = !args["no-fold-leaves"];
      const crossModuleOnly = Boolean(args["cross-module-only"]);

      const res = await scanCodebaseToD2(projectDir, {
        foldLeaves,
        crossModuleOnly,
        maxFiles: args["max-files"] ? Number(args["max-files"]) : 100,
      });

      await fs.writeFile(outD2, res.d2Source, "utf-8");
      console.log(
        JSON.stringify(
          {
            status: "scanned",
            project_dir: path.resolve(projectDir),
            output_d2: path.resolve(outD2),
            files_scanned: res.fileCount,
            symbols_extracted: res.symbolCount,
            noisy_leaf_helpers_folded: res.foldedLeafCount,
          },
          null,
          2
        )
      );

      if (outPng) {
        const compiled = await compileD2(d2, res.d2Source, { layout: args.layout || "dagre" });
        const png = new Resvg(compiled.svgClean, {
          fitTo: { mode: "width", value: Number(args.width || 1300) },
        })
          .render()
          .asPng();
        await fs.writeFile(outPng, png);
        console.log(`Rendered PNG -> ${path.resolve(outPng)}`);
      }
    } else if (cmd === "render") {
      const inputD2 = args._[1];
      if (!inputD2) throw new Error("Missing <input.d2>");
      const source = await fs.readFile(inputD2, "utf-8");
      const outPng = args.o || args.out || inputD2.replace(/\.d2$/i, "") + ".png";
      const outSvg = args.svg || inputD2.replace(/\.d2$/i, "") + ".svg";
      const width = Number(args.width || 1200);

      const compiled = await compileD2(d2, source, { layout: args.layout || "dagre" });
      await fs.writeFile(outSvg, compiled.svgClean, "utf-8");
      const png = new Resvg(compiled.svgClean, {
        fitTo: { mode: "width", value: width },
      })
        .render()
        .asPng();
      await fs.writeFile(outPng, png);

      console.log(
        JSON.stringify(
          {
            status: "rendered",
            svg: path.resolve(outSvg),
            png: path.resolve(outPng),
            shapes: compiled.shapes.map((s) => ({
              id: s.id,
              label: s.label,
              bbox: { x: s.pos.x, y: s.pos.y, w: s.width, h: s.height },
              span: s.tooltip || null,
            })),
          },
          null,
          2
        )
      );
    } else if (cmd === "zoom") {
      const inputD2 = args._[1];
      if (!inputD2) throw new Error("Missing <input.d2>");
      const source = await fs.readFile(inputD2, "utf-8");
      const focusIds = String(args.focus || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const hops = args.hops !== undefined ? Number(args.hops) : 1;
      const pad = args.pad !== undefined ? Number(args.pad) : 50;
      const outPng = args.o || args.out || "zoom.png";
      const width = Number(args.width || 1000);

      const compiled = await compileD2(d2, source, { layout: args.layout || "dagre" });
      const { expandedIds, bbox } = computeZoomBBox(
        compiled.shapes,
        compiled.connections,
        focusIds,
        hops,
        pad
      );
      const zoomedSvg = cropD2Svg(compiled.svgRaw, bbox);
      const png = new Resvg(zoomedSvg, {
        fitTo: { mode: "width", value: width },
      })
        .render()
        .asPng();
      await fs.writeFile(outPng, png);

      console.log(
        JSON.stringify(
          {
            status: "zoomed",
            png: path.resolve(outPng),
            viewBox: bbox,
            included_nodes: expandedIds,
          },
          null,
          2
        )
      );
    } else if (cmd === "diff") {
      const targetFile = args._[1];
      const actualFile = args._[2];
      if (!targetFile || !actualFile) throw new Error("Usage: d2-arch diff <target.d2> <actual.d2>");
      const targetSrc = await fs.readFile(targetFile, "utf-8");
      const actualSrc = await fs.readFile(actualFile, "utf-8");
      const outPng = args.o || args.out || "diff.png";
      const outD2 = args.d2 || "diff.d2";

      const diff = await buildVisualDiffD2(d2, targetSrc, actualSrc);
      await fs.writeFile(outD2, diff.diffD2Source, "utf-8");

      const compiled = await compileD2(d2, diff.diffD2Source, { layout: args.layout || "dagre" });
      let svgToRender = compiled.svgClean;
      let bbox = null;

      if (args["zoom-missing"] && diff.focusIds.length > 0) {
        const z = computeZoomBBox(compiled.shapes, compiled.connections, diff.focusIds, 1, 55);
        bbox = z.bbox;
        svgToRender = cropD2Svg(compiled.svgRaw, bbox);
      }

      const png = new Resvg(svgToRender, {
        fitTo: { mode: "width", value: Number(args.width || 1200) },
      })
        .render()
        .asPng();
      await fs.writeFile(outPng, png);

      console.log(
        JSON.stringify(
          {
            aligned: diff.missingShapes.length === 0 && diff.missingConnections.length === 0,
            missing_shapes: diff.missingShapes,
            missing_connections: diff.missingConnections,
            extra_shapes: diff.extraShapes,
            extra_connections: diff.extraConnections,
            diff_d2: path.resolve(outD2),
            diff_png: path.resolve(outPng),
            zoomed_viewBox: bbox,
          },
          null,
          2
        )
      );
    } else {
      throw new Error(`Unknown subcommand: ${cmd}`);
    }
  } finally {
    await d2.dispose();
  }
}

main().catch((err) => {
  console.error("d2-arch error:", err.message || err);
  process.exit(1);
});
