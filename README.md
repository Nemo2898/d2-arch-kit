# D2 声明式架构地图方案（退化给人看的类级 UML SVG + Agent `ast-grep`/`lsp-mcp` 协同）

> **核心结论（踩完 `d2-spatial-mcp` 后的最终收敛）**：
> 1. **禁止用纯机械 AST 脚本把“所有方法 → 所有方法”平铺画成一张巨图**——那会产生同名假边（如 3 个类的 `RefreshAsync()` 拧成一束深蓝绳）、接口/实现双倍平行线、以及丢失字段/DI/构造函数注入。
> 2. **禁止把巨型架构 PNG 喂给大模型做视觉 OCR**——实验已证实：模型侧图像会被压缩到 ~1MP，当字高跌破 `8px`（600px~400px 宽度）时，VLM 会进入**高置信度编造幻觉区**。
> 3. **真正的黄金分工**：
>    - **给模型（LLM）**：直接用 **`ast-grep` + `lsp-mcp`** 查真实源码（文本是 100% 无损真值）；
>    - **给人（开发者）**：用 **`ast-grep` + `lsp-mcp` 取证后，按 D2 `shape: class` 规范生成一张分层、带完整字段/方法签名、带语义颜色图例（调用 / 接口实现 / DI 装配 / 数据持久化）的 `docs/architecture.d2`**，由官方 `d2` CLI 编译出**真矢量 `architecture.svg`**（内嵌字体、真 `<text>` 节点、无限放大不糊）与 `d2 --watch` 实时预览。

---

## 一、 为什么“类级 `shape: class` + 语义分色边”完胜“机械方法调用网”？

对比我们在 `LifeManagementApp` 上跑出的两张图：

| 维度 | 机械 AST 扫描图（反面教材） | 退化给人看的 `architecture.d2`（本方案） |
| :--- | :--- | :--- |
| **节点粒度** | 把每个方法拆成独立小框，丢掉了全部字段、属性（`+Id: int`、`-_repo: ITodoRepository`）与返回类型 | 使用 D2 原生 **`shape: class`**，把 `±字段: 类型` 与 `±方法(参数): 返回类型` 完整收拢在类框内，内聚极高 |
| **连线信噪比** | 33 条蓝线全叫 `call`，含 6 条同名方法假边 + 6 条接口/实现重复平行线 | 类与类之间按语义合并，用 **4 种颜色/线型 (`classes`)** 区分：**实线调用/导航 (`nav`)**、**灰色虚线接口实现 (`impl`)**、**紫色虚线 DI 容器装配 (`di`)**、**绿色实线持久化/数据流 (`data`)** |
| **静态盲区覆盖** | `Program`、`App`（DI 注册）、`TodoDbContext`、`TodoItem` 全变成左上角断联孤岛 | 显式画出 `App -> ITodoRepository: "AddSingleton<I, Impl>"` 与 `TodoDbContext -> TodoItem: "DbSet<TodoItem>"`，整仓脊柱一目了然 |
| **可读字号保证** | 16px 方法标签在全局缩略下缩成 `<4px`，人眼和模型全瞎 | 标题 `32px`、模块容器 `28px`、类名 `24px`、类成员 `20px`、边标签 `16px`，配合矢量 `architecture.svg` 任意缩放 |

---

## 二、 在新电脑上的一键安装（仅需官方 `d2` CLI，零 daemon 负担）

```bash
# 1. 安装官方 D2 CLI 到 ~/.local/bin/d2 (v0.10.1+)
curl -fsSL https://d2lang.com/install.sh | sh -s -- --prefix "$HOME/.local"
export PATH="$HOME/.local/bin:$PATH"
d2 --version
```

### 最佳查看器方案（按推荐度排序）
1. **官方自带实时热重载查看器（最快，零额外安装）**：
   ```bash
   d2 --watch --layout=dagre --pad=40 docs/architecture.d2 docs/architecture.svg
   ```
   > 注：若浏览器控制台或终端出现 `failed to recompile: preview board ".well-known/gpc.json" not found`，属于浏览器发送 Global Privacy Control 请求触发的无害日志噪音，直接忽略即可。
2. **直接打开矢量 `docs/architecture.svg`**：文字全是真 `<text>` 元素（非描边路径），浏览器内 `Ctrl+F` 可直接搜索任意类名、字段名、方法名！
3. **IDE 插件**：
   - VS Code：`d2lang.d2`（官方语法高亮+预览）或 **`mapitect`**（专门针对大图做平滑缩放/平移/下钻）
   - JetBrains Rider / CLion / IDEA：`D2 Diagram`（Plugin ID: `29542`）

---

## 三、 完整黄金范本：`docs/architecture.d2`（含全部解析细节：分层容器、字段、方法签名、DI、接口实现、数据流）

参见本仓库 [`examples/LifeManagementApp/docs/architecture.d2`](./examples/LifeManagementApp/docs/architecture.d2) 与一键渲染脚本 [`examples/LifeManagementApp/docs/render.sh`](./examples/LifeManagementApp/docs/render.sh)：

```d2
title: |md
  # LifeManagementApp — Whole Repository
  Avalonia UI · .NET 9 · CommunityToolkit.Mvvm · EF Core / SQLite
  **solid** = call / use · **dashed** = implements · **violet** = DI composition · **green** = persistence / model
| {near: top-center}

direction: down

classes: {
  impl: {style: {stroke: "#6b7280"; stroke-dash: 4}}
  di: {style: {stroke: "#7c3aed"; stroke-dash: 2}}
  data: {style: {stroke: "#059669"}}
  nav: {style: {stroke: "#0284c7"}}
}

app: "Application — composition root" {
  direction: right
  style: {fill: "#f8fafc"; stroke: "#cbd5e1"; stroke-width: 2}

  Program: Program {
    shape: class
    +Main(): void
    +BuildAvaloniaApp(): AppBuilder
  }

  App: App {
    shape: class
    -Services: ServiceProvider
    +Initialize(): void
    +OnFrameworkInitializationCompleted(): void
  }
}

views: "Views — Avalonia windows" {
  direction: right
  style: {fill: "#eff6ff"; stroke: "#93c5fd"; stroke-width: 2}

  MainWindow: MainWindow {
    shape: class
    -_vm: HomeViewModel
    -_repo: ITodoRepository
    +OpenTodos_Click(): void
  }

  TodosWindow: TodosWindow {
    shape: class
    -_repo: ITodoRepository
    -_vm: TodosViewModel
    +Add_Click(): void
    +Edit_Click(): void
    +Done_Click(): void
  }

  EditTodoWindow: EditTodoWindow {
    shape: class
    -_repo: ITodoRepository
    -_vm: EditTodoViewModel
    +Save_Click(): void
  }
}

viewmodels: "ViewModels — UI state" {
  direction: right
  style: {fill: "#faf5ff"; stroke: "#d8b4fe"; stroke-width: 2}

  HomeViewModel: HomeViewModel {
    shape: class
    -_repo: ITodoRepository
    -_weather: IWeatherService
    +RefreshAsync(): Task
  }

  TodosViewModel: TodosViewModel {
    shape: class
    +Todos: ObservableCollection
    +Reload(items): void
  }

  EditTodoViewModel: EditTodoViewModel {
    shape: class
    +Original: TodoItem
    +BuildItem(): TodoItem
  }
}

services: "Services — contracts + implementations" {
  direction: right
  style: {fill: "#f0fdf4"; stroke: "#86efac"; stroke-width: 2}

  ITodoRepository: "«interface» ITodoRepository" {
    shape: class
    style: {stroke-dash: 4}
    +GetAllAsync(): Task
    +AddAsync(item): Task
    +UpdateAsync(item): Task
  }

  TodoRepository: TodoRepository {
    shape: class
    -_db: TodoDbContext
    +GetAllAsync(): Task
    +AddAsync(item): Task
    +UpdateAsync(item): Task
  }

  IWeatherService: "«interface» IWeatherService" {
    shape: class
    style: {stroke-dash: 4}
    +GetCurrentAsync(): Task
  }

  OpenMeteoWeatherService: OpenMeteoWeatherService {
    shape: class
    -Url: string
    +GetCurrentAsync(): Task
  }
}

data: "Data — EF Core" {
  direction: right
  style: {fill: "#fff7ed"; stroke: "#fdba74"; stroke-width: 2}

  TodoDbContext: TodoDbContext {
    shape: class
    +Todos: DbSet
    +OnConfiguring(): void
  }
}

models: "Models — domain" {
  direction: right
  style: {fill: "#fefce8"; stroke: "#fde047"; stroke-width: 2}

  TodoItem: TodoItem {
    shape: class
    +Id: int
    +Title: string
    +Priority: int
    +DueDate: DateTime
    +IsDone: bool
  }
}

# ---- composition / wiring ----
app.Program -> app.App: "Avalonia bootstrap" {class: nav}
app.App -> views.MainWindow: "DI resolve" {class: di}
app.App -> services.ITodoRepository: "AddSingleton<I, Impl>" {class: di}
app.App -> services.IWeatherService: "AddSingleton<I, Impl>" {class: di}

# ---- navigation / view ownership ----
views.MainWindow -> viewmodels.HomeViewModel: "new + DataContext" {class: nav}
views.MainWindow -> views.TodosWindow: "ShowDialog(repo)" {class: nav}
views.TodosWindow -> views.EditTodoWindow: "new(repo, item)" {class: nav}
views.TodosWindow -> viewmodels.TodosViewModel: "DataContext" {class: nav}
views.EditTodoWindow -> viewmodels.EditTodoViewModel: "new(editing)" {class: nav}

# ---- calls ----
viewmodels.HomeViewModel -> services.ITodoRepository: "GetAllAsync()"
viewmodels.HomeViewModel -> services.IWeatherService: "GetCurrentAsync()"
views.TodosWindow -> services.ITodoRepository: "GetAll / Update"
views.EditTodoWindow -> services.ITodoRepository: "Add / Update"

# ---- interface implementation ----
services.TodoRepository -> services.ITodoRepository: "implements" {class: impl}
services.OpenMeteoWeatherService -> services.IWeatherService: "implements" {class: impl}

# ---- persistence / data flow ----
services.TodoRepository -> data.TodoDbContext: "new; EnsureCreated" {class: data}
data.TodoDbContext -> models.TodoItem: "DbSet<TodoItem>" {class: data}
views.TodosWindow -> models.TodoItem: "Selected" {class: data}
views.EditTodoWindow -> models.TodoItem: "editing" {class: data}
viewmodels.HomeViewModel -> models.TodoItem: "Top 3 (LINQ)" {class: data}
viewmodels.EditTodoViewModel -> models.TodoItem: "BuildItem" {class: data}
```

---

## 四、 给任意项目的“一键生成同款全仓 D2 架构图” Prompt（直接复制给 Agent）

在另一台电脑上打开任意项目（C# / TypeScript / Python / Rust / Go），直接把下面这段话发给你的 Agent：

```markdown
请使用 `ast-grep` 和 `lsp-mcp`（辅以读取关键源码）梳理当前仓库的真实结构，为我生成一份专供人类审阅的全仓架构图 `docs/architecture.d2` 及一键渲染脚本 `docs/render.sh`，并调用 `d2` CLI 编译出 `docs/architecture.svg` 和 `docs/architecture.png`。

必须严格遵守以下 D2 架构制图规范（禁止生成机械平铺的方法级蜘蛛网）：
1. **顶层架构分层容器**：按项目的真实职责分层建立顶层容器（例如 `app: "Application — composition root"`、`views`、`viewmodels`、`controllers`、`services`、`data`、`models`），每个容器配不同浅色底色与边框（`direction: right`），全局 `direction: down`。
2. **类级 `shape: class` 节点（保留完整内部细节）**：
   - 每个类/接口/核心模块使用 `shape: class`（接口加 `"«interface» Name"` 及 `style: {stroke-dash: 4}`）。
   - 框内必须完整列出其核心私有依赖字段（如 `-_repo: ITodoRepository`）、公开属性（如 `+Id: int`）以及核心方法签名与返回类型（如 `+RefreshAsync(): Task`）。
3. **四类语义分色连线 (`classes`)**：
   - `nav`（蓝实线 `#0284c7`）：启动引导、页面/路由跳转、组件/ViewModel 构造持有；
   - `di`（紫虚线 `#7c3aed`, `stroke-dash: 2`）：DI 容器注册（`AddSingleton<I, Impl>`）与解析；
   - `impl`（灰虚线 `#6b7280`, `stroke-dash: 4`）：接口实现（`implements`）或基类继承；
   - `data`（绿实线 `#059669`）：ORM/数据库上下文、实体模型流转、LINQ/查询构建；
   - 默认深蓝实线：跨层核心业务方法调用（在边标签上写明调用的具体方法名，如 `"GetAllAsync()"`，不要只写 `"call"`，且只连向实际调用的接口，不要同时连接口和实现产生平行重复线）。
4. **渲染脚本 `docs/render.sh`**：
   调用 `d2 --layout=dagre --pad=40` 导出矢量 `docs/architecture.svg`、`--scale=1` 的 `docs/architecture.png` 以及 `--scale=0.25` 的 `docs/architecture-preview.png`。
```
