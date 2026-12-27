# 情感疗愈伴侣（Emotional Healing Companion）

面向本地部署的情感支持聊天应用。支持 Ollama、LM Studio、vLLM 和 llama.cpp，也可以接入第三方 OpenAI 兼容 API。

## 会话模式

- **普通聊天**：支持流式回复，按需引用知识库片段或联网搜索结果。
- **Agent 模式**：可以查询当前时间、天气、网页、知识库和已上传的文件，并在界面中展示工具调用进度和结果来源。天气查询优先在本地解析中国地名，再通过 Open-Meteo 获取实时天气和当日预报。

开始会话前可选择模型、知识库和会话模式。开始后，会话保留最初的选择，刷新页面也能恢复原有模式。可在「偏好设置」中调整上下文长度，默认 `num_ctx` 为 `200000`。

## 功能概览

- 流式回复：支持停止响应、重新生成、消息编辑、分支对话
- 文件解析：支持 `txt/md/csv/doc/docx/pdf/xls/xlsx/pptx`
- 知识库 RAG：上传文档后自动分片、生成向量并支持相似度检索和失败重试
- 联网搜索：支持近一天、一周和一个月的时间范围，提供结果来源与可用的发布时间，并支持微博热搜结构化查询
- 用户系统：注册、登录、个人资料、聊天记录、设置同步
- 安全处理：JWT、密码哈希、API Key 加密、DOMPurify、SSRF/Open Redirect 防护

## 技术栈

| 模块 | 技术 |
| --- | --- |
| 前端 | SvelteKit 1.x、Svelte 4、Tailwind CSS |
| 后端 | SvelteKit API routes、Node.js |
| 数据库 | MySQL 8、mysql2 |
| 模型 | Ollama、本地和第三方 OpenAI 兼容 API |
| 文档解析 | mammoth、pdf-parse、xlsx、word-extractor、jszip |
| 安全 | bcryptjs、HMAC-SHA256 JWT、AES-256-GCM、DOMPurify |

### 系统架构图

```mermaid
flowchart LR
  Browser["浏览器 / Svelte SPA"] --> Routes["SvelteKit API Routes"]
  Browser --> Storage["localStorage<br/>用户设置 / Token / 本地状态"]

  Routes --> Auth["认证与权限<br/>JWT / bcryptjs"]
  Routes --> MySQL["MySQL 8<br/>用户 / 会话 / Provider / 知识库"]
  Routes --> Parser["文件解析<br/>docx / pdf / xlsx / pptx"]
  Routes --> Providers["第三方 OpenAI 兼容代理"]
  Routes --> LocalProxy["本地 OpenAI 兼容代理"]
  Routes --> Ollama["Ollama<br/>聊天模型 / Embedding"]
  Routes --> Search["联网搜索与天气查询"]

  Providers --> ThirdParty["第三方模型服务"]
  LocalProxy --> LocalLLM["LM Studio / vLLM / llama.cpp"]
  Ollama --> LocalModels["本地模型"]
```

### 普通聊天流程

```mermaid
flowchart TD
  Start["用户输入消息 / 上传文件"] --> Parse{"是否包含文档附件？"}
  Parse -- 是 --> ParseFile["调用 /api/parse-file<br/>解析为文本"]
  Parse -- 否 --> BuildPrompt["组装本次请求 Prompt"]
  ParseFile --> BuildPrompt

  BuildPrompt --> Knowledge{"是否检索到知识库片段？"}
  Knowledge -- 是 --> Rag["注入知识库上下文"]
  Knowledge -- 否 --> WebSearch{"是否启用联网搜索？"}
  WebSearch -- 是 --> SearchCtx["注入搜索结果"]
  WebSearch -- 否 --> RouteModel
  Rag --> RouteModel{"选择的模型类型"}
  SearchCtx --> RouteModel

  RouteModel -- Ollama --> OllamaChat["/api/ollama/chat（默认代理）"]
  RouteModel -- 第三方 API --> OpenAIChat["/api/openai-compatible/chat"]
  RouteModel -- 本地兼容后端 --> LocalChat["/api/local-openai/chat"]

  OllamaChat --> Stream["流式回复到聊天界面"]
  OpenAIChat --> Stream
  LocalChat --> Stream
  Stream --> Save["保存会话到 MySQL"]
```

## 快速开始

### 1. 准备环境

- Node.js 22.3 或更高版本，用于兼容 PDF 解析依赖
- MySQL 8
- Ollama，可选但推荐

MySQL 默认连接（配置文件：`src/lib/server/db.ts`，也可通过下方 `MYSQL_*` 环境变量覆盖）：

```text
host: localhost
port: 3307
database: webui_chat
user: root
password:
```

创建数据库：

```sql
CREATE DATABASE IF NOT EXISTS webui_chat CHARACTER SET utf8mb4;
```

应用启动时会自动建表和执行轻量迁移。

### 2. 克隆项目并安装依赖

```bash
git clone https://github.com/zhouyvming/EmotionalHealingCompanion.git
cd EmotionalHealingCompanion
npm ci
```

### 3. 启动开发服务

```bash
npm run dev
```

打开 [http://localhost:8080](http://localhost:8080)，注册并登录。随后在设置中连接本地模型服务或添加第三方 API 提供商。

### 4. 可选：准备本地模型

```bash
ollama pull qwen3:0.6b
ollama pull nomic-embed-text
```

`nomic-embed-text` 用于知识库 Embedding。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MYSQL_HOST` | `localhost` | MySQL 主机 |
| `MYSQL_PORT` | `3307` | MySQL 端口 |
| `MYSQL_USER` | `root` | MySQL 用户 |
| `MYSQL_PASSWORD` | 空 | MySQL 密码 |
| `MYSQL_DATABASE` | `webui_chat` | MySQL 数据库 |
| `OLLAMA_API_BASE_URL` | `http://localhost:11434/api` | 服务端 Ollama 代理及知识库向量服务的上游地址 |
| `JWT_SECRET` | 内置默认值 | 用于签发 JWT 和派生 API Key 加密密钥，生产环境必须设置 |

可参照 `.env.example`，在启动服务前设置环境变量。部署时使用独立的强随机 `JWT_SECRET`。

## 模型接入

### Ollama

浏览器默认通过同源接口 `/api/ollama` 访问服务端代理。代理连接服务端的 `http://localhost:11434/api`。如果 Ollama 运行在另一台主机，可在启动应用时设置 `OLLAMA_API_BASE_URL`。

可在设置面板里拉取或删除 Ollama 模型、设置默认模型。

### 本地 OpenAI 兼容后端

支持 LM Studio、vLLM、llama.cpp server 等本地服务。常用地址：

```text
LM Studio:        http://localhost:1234/v1
vLLM:             http://localhost:8000/v1
llama.cpp server: http://localhost:8081/v1
```

本地兼容后端只允许本机或内网地址，且不能填写当前应用自身地址。

### 第三方 API

在设置面板中添加提供商并填写以下信息。

- 名称
- Base URL（OpenAI兼容）
- API Key
- 模型列表

聊天和模型列表请求通过 `providerId` 指定提供商。服务端校验用户与模型配置，读取并解密 API Key 后转发。选择第三方模型时，发送给模型的对话和相关上下文会传到该提供商。

## 知识库

知识库使用 Ollama Embedding。默认推荐：

```bash
ollama pull nomic-embed-text
```

流程：

1. 在设置面板创建知识库
2. 上传文档
3. 系统解析、切片、生成 Embedding
4. 聊天时选择知识库，相关片段会注入本次请求

知识库片段和联网搜索结果只用于当前请求。

## 文件上传

聊天上传支持：

```text
txt, md, csv, doc, docx, pdf, xls, xlsx, pptx
```

图片会作为附件展示。非图片文档会先解析成文本，再随用户输入一起发送给模型；聊天历史只保存附件元信息，不保存完整解析文本。

## 常用命令

```bash
npm run dev       # 开发服务，端口 8080
npm run typecheck # TypeScript 检查
npm run build     # 生产构建
npm run test      # Node 测试
npm run verify    # typecheck + build + test
npm run fmt       # Prettier 格式化
```

## 项目结构

```text
src/
  lib/
    agent/             # Agent 工具、模型协议和调用流程
    chat/              # Ollama / OpenAI 兼容聊天逻辑
    client/            # 浏览器端 HTTP、文件解析工具
    components/        # 聊天、设置、布局组件
    server/            # 认证、数据库、Provider、知识库逻辑
    stores/            # Svelte stores
    utils/             # 通用工具
  routes/
    api/               # 服务端 API
    (app)/             # 登录后的应用页面
    login/ register/   # 登录注册页面
static/                # 静态资源
scripts/               # 测试和维护脚本
```

## 验证

提交前建议运行：

```bash
npm run verify
git diff --check
```

当前已知的正常提示：

- 未设置 `JWT_SECRET` 时，构建会输出默认 secret 警告

## 生产构建

```bash
npm run build
node build
```

构建产物位于 `build/`。启动后默认访问 [http://localhost:3000](http://localhost:3000)，也可通过 `PORT` 环境变量调整端口。如果把生产环境变量写在本地 `.env` 文件中，可用 `node --env-file=.env build` 启动。

## 本地生成文件

`build/`、`.svelte-kit/` 和 Vite 临时配置是构建或启动时生成的文件。新克隆项目后，可将下列规则写入 `.git/info/exclude`，让生成文件、本地忽略配置和环境变量文件只留在本机。

```gitignore
/build/
/.svelte-kit/
/node_modules/
/vite.config.ts.timestamp-*
/.gitignore
/.env
/.env.*
!/.env.example
```
