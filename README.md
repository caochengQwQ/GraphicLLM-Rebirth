<div align="center">

# GraphicLLM

**把线性聊天框换成类思维导图的图状 AI 工作区——让 AI 的上下文真正跟着你的思考走。**

[![Release](https://img.shields.io/github/v/release/caochengQwQ/GraphicLLM-Rebirth?color=0F766E&label=Release)](https://github.com/caochengQwQ/GraphicLLM-Rebirth/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20iPadOS-57534E)](https://github.com/caochengQwQ/GraphicLLM-Rebirth/releases/latest)
[![Local-First](<https://img.shields.io/badge/Storage-Local--First%20(.gllm)-0F766E>)](#本地优先与隐私自主)

简体中文 | [English](README.en.md) · [立即下载 v0.5.0](https://github.com/caochengQwQ/GraphicLLM-Rebirth/releases/tag/v0.5.0) · [用户手册](docs/user-manual.zh-CN.md) · [产品设计文档](docs/requirements.zh-CN.md)

<br />

<img src="docs/assets/readme/hero-canvas.png" alt="GraphicLLM 图状上下文工作区" width="100%" />

</div>

---

## 为什么做 GraphicLLM？

大模型已经非常聪明，但我们和它打交道的方式几乎没变过——依然是一个“一问一答”往下滚的**线性聊天框**。真正静下心读论文、啃教材、推问题时，线性交互会带来一连串绕不开的摩擦：

- **提问麻烦**：读 PDF 或长文档时，想问一段话或一条公式，复制容易乱码，只能反复截屏、切窗粘贴。
- **分支难管、合不回来**：即使平台支持 Fork 分支，分支也散落在不同窗口或标签页里，没有全局感；分开聊出结果后，没法直接把两路结论合起来继续问。
- **长对话串味**：全挤在一条对话里，想回看前文得不停翻楼，随口问的旁支岔题会一直留在上下文里分散模型注意力。

**GraphicLLM** 把底层交互结构换成**有向无环图（DAG）**：文档、笔记、已有对话和每一次追问都是画布上的节点，**模型这一轮到底“看到什么”，完全由你画出来的引用连线决定**。

---

## 核心特性

### 1. 图状上下文：局部聚焦 · 分支隔离 · 显式汇聚

- **多基底同画布**：支持导入 PDF、Markdown、纯文本，也可以把普通多轮 AI 对话直接作为基底摆在同一张画布上。
- **局部聚焦**：划词、矩形框选、自由套索或直接手写圈选原文/回答中的局部内容拉出连线，免去截屏复制，同时保留理解它所需的前文。
- **兄弟分支严格隔离**：从同一来源或不同来源展开的多条分支默认互不干扰，不会把另一路的追问自动带进来。
- **显式联合汇聚**：
  - 将新来源拖到**已有空白节点** → 直接追加为同一问题的多路输入；
  - 将新来源连到**已有回答节点** → 进入两阶段放置，自选位置创建新的联合追问节点，原有分支完整保留；
  - 共同祖先自动去重，发送前随时可点击展开**核对完整上下文来源**。

---

### 2. 三视图同源无缝切换：画布 · 分屏 · 专注阅读

同一份工作区与引用关系，顺着你的阅读节奏随时切换，切换视图不会改变任何上下文：

| 模式         | 适用场景               | 核心体验                                                                           |
| :----------- | :--------------------- | :--------------------------------------------------------------------------------- |
| **无限画布** | 全局梳理、跨资料对照   | 多份文档与对话自由排布，白板/文档/节点三层均可手写                                 |
| **分屏停靠** | 边读正文边展开推导     | 一侧固定文档、一侧展开图谱；滚动正文时，局部选区分支跟随原文移动，整篇引用稳稳固定 |
| **专注阅读** | 沉浸啃长文档、百页教材 | 收起画布噪音，重点讨论可固定为 6 色页边标签，翻页后点页边箭头一键跳回原文          |

<table>
  <tr>
    <td width="50%"><img src="docs/assets/readme/split-view.png" alt="分屏停靠模式" /></td>
    <td width="50%"><img src="docs/assets/readme/reading-view.png" alt="专注阅读模式" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>分屏停靠模式</b>：左侧固定正文，右侧展开追问，连线随原文滚动</sub></td>
    <td align="center"><sub><b>专注阅读模式</b>：清爽正文 + 6 色页边书签，随时跳回提问原处</sub></td>
  </tr>
</table>

---

### 3. 键鼠、数位板与 iPad Apple Pencil 统一交互

读资料、推公式时不想放下笔去切鼠标敲键盘？GraphicLLM 为桌面端与 iPadOS 做了统一手写接入：

- **画圈即引出提问**：开启手势识别后，在原文或公式旁直接落笔批注，自然画圈稍作停顿即可识别并弹出「引出提问」，无需切换框选工具；误识别可一键「保留为笔迹」。
- **单笔手绘箭头**：直接手绘箭头连线，遵循与鼠标拖拽完全一致的节点创建与汇聚规则。
- **坐标稳稳锚定**：文档内笔迹随缩放、翻页与分屏切换紧跟原文不跑偏；iPadOS 支持 Apple Pencil 双击/捏合切换与双指平移缩放。

<p align="center">
  <img src="docs/assets/readme/handwriting.png" alt="手写批注与画圈引出提问" width="90%" />
</p>

---

### 4. 高密度连线清晰度控制（整理画面不改上下文）

分支越长越多时，视觉整理与上下文语义完全解耦：

- **自由塑形与标注**：每条连线支持双击增删控制点塑形、自由配色，并可添加沿连线可拖动的文字注释标签。
- **自动视觉降噪**：默认箭头置顶，跨过其他节点的重合段自动淡化，长距离连线渐隐，视口外来源自动转为虚线提示。
- **折叠与独立归档**：中间过程可折叠为连线标记，暂时不看的旁支可归档到独立归档页随时恢复——**移动、折叠与归档均只改变显示，不破坏原有上下文继承关系**。

<p align="center">
  <img src="docs/assets/readme/complex-graph.png" alt="高密度复杂推导图谱" width="90%" />
</p>

---

### 5. 本地优先、隐私自主与 `.gllm` 单文件迁移

- **100% 本地工作区**：原始 PDF、对话图谱、笔迹与阅读位置全部保存在本地 IndexedDB，**无任何自建中转服务器**。
- **便携单文件 `.gllm`**：一键将整个工作区（含原始文献与可编辑图谱）打包为单个 `.gllm` 文件，在桌面端与 iPad 间直接打开接力，也支持导出阅读版 PDF 与 Markdown。
- **模型完全自主**：支持任意 OpenAI Responses / Chat Completions 兼容接口，也可直连本机 **Ollama** 或私有部署模型；API Key 仅保留在内存/系统安全存储中，绝不写入导出文件。

---

## 下载与安装

前往 [**Releases 页面**](https://github.com/caochengQwQ/GraphicLLM-Rebirth/releases/latest) 下载最新 `v0.5.0` 安装包：

| 平台                      | 文件                                    | 说明                                                                                                                            |
| :------------------------ | :-------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| **macOS (Apple Silicon)** | `GraphicLLM-0.5.0-mac-arm64.zip`        | 解压后运行 `GraphicLLM.app`。首次打开如遇未公证提示，请右键选择「打开」或在终端执行 `xattr -cr GraphicLLM.app`                  |
| **Windows (x64)**         | `GraphicLLM-0.5.0-win-x64-portable.exe` | 便携版，双击直接运行                                                                                                            |
| **Linux (x64)**           | `GraphicLLM-0.5.0-linux-x64.AppImage`   | 执行 `chmod +x GraphicLLM-0.5.0-linux-x64.AppImage` 后运行                                                                      |
| **iPadOS (17+)**          | `GraphicLLM-0.5.0-iPadOS-unsigned.ipa`  | 无签名侧载包（不含个人证书与设备信息），可用 AltStore / SideStore / Sideloadly / TrollStore 自签安装，或按下方指南用 Xcode 构建 |

---

## 快速上手与常用快捷键

1. **导入或新建基底**：右键画布空白处或点击左侧栏 **添加来源**，导入 PDF / Markdown / 纯文本，或直接新建一个常规 **AI 对话基底**。
2. **配置模型**：打开 **模型设置**，填写兼容的 Base URL、模型 ID 与 API Key（未配置模型时可离线阅读文档、手写批注、整理图谱及查看已有工作区；生成新回答需配置兼容的模型服务或本机 Ollama）。_注：若框选 PDF 图片区域提问，所选模型需支持视觉输入。_
3. **拉线提问与汇聚**：划词或框选内容 → 拖出连线到空白处新建问题；拖到已有空白节点追加来源；拖到已有回答节点后在空白处单击落点，创建联合追问。

| 快捷键               | 功能                   | 快捷键                                       | 功能                |
| :------------------- | :--------------------- | :------------------------------------------- | :------------------ |
| `V` / `P` / `E`      | 选择 / 手写笔 / 橡皮擦 | `H` / 按住 `Space` / 右键拖动空白处 / 方向键 | 平移画布            |
| `Cmd/Ctrl + 滚轮`    | 以光标为中心缩放       | `F`                                          | 适配全部可见窗口    |
| `Cmd/Ctrl + Enter`   | 提交当前节点问题       | `Esc`                                        | 取消待放置或选区    |
| `Cmd/Ctrl + Z`       | 撤销（`Shift` 重做）   | `Cmd/Ctrl + S`                               | 导出 `.gllm` 工作区 |
| `Cmd/Ctrl + T` / `W` | 新建 / 关闭画布标签页  | `Cmd/Ctrl + K` / `F`                         | 全局搜索 / 页内查找 |

在 **设置** 中可开启「使用 WASD 平移画布」（默认关闭）。

---

## 从源码运行与构建

环境要求：**Node.js >= 22.16**

```sh
# 1. 安装依赖
npm ci

# 2. 启动桌面端（Electron）
npm run desktop

# 或仅在浏览器中开发运行（http://127.0.0.1:5173）
npm run dev
```

### 常用工程命令

```sh
npm run desktop:pack   # 打包当前平台 Electron 应用至 release/
npm run check          # 构建 + 单元测试 + Playwright 浏览器 E2E
npm run test:desktop   # Electron 桌面端冒烟与使用流程测试（后台运行，不弹窗口）
```

### iPadOS 构建（需 macOS + Xcode + XcodeGen）

```sh
npm run ipad:sim                              # 启动 iPad 模拟器运行
npm run ipad:pack -- --team YOUR_TEAM_ID      # 使用个人开发签名打包 .ipa
npm run ipad:install                          # 安装到已连接的真机 iPad
```

更多架构细节与测试说明见 [docs/implementation.md](docs/implementation.md)、[docs/ipad.md](docs/ipad.md) 与 [README.en.md](README.en.md)。

---

## 项目结构

- `src/core`：DAG 图语义、上下文编译与去重、箭头落点状态机与画布状态管理
- `src/services`：本地 PDFium 渲染集成、持久化（IndexedDB / `.gllm`）、模型协议与桥接传输
- `src/components`：无限画布、分屏/专注阅读视图、手写 Canvas 层与节点交互
- `electron`：桌面端安全外壳与主进程模型请求桥接
- `ios/App`：iPadOS 原生壳、原生流式网络传输、Apple Pencil 交互与 XcodeGen 配置
- `tests`：单元测试、Playwright 桌面端与模拟 iPad 端到端回归测试

---

## 致谢与第三方声明

本地 PDF 渲染基于 EmbedPDF 开源 PDFium 引擎打包（无任何云端 PDF 服务）。完整第三方开源许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
