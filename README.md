# Nautilus Web UI

基于 [**NautilusTrader**](https://github.com/nautechsystems/nautilus_trader) 的 Web 控制台：策略管理、回测、适配器（含 Binance 现货/合约等）、风控与监控等。前端使用 **React + Vite + i18n（中/英）**，后端为 **FastAPI** 与 Nautilus 回测引擎集成。

> **English (short):** A bilingual (Chinese/English) web dashboard for NautilusTrader—strategies, backtests, exchange adapters, and admin tools. **Do not commit `.env` files or API keys**; copy `.env.example` locally only.

---

## 目录结构

| 路径 | 说明 |
|------|------|
| `frontend/` | React 前端（Vite、`react-i18next`、Tailwind 风格 UI） |
| `backend/` | FastAPI、`nautilus_core` 回测与策略注册、SQLite 持久化等 |
| `e2e/` | Playwright 端到端测试（可选） |
| `.env.example` | 根目录环境变量模板（**不含密钥**） |
| `backend/.env.example` | 后端专用变量说明（Binance 环境、CORS 等） |
| `frontend/.env.example` | 前端 `VITE_*` 指向的 API 地址模板 |

---

## 国际化（汉化）说明

本项目对界面做了 **中英文双语** 支持，与语言切换器联动：

- **主应用文案**：`frontend/src/i18n/locales/en.json`、`zh.json`。
- **交易面板 / 管理后台子页面**：`subpages-en.json`、`subpages-zh.json`，在 `frontend/src/i18n/index.ts` 中合并进命名空间（如 `sub.*`），各子页使用 `useTranslation`。
- **策略类型等**：在策略页下拉与 `strategies.type_*` 键中维护中英文标签。

切换语言后，已接入 i18n 的页面会随当前语言刷新文案；新增页面时请同步增加 en/zh 键值，避免硬编码中文或英文散落在 JSX 中。

---

## 功能概览

- **策略**：多类内置策略模板（SMA、RSI、MACD、布林带、EMA+ATR、随机指标、唐奇安、CCI、Keltner、DMI+EMA 等）；创建/启停状态与 SQLite 持久化。
- **回测**：演示（合成数据）、真实数据窗口（Parquet 目录或 Binance 公开 K 线回填）、部分参数扫描；结果写入后端状态供业绩汇总展示。
- **适配器**：Binance / Bybit 等连接与配置（密钥在本地 `.env` 或 UI 中填写，**勿提交仓库**）。
- **管理后台**：用户、订单、仓位、风险、行情、性能、告警、数据库与 API 配置等子模块（与主站一致的 i18n 壳层与文案）。

---

## 环境要求

- **Python** 3.11+（与 `nautilus_trader`  wheel 匹配；当前开发环境可为 3.14，请以你本机为准）
- **Node.js** 18+（推荐 LTS）
- 可选：**Parquet** 数据目录用于本地真实数据回测（未配置时部分品种可走公开行情回填）

---

## 本地开发（简要）

### 1. 后端

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
# 编辑 .env：SECRET_KEY、ADMIN_PASSWORD、CORS、Binance 环境等（勿入库）
uvicorn nautilus_trader_api:app --reload --port 8000
```

### 2. 前端

```bash
cd frontend
npm install
copy .env.example .env
# 按需修改 VITE_NAUTILUS_API_URL 等
npm run dev
```

根目录另有合并后的 `.env.example`，部署时按文档将前后端变量对齐即可。

### 3. 测试（后端）

```bash
cd backend
python -m pytest tests/ -q
```

---

## 安全与隐私（上传 GitHub 前必读）

1. **永远不要**将下列内容提交到公开仓库：  
   `backend/.env`、`frontend/.env`、任何含 **API Key / Secret / JWT SECRET / 数据库口令** 的文件。  
2. 仓库中的 **`.gitignore`** 已忽略 `.env`、`*.pem`、`frontend/dist/`、本地数据库与 Parquet 等；若你曾误提交过密钥，请在旋转（作废）密钥后，再使用 `git filter-repo` 等工具从历史中清除（仅删除提交不够）。  
3. 仅提交 **`.env.example`** 作为占位说明；合作者各自本地复制为 `.env` 并填写。  
4. Binance **模拟盘 / 测试网** 与主网密钥同样视为敏感信息，处理方式相同。

---

## 许可证与致谢

- 若子目录未另行声明，请遵循项目内已有 `LICENSE` 或上游约定。  
- 交易与回测能力依赖 **NautilusTrader** 及交易所 API；使用实盘前请自行评估风险。

---

## 推送到 GitHub（由你在本机完成）

在已登录 GitHub 的机器上（替换为你的仓库地址与主分支名）：

```bash
cd nautilus-web-ui
git init
git branch -M main
git remote add origin https://github.com/<你的用户名>/<你的仓库名>.git
git add -A
git status   # 确认没有 .env、node_modules、.venv
git commit -m "Initial commit: Nautilus Web UI with zh/en i18n"
git push -u origin main
```

若 GitHub 上创建仓库时勾选了「添加 README」，首次推送可能需要：

```bash
git pull origin main --rebase
git push -u origin main
```

使用 **SSH** 时，将 `origin` 改为 `git@github.com:<用户名>/<仓库名>.git` 即可。

---

## 常见问题

**Q：回测用的是什么标的？**  
A：由该策略在数据库/配置里保存的 `instrument_id` 与 `bar_type` 决定，与是否连接 Binance 模拟盘无直接绑定；详见后端 `nautilus_core.run_backtest` 中的解析逻辑。

**Q：点了「启动策略」就会实盘自动跑吗？**  
A：当前架构里「启动」主要更新策略状态；实盘下单依赖适配器连接与订单 API 等路径，请以实际代码与文档为准。

如有问题，欢迎通过 Issue 讨论（请勿在 Issue 中粘贴真实密钥）。
