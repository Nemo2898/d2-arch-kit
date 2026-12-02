# d2-arch-kit — High-Signal Codebase Parser + D2 Visual Alignment Toolkit

> **"Graphs are for Human Eyes to command architecture; AST & LSP are for Coding Agents to execute surgical edits."**

`d2-arch-kit` is a zero-daemon, pure local CLI architecture lens built on **`@d2lang/d2` (WASM)** + **`@resvg/resvg-js` (Rust)** + **`ast-grep` (Tree-sitter CST)**.

---

## 1. Why Existing Codebase Graph Visualizers Fail Human Eyes

Most static call-graph visualizers (`codebase-memory-mcp` UI, raw Tree-sitter call graphs, Graphviz dumps) suffer from **three fatal projection distortions** that trick developers into misjudging clean code as "spaghetti":

1. **Flat Canvas Explosion (No Container Fencing)**:
   - They dump top-level domain entrypoints (`addRoomSchedule()`) and low-level pure helpers (`formatDay()`, `startOfUTCDay()`, `daysBetween()`) onto the **same flat 2D plane**.
   - Every time you refactor code cleanly into small, testable pure functions, a flat visualizer punishes you with 5x more crossing arrows.
2. **Zero Semantic Weighting (Pure Helpers vs. State Boundaries)**:
   - Stateless leaf helpers (`out-degree == 0`) are drawn with the exact same visual weight as cross-module I/O mutations or error boundaries.
3. **Naive Name-Matching False Edges**:
   - Without module/class container scoping or LSP type resolution, generic method names (`validate()`, `add()`) create false cross-file edges.

### How `d2-arch` Fixes This:
- **Container Scoping (`File ⊃ Class/Interface ⊃ Method`)**: Every symbol is strictly fenced inside its module and class container.
- **Automatic Leaf-Helper Folding (`--fold-leaves`, default ON)**: Unexported internal leaf helpers (`out-degree == 0`, called only within the same file) are **automatically folded** into their parent caller's `span://` metadata instead of cluttering the 2D canvas.
- **Cross-Module Edge Highlighting**: Intra-module calls are dimmed (`opacity: 0.65`), while cross-module architectural dependencies are bolded (`stroke-width: 3`).
- **Optical Zoom (`d2-arch zoom`) & Visual Diff (`d2-arch diff`)**: Computes exact union bounding boxes from `d2target` coordinates, rewrites the SVG `viewBox`, and highlights `[MISSING]` design requirements in bright crimson (`#FF0055` dashed) and `[UNPLANNED]` drift in amber (`#D97706`).

---

## 2. Quick Install (One-Liner on Any Laptop)

Requires **Node.js 18+** (and optionally `ast-grep` for full C# Tree-sitter CST extraction):

```bash
git clone https://github.com/Nemo2898/d2-arch-kit.git ~/.local/opt/d2-arch-kit
cd ~/.local/opt/d2-arch-kit && npm install
mkdir -p ~/.local/bin && ln -sf ~/.local/opt/d2-arch-kit/src/cli.mjs ~/.local/bin/d2-arch
chmod +x ~/.local/opt/d2-arch-kit/src/cli.mjs
```

---

## 3. CLI Commands & Workflow

### A. Scan a Codebase into a Clean, Container-Scoped D2 Map
```bash
# Default: folds noisy internal leaf helpers automatically
d2-arch scan ./src -o actual.d2 --png actual.png

# Show every internal helper node without folding
d2-arch scan ./src -o actual-full.d2 --png actual-full.png --no-fold-leaves

# Architecture-only view: draw ONLY cross-file/cross-module calls
d2-arch scan ./src -o arch-only.d2 --png arch-only.png --cross-module-only
```

### B. Render Any `.d2` File to Crisp SVG + PNG (with BBox & Span JSON)
```bash
d2-arch render architecture.d2 -o architecture.png --svg architecture.svg --width 1400
```

### C. Optical Zoom into Specific Symbols (+ K-Hop Neighbors)
```bash
# Zoom the camera onto AuthService.LoginAsync and its 1-hop callers/callees
d2-arch zoom actual.d2 --focus AuthService.LoginAsync --hops 1 --pad 50 -o login-zoom.png
```

### D. Visual Alignment Diff (Target Design vs. Actual Codebase)
```bash
# Compare target.d2 against actual.d2, highlight MISSING nodes in crimson (#FF0055), and zoom into discrepancies
d2-arch diff target.d2 actual.d2 -o diff.png --d2 diff.d2 --zoom-missing
```

---

## 4. Recommended Human + AI Agent Division of Labor

| Role | Tooling | Responsibility |
| :--- | :--- | :--- |
| **Human Architect (Eyes)** | `d2-arch scan / diff / zoom` | Inspect the rendered `.svg` / `.png` architecture map. Spot cross-layer violations or missing edges visually. Screenshot a region, draw a red line or note, and hand it to the Agent. |
| **Coding Agent (Hands)** | `ast-grep` + `lsp-mcp` (`csharp-ls`, `ts7`, `pyright`, `rust-analyzer`, `clangd`) | Never wastes tokens parsing architecture PNGs unless debugging UI/CSS. Reads the exact `span://file#Lstart-Lend` text output and uses LSP `find_declaration`, `get_call_hierarchy`, `replace_symbol_body` to edit the single source of truth: the codebase. |

---

## 5. Under-the-Hood Technical Pitfalls Solved in `src/core.mjs`

1. **D2 v0.10+ `file://` URL Scheme Ban**:
   - `@d2lang/d2` rejects `link: "file://..."` with `link uses an unsafe URL scheme`. All source line anchors are encoded as `tooltip: "span://path/to/file.ts#L10-L42"`.
2. **Rust `resvg` Crash on D2 `.appendix-icon`**:
   - When `tooltip` is present, D2 appends `<g transform="..." class="appendix-icon"><svg>...</svg></g>`, triggering a Rust panic (`geom.rs:27 called Option::unwrap() on a None value`) in `@resvg/resvg-js`. `sanitizeSvgForResvg()` strips `.appendix-icon` prior to rasterization.
3. **Lossless Optical Zoom via Double-`<svg>` Flattening**:
   - D2 wraps output in two nested `<svg>` tags with offset `viewBox` coordinates. `cropD2Svg()` flattens them into a single root `<svg>` and expands the background `<rect>` so zoomed crops never clip or show black borders.

---

## 6. One-Paste Bootstrap Prompt for Coding Agents

If you are on a fresh machine without cloning this repo, paste this prompt directly to Claude Code / OpenCode / Cursor:

```text
Clone https://github.com/Nemo2898/d2-arch-kit.git into ~/.local/opt/d2-arch-kit, run npm install, symlink src/cli.mjs to ~/.local/bin/d2-arch with executable permissions, and verify `d2-arch --help`. Also ensure my global MCP config has `ast-grep` (running solidified `ast-grep-server` binary with `pool: true`) and `lsp-mcp` (with `pool: true`, `pyright` + `jedi` for Python, `csharp-ls` for C#, `ts7` for TypeScript, `rust-analyzer` for Rust, and `clangd` for C/C++).
```
