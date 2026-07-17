# QClaw Admin Panel

后台管理面板，读取 GitHub `claims/` 目录，展示领取数据和邀请关系。

## 部署到 Render（免费）

### 方式一：Blueprints（一键部署）

1. Fork 本仓库到你的 GitHub
2. 登录 [Render](https://render.com) → **Blueprints** → **New Blueprint Instance**
3. 填入仓库地址，选择 `render.yaml`，点击 **Apply**
4. 填写环境变量：
   - `GITHUB_TOKEN` — GitHub Personal Access Token（需要有 `repo` 权限）
   - `GITHUB_OWNER` — 仓库所属（默认 `qclawofficial`）
   - `GITHUB_REPO` — 仓库名（默认 `qclaw`）
   - `GITHUB_CLAIMS_DIR` — claims 目录（默认 `claims`）
   - `ADMIN_PASSWORD` — 登录密码（默认 `admin123`）
5. 点击 **Create Blueprint Resource**，等待部署完成

### 方式二：手动部署

```bash
# 克隆仓库
git clone https://github.com/qclawofficial/qclaw-admin.git
cd qclaw-admin

# 安装依赖
npm install

# 本地运行
npm start
```

## 访问

部署完成后 Render 会提供公网地址，例如：
`https://qclaw-admin.onrender.com`

登录：`admin` / `admin123`

## 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `PORT` | 监听端口 | `10000`（Render 自动设置） |
| `GITHUB_TOKEN` | GitHub PAT | 必填 |
| `GITHUB_OWNER` | 仓库所有者 | `qclawofficial` |
| `GITHUB_REPO` | 仓库名 | `qclaw` |
| `GITHUB_CLAIMS_DIR` | claims 目录 | `claims` |
| `ADMIN_PASSWORD` | 管理员密码 | `admin123` |
| `SESSION_SECRET` | Session 加密密钥 | 自动生成 |

## 数据来源

从 GitHub 仓库的 `claims/` 目录读取 `.json` 文件，每 5 分钟自动刷新。
