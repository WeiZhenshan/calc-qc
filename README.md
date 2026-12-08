# 卷烟差价计算器

面向手机的卷烟差价计算工具。录入批发价、市场价和数量后，实时计算总成本、市场价合计和利润差价。所有账号共用品牌库和标签，每个账号独立保存一份计算快照。

**[打开线上计算器](https://weizhenshan.github.io/calc-qc/)** · [本地启动](#本地启动) · [部署](#部署)

## 使用计算器

1. 注册并登录。按品规名称搜索或按厂家标签筛选，在明细中填写价格和数量。选中厂家标签时，页面汇总只计算该标签下的有效明细，其他标签的市场价保留。品规名称搜索只缩小明细列表，打印按当前列表输出。
2. 已填市场价的品规排在列表前面，和待填品规一起滚动、搜索、筛选和分页。「更多计算操作」中的「一键清除已填市场价」会清空所有明细的市场价，保留批发价和数量，并立即更新汇总。
3. 点「保存计算」保存当前草稿。下次登录同一账号时会恢复。更多操作中可以分享汇总、导出全部明细 CSV、打印或清空当前计算。

构建版支持 PWA 安装。通过 HTTPS 或本机回环地址访问并在线登录一次后，可用浏览器缓存离线计算。离线保存会先写入本机，恢复网络后点「连接并同步」。

### 角色与权限

新注册账号默认为商户。当前角色可在「用户中心」查看。

| 操作 | 商户 | 客户经理 | 管理员 |
| --- | :---: | :---: | :---: |
| 使用计算器、清除已填市场价、保存本人快照 | ✓ | ✓ | ✓ |
| 批量录入计算价格、添加品牌、维护共享品牌和标签 |  | ✓ | ✓ |
| 导出和恢复 JSON 备份、导入旧版本地数据 |  | ✓ | ✓ |
| 通过接口在本人快照中新增隐藏行 |  |  | ✓ |

账号注册后可在数据库中分配 `MERCHANT`、`ACCOUNT_MANAGER` 或 `ADMIN` 角色。以下以设置客户经理为例，将 `your_username` 替换为实际用户名。

```sql
UPDATE app_user SET account_role = 'ACCOUNT_MANAGER' WHERE username = 'your_username';
```

### 价格导入与品牌库

| 入口 | 支持的输入 | 保存位置 |
| --- | --- | --- |
| 计算器 → 批量导入 | 两列 `.xlsx`（品牌名、市场价），或逐行粘贴 `品牌名 市场价`、`品牌名 批发价 市场价` | 先填入个人草稿，点「保存计算」保存 |
| 品牌库 → 批量编辑 | 品牌价格文本，或两列市场价 `.xlsx` | 点「保存品牌库」更新共享目录 |
| 品牌库 → 初始化数据 | 包含「卷烟名称」「厂家简称」「批发指导价」的商品信息 `.xlsx` | 按品规增量更新共享批发价和厂家标签，保留已有市场价 |

品牌库的「数据备份」可导出共享品牌、标签和当前账号的计算。恢复 JSON 或导入旧版本地数据会替换共享品牌和标签，并恢复当前账号的计算快照。

## 本地启动

### Docker Compose

从仓库根目录执行 `cp -n .env.example .env`，填写 `.env` 中的 `DB_PASSWORD` 和 `MYSQL_ROOT_PASSWORD`，然后启动。

```bash
docker compose up --build -d
```

打开 [http://127.0.0.1:8080](http://127.0.0.1:8080)。可通过 `APP_PORT` 调整本机访问端口。MySQL 在 Compose 内部网络运行，数据保存在持久卷中。首次启动时，Flyway 创建业务表，并为全新安装初始化 355 个品规和 30 个厂家标签。

需要停止时执行 `docker compose stop`，下次启动可继续使用原有数据。

### 前后端分开开发

环境需要 JDK 17、Maven、Node.js 20.19 或以上的 20.x 版本（或 22.12 及以上版本），以及 MySQL 8.0。先[创建 `calc_qc` 数据库](docs/database/00-create-database.sql)，并为应用准备一个有该库读写及结构迁移权限的数据库账号。业务表由 Flyway 随后端启动创建和升级。

在第一个终端启动后端，以下命令均从仓库根目录执行。

```bash
export DB_USER=calc_qc
export DB_PASSWORD='替换为应用数据库账号的密码'
# MySQL 地址、端口或库名有变化时，按实际情况设置 DB_URL
# export DB_URL='jdbc:mysql://127.0.0.1:33306/calc_qc?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true'
mvn -f backend/pom.xml spring-boot:run
```

在第二个终端启动 Vite。

```bash
npm ci --prefix frontend
npm run dev --prefix frontend
```

开发入口默认为 [http://localhost:5173](http://localhost:5173)，`/api` 默认转发到 `http://127.0.0.1:8080`。改动后端 `PORT` 后，可用 `CALC_QC_API_TARGET` 指定对应的代理地址。

本机开发时，可以给后端进程同时设置 `CALC_QC_LOCAL_USERNAME_LOGIN=true` 和 `SERVER_ADDRESS=127.0.0.1`。启用后，输入已有用户名可打开原工作区，首次使用的用户名会自动创建商户账号。此模式允许本机访问者选择账号，请仅在自己使用的本机启用，并将 Vite 保持在本机监听。

### 智能助手

登录后从底部最左侧打开「智能助手」。输入 `@` 打开品牌库联想，继续输入文字或数字可筛选品规。可附上一份 XLSX、CSV 或 TXT。XLSX 读取首个工作表，CSV 和 TXT 使用 UTF-8。每份文件最多 2 MB，提取内容最多 10,000 字符。发送时，所选模型会收到近期对话和附件内容。

在发送按钮左侧可以查看当前模型并选择思考强度。DeepSeek V4.1 Flash 支持关闭、低、高和最高四档。页面会记住本次打开期间选择的档位。

每轮成功回复后，对话会保存到当前账号。点右上角的时钟图标可打开历史列表、继续对话或删除记录。点「新对话」可另开一段会话，之前的对话仍在历史列表里。模型每次最多收到同一对话最近四轮问答和本次消息。

点左侧的「＋」添加附件，点「发送」后附件会随消息提交。

点「＋」右侧的话筒开始录音，再点一次停止并转文字。每次最多录 60 秒，转写文字填入草稿，可修改后再发送。手机浏览器需要使用 HTTPS 才能打开麦克风，本机开发也可使用 `localhost`。

在服务端设置阿里云百炼的 `SPEECH_TO_TEXT_API_KEY` 启用语音转文字。默认模型是 `qwen-audio-3.0-asr-flash`。`sk-sp-` 开头的 Token Plan Key 使用套餐专用语音接口，其他百炼 Key 默认使用华北 2（北京）的 DashScope 接口。可通过 `SPEECH_TO_TEXT_URL` 指定完整的 DashScope HTTP 地址。Docker Compose 从 `.env` 传入配置，独立启动 Java 后端时在启动环境中提供变量。修改配置后重启 Java 后端。

助手可查品牌库、用程序计算差价、读取报价附件，或按要求读取本人的已保存计算。试算结果可回填到计算器草稿。要保存对话中录入的市场价，可以说「保存本次市场价」，核对品规和价格后点击回复里的保存按钮。保存仅更新本人计算记录中对应品规的市场价。

客户经理和管理员也可以说「把硬中华 400 元/条登记到共享品牌库」，或上传报价表并要求更新共享品牌库。核对清单后点击「登记到共享品牌库」，对应品规的共享市场价即会更新。

Pi Agent 使用 Node.js 22.19 或以上版本。Docker Compose 会启动内部 Agent 服务；在 `.env` 中填入 `DEEPSEEK_API_KEY` 后重新启动 Compose。分开开发时，从仓库根目录运行以下命令，并在启动 Agent 的终端设置 `DEEPSEEK_API_KEY`。

```bash
npm ci --prefix agent --ignore-scripts
npm start --prefix agent
```

Agent 默认只监听 `127.0.0.1:3010`，由 Spring Boot 的已登录接口访问。独立运行 JAR 时也可用 `CALC_QC_AGENT_URL` 调整 Agent 地址。模型密钥只配置给 Agent。没有密钥时，仍可使用模型选择、附件和品牌联想，发送会在所选模型配置后启用。

## 构建与验证

```bash
npm ci --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
mvn -B -f backend/pom.xml clean package
```

前端产物在 `frontend/dist/`。Maven 将其与 Spring Boot API 一起打包为 `backend/target/calc-qc-1.0.0.jar`。沿用前面的 `DB_*` 配置即可运行。

```bash
java -jar backend/target/calc-qc-1.0.0.jar
```

接口验收需要独立的空测试库和 `mysql` 命令行客户端。用该测试库启动上面构建的 JAR，再在另一个终端设置相同的 `DB_URL`、`DB_USER`、`DB_PASSWORD`，执行 `node scripts/smoke-test.mjs`。脚本会创建测试账号、变更角色并写入测试品牌和快照。默认访问 `http://127.0.0.1:8080`，可用 `TEST_BASE_URL` 指定应用地址。[CI](.github/workflows/ci.yml) 会在临时 MySQL 实例上运行此流程并上传 JAR。

## 部署

**独立部署。** 用 Docker Compose 或运行打包后的 JAR，Vue 页面和 `/api` 可通过同一地址访问。以 HTTPS 对外提供服务时，设置 `SESSION_COOKIE_SECURE=true`。

**GitHub Pages。** [发布工作流](.github/workflows/pages.yml) 会在 `main` 的 `frontend/`、`docs/data/` 或 Pages 工作流发生变更时发布静态前端，也可在 Actions 手动运行「Publish frontend to GitHub Pages」。登录、保存和同步由独立部署的 Spring Boot API 提供。

在仓库的 Actions 变量中设置 `VITE_API_BASE_URL` 为 HTTPS API 的完整前缀，例如 `https://api.example.com/api`，然后重新运行发布工作流。缺少有效的 HTTPS API 地址时，登录页会提示后端尚未接入。

API 入口需允许 Pages 的精确来源发起携带凭据的请求，并放行 CSRF 与 `X-Workspace-User` 请求头的 CORS 预检。跨站部署的会话 Cookie 需要 `SameSite=None; Secure`，并取决于浏览器的第三方 Cookie 策略。

## 代码与文档

| 路径 | 内容 |
| --- | --- |
| [`frontend/`](frontend/) | Vue 3、Vite、Vant，负责计算器、品牌库界面和离线工作区 |
| [`backend/`](backend/) | Spring Boot、Spring Security、MySQL，负责账号、共享目录与快照 |
| [`agent/`](agent/) | Pi Agent Core，负责智能助手对话及模型调用 |
| [Flyway 迁移](backend/src/main/resources/db/migration/) | 业务表结构、共享目录初始化和旧快照迁移 |
| [`deploy/`](deploy/) | 仓库保留的部署 JAR 和空库初始化 SQL |
| [架构](docs/architecture/README.md) · [接口](docs/api/README.md) · [数据库](docs/database/README.md) | 请求链路、会话协议和表结构 |
| [旧版浏览器数据迁移](docs/migration/README.md#迁移已有的浏览器数据) | 本地数据导出和 JSON 恢复方法 |
