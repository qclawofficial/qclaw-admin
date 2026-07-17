const express = require('express');
const bcrypt = require('bcryptjs');
const https = require('https');
const fs = require('fs');
const path = require('path');

// 启动时用环境变量初始化 config.json（Render / 生产环境）
require('./init_config');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ==================== GitHub API ====================
function ghApi(path, opts = {}) {
    return new Promise((resolve, reject) => {
        const req = https.get({
            hostname: 'api.github.com',
            path: path,
            headers: {
                'Authorization': 'token ' + config.github.token,
                'User-Agent': 'QClaw-Admin/1.0',
                'Accept': 'application/vnd.github.v3+json'
            }
        }, res => {
            const bufs = [];
            res.on('data', c => bufs.push(c));
            res.on('end', () => {
                const body = Buffer.concat(bufs);
                try { resolve({ s: res.statusCode, d: JSON.parse(body.toString()) }); }
                catch { resolve({ s: res.statusCode, d: body.toString() }); }
            });
        });
        req.on('error', reject);
        req.setTimeout(15000, () => { req.destroy(); reject(new Error('timeout')); });
    });
}

async function loadClaims() {
    try {
        const filesR = await ghApi(`/repos/${config.github.owner}/${config.github.repo}/contents/${config.github.claimsDir}?ref=main`);
        if (filesR.s !== 200 || !Array.isArray(filesR.d)) return [];

        const claims = [];
        for (const f of filesR.d) {
            if (!f.name.endsWith('.json') || f.name === 'README.json') continue;
            const r = await ghApi(`/repos/${config.github.owner}/${config.github.repo}/contents/${config.github.claimsDir}/${f.name}?ref=main`);
            if (r.s === 200) {
                try {
                    claims.push(JSON.parse(Buffer.from(r.d.content, 'base64').toString()));
                } catch {}
            }
        }
        console.log(`[${new Date().toLocaleTimeString()}] Loaded ${claims.length} claims`);
        return claims;
    } catch (e) {
        console.error('Load claims error:', e.message);
        return inMemoryClaims;
    }
}

// ==================== 数据处理 ====================
let inMemoryClaims = [];
let lastRefresh = null;

function calcStats(claims) {
    const claimedSet = new Set(claims.map(c => c.addr));

    // 每个地址的邀请统计
    const stats = {};
    for (const c of claims) {
        stats[c.addr] = { ...c, direct: 0, all: 0, downSet: [] };
    }
    for (const c of claims) {
        if (c.ref && c.ref !== '无' && claimedSet.has(c.ref)) {
            if (stats[c.ref]) {
                stats[c.ref].direct++;
                stats[c.ref].downSet.push(c.addr);
            }
        }
    }
    // 递归计算全层
    for (const addr of Object.keys(stats)) {
        const allSet = new Set();
        function down(a) {
            for (const d of (stats[a]?.downSet || [])) {
                if (!allSet.has(d)) { allSet.add(d); down(d); }
            }
        }
        down(addr);
        stats[addr].all = allSet.size;
    }
    return stats;
}

function getUpstream(claims, addr, claimedSet) {
    // 向上追溯邀请链
    const chain = [];
    let ref = claims.find(c => c.addr === addr)?.ref;
    while (ref && ref !== '无' && claimedSet.has(ref)) {
        chain.unshift(ref);
        ref = claims.find(c => c.addr === ref)?.ref;
    }
    return chain;
}

// ==================== 认证 ====================
const sessions = new Map();
const SESSION_TTL = 24 * 60 * 60 * 1000; // 24小时

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: '缺少参数' });
    if (username !== config.admin.username) return res.status(401).json({ error: '用户名或密码错误' });

    const ok = await bcrypt.compare(password, config.admin.password);
    if (!ok) return res.status(401).json({ error: '用户名或密码错误' });

    const sessionId = require('crypto').randomUUID();
    sessions.set(sessionId, { ts: Date.now() });
    res.json({ ok: true, token: sessionId });
});

app.post('/api/logout', (req, res) => {
    const token = req.headers['authorization']?.replace('Bearer ', '');
    if (token) sessions.delete(token);
    res.json({ ok: true });
});

function auth(req, res, next) {
    const token = req.headers['authorization']?.replace('Bearer ', '');
    if (!token || !sessions.has(token)) return res.status(401).json({ error: '未登录' });
    const s = sessions.get(token);
    if (Date.now() - s.ts > SESSION_TTL) { sessions.delete(token); return res.status(401).json({ error: '登录已过期' }); }
    s.ts = Date.now();
    next();
}

// ==================== API ====================

// 摘要统计
app.get('/api/stats', auth, (req, res) => {
    const claims = inMemoryClaims;
    const claimedSet = new Set(claims.map(c => c.addr));
    const stats = calcStats(claims);

    // 按邀请数排序
    const top = Object.values(stats).sort((a, b) => b.all - a.all).slice(0, 10);

    res.json({
        totalUsers: claims.length,
        totalInvites: claims.filter(c => c.ref && c.ref !== '无' && claimedSet.has(c.ref)).length,
        claimedSet: claimedSet.size,
        lastRefresh: lastRefresh,
        topInviters: top.map(s => ({
            addr: s.addr,
            direct: s.direct,
            all: s.all
        }))
    });
});

// 用户列表（分页 + 搜索）
app.get('/api/claims', auth, (req, res) => {
    const { page = 1, limit = 50, search = '', sort = 'time', order = 'desc' } = req.query;
    const claimedSet = new Set(inMemoryClaims.map(c => c.addr));
    const stats = calcStats(inMemoryClaims);

    let list = inMemoryClaims.map(c => ({
        addr: c.addr,
        ref: c.ref || null,
        time: c.time,
        direct: stats[c.addr]?.direct || 0,
        all: stats[c.addr]?.all || 0,
        claimed: claimedSet.has(c.addr)
    }));

    if (search) {
        const q = search.toLowerCase();
        list = list.filter(c => c.addr.toLowerCase().includes(q) || (c.ref && c.ref.toLowerCase().includes(q)));
    }

    // 排序
    list.sort((a, b) => {
        let va = a[sort], vb = b[sort];
        if (sort === 'time') { va = new Date(va); vb = new Date(vb); }
        if (va < vb) return order === 'asc' ? -1 : 1;
        if (va > vb) return order === 'asc' ? 1 : -1;
        return 0;
    });

    const total = list.length;
    const start = (parseInt(page) - 1) * parseInt(limit);
    res.json({
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit)),
        list: list.slice(start, start + parseInt(limit))
    });
});

// 单个用户详情（含完整邀请树）
app.get('/api/user/:addr', auth, (req, res) => {
    const { addr } = req.params;
    const claimedSet = new Set(inMemoryClaims.map(c => c.addr));
    const stats = calcStats(inMemoryClaims);

    const user = inMemoryClaims.find(c => c.addr === addr);
    if (!user) return res.status(404).json({ error: '用户不存在' });

    // 上游链（谁邀请了我）
    const upstream = getUpstream(inMemoryClaims, addr, claimedSet);

    // 下游树（我邀请了谁，递归）
    function buildTree(a, depth = 0) {
        if (depth > 10) return [];
        return stats[a]?.downSet.map(d => ({
            addr: d,
            time: inMemoryClaims.find(c => c.addr === d)?.time,
            children: buildTree(d, depth + 1)
        })) || [];
    }
    const downstream = buildTree(addr);

    res.json({
        addr: user.addr,
        ref: user.ref || null,
        time: user.time,
        direct: stats[addr]?.direct || 0,
        all: stats[addr]?.all || 0,
        upstream,
        downstream
    });
});

// 手动刷新数据
app.post('/api/refresh', auth, async (req, res) => {
    console.log('Manual refresh triggered');
    inMemoryClaims = await loadClaims();
    lastRefresh = new Date().toISOString();
    res.json({ ok: true, count: inMemoryClaims.length, refreshedAt: lastRefresh });
});

// ==================== 启动 ====================
async function init() {
    console.log('Loading claims from GitHub...');
    inMemoryClaims = await loadClaims();
    lastRefresh = new Date().toISOString();

    // 每5分钟自动刷新
    setInterval(async () => {
        console.log('Auto refresh...');
        inMemoryClaims = await loadClaims();
        lastRefresh = new Date().toISOString();
    }, 5 * 60 * 1000);

    app.listen(config.server.port, () => {
        console.log(`\n✅ QClaw Admin Panel running at http://localhost:${config.server.port}`);
        console.log(`   Default login: admin / admin123`);
        console.log(`   Data: ${inMemoryClaims.length} claims loaded\n`);
    });
}

init();
