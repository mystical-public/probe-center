// API 基础路径：本地直连后端时为空，通过 Nginx 反代时跟随当前域名。
function resolveApiBase() {
    const configured = window.PROBE_CENTER_API_BASE;
    if (typeof configured === 'string' && configured.trim()) {
        return configured.trim().replace(/\/+$/, '');
    }
    if (location.port === '8081' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        return '';
    }
    return `${location.origin}/api/probe`;
}

const API = resolveApiBase();
let currentUser = null;
let authMode = 'login';
let curSvcId = null;
let allApiGroups = [];
let globalTestUser = null;
let globalTestUsers = [];
let cachedBaseParams = [];
let allServices = [];
let apiImportMode = 'manual';
let apiImportFormat = 'probe';
let apiImportProgressTimer = null;
let aiConversation = [];
let aiConversationLoaded = {};
let currentAIContext = 'general';
let aiConfigState = null;
let aiConfigList = [];
let aiConfigSelectedId = 0;
let aiChatRecords = [];
let aiThinkingStartedAt = 0;
let aiThinkingTimer = null;
let aiOutputAnimation = null;
let aiOutputFrameId = 0;
let cloudProjectId = null;
let cloudProjectStatus = null;
let cloudCodeTreeCache = {};
let cloudCodeExpandedPaths = new Set();
let cloudCodeSelectedFilePath = '';
const AI_OUTPUT_CHARS_PER_SECOND = 50;
const apiImportModeConfig = {
    server: {
        title: '服务端直连',
        tip: '服务器能直接访问 probe-api JSON 地址时使用。填入 URL 后，Probe Center 会在服务端拉取并导入。'
    },
    web: {
        title: '浏览器中转',
        tip: '只有当前浏览器能访问 probe-api JSON 地址时使用。浏览器先拉取内容，再把 JSON 传给服务端导入。'
    },
    manual: {
        title: '手动粘贴',
        tip: '已经拿到 probe-api JSON 内容时使用。支持直接粘贴，或选择本地 JSON 文件导入。'
    }
};

// HTML 转义，防止 XSS
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// 全局当前服务
let globalService = null;
let currentServiceDbConnections = [];

function normalizeServiceEnvironments(service) {
    if (!service || !Array.isArray(service.environments)) return [];
    return service.environments
        .map(item => ({
            name: String(item && item.name || '').trim(),
            baseUrl: String(item && item.baseUrl || '').trim()
        }))
        .filter(item => item.name && item.baseUrl);
}

function getServiceById(serviceId) {
    return (allServices || []).find(s => s.id == serviceId) || null;
}

function normalizeApiImportFormat(format) {
    return format === 'swagger' ? 'swagger' : 'probe';
}

function getCurrentServiceDocURL(format = apiImportFormat) {
    const svc = getServiceById(curSvcId);
    if (!svc) return '';
    if (normalizeApiImportFormat(format) === 'swagger' && typeof svc.swaggerBaseUrl === 'string' && svc.swaggerBaseUrl.trim()) {
        return svc.swaggerBaseUrl.trim();
    }
    return typeof svc.baseUrl === 'string' ? svc.baseUrl.trim() : '';
}

function getCurrentEnvironmentName() {
    return localStorage.getItem('globalEnvironmentName') || '';
}

function getServiceRuntimeBaseUrl(service, environmentName) {
    if (!service) return '';
    const envs = normalizeServiceEnvironments(service);
    const preferred = String(environmentName || '').trim();
    if (preferred) {
        const match = envs.find(item => item.name.toLowerCase() === preferred.toLowerCase());
        if (match) return match.baseUrl;
    }
    if (envs.length > 0) return envs[0].baseUrl;
    return service.testBaseUrl || service.baseUrl || '';
}

function getGlobalRuntimeBaseUrl() {
    return getServiceRuntimeBaseUrl(globalService, getCurrentEnvironmentName());
}

function formatServiceEnvironmentSummary(service) {
    const envs = normalizeServiceEnvironments(service);
    if (!envs.length) return service.testBaseUrl || '未配置';
    return envs.map(item => `${item.name}: ${item.baseUrl}`).join('<br>');
}

function syncRuntimeEnvironmentSelection() {
    if (typeof refreshTestRuntimeEnvironment === 'function') refreshTestRuntimeEnvironment();
    if (typeof refreshExplorerRuntimeEnvironment === 'function') refreshExplorerRuntimeEnvironment();
    if (typeof refreshFlowRuntimeEnvironment === 'function') refreshFlowRuntimeEnvironment();
}

function onGlobalSvcChange() {
    const sel = document.getElementById('globalSvcSelect');
    const id = sel.value;
    if (!id) {
        globalService = null;
        loadGlobalEnvSelect();
        loadGlobalTestUserSelect();
        syncRuntimeEnvironmentSelection();
        return;
    }
    globalService = getServiceById(id);
    // 保存到 localStorage
    localStorage.setItem('globalServiceId', id);
    loadGlobalEnvSelect();
    loadGlobalTestUserSelect();
    syncRuntimeEnvironmentSelection();
}

function onGlobalEnvChange() {
    const sel = document.getElementById('globalEnvSelect');
    const envName = sel ? sel.value : '';
    if (envName) localStorage.setItem('globalEnvironmentName', envName);
    else localStorage.removeItem('globalEnvironmentName');
    syncRuntimeEnvironmentSelection();
}

function onGlobalTestUserChange() {
    const sel = document.getElementById('globalTestUserSelect');
    const id = sel.value;
    if (!id) {
        globalTestUser = null;
        localStorage.removeItem('globalTestUserId');
    } else {
        globalTestUser = globalTestUsers.find(u => u.id == id) || null;
        localStorage.setItem('globalTestUserId', id);
    }
    if (typeof updateGlobalTestUserDisplay === 'function') updateGlobalTestUserDisplay();
    if (typeof fillTestUserParams === 'function') fillTestUserParams();
}

async function loadGlobalTestUserSelect() {
    const sel = document.getElementById('globalTestUserSelect');
    if (!sel) return;
    if (!globalService) {
        sel.innerHTML = '<option value="">不使用</option>';
        globalTestUser = null;
        globalTestUsers = [];
        return;
    }
    globalTestUsers = await api('GET', `/test-users?serviceId=${globalService.id}`) || [];
    sel.innerHTML = '<option value="">不使用</option>' +
        globalTestUsers.map(u => `<option value="${u.id}">${u.name}</option>`).join('');
    const savedId = localStorage.getItem('globalTestUserId');
    if (savedId) {
        sel.value = savedId;
        onGlobalTestUserChange();
    }
}

async function loadGlobalSvcSelect() {
    allServices = await api('GET', '/services') || [];
    const sel = document.getElementById('globalSvcSelect');
    if (!sel) return;
    sel.innerHTML = '<option value="">请选择服务</option>' +
        allServices.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
    // 恢复上次选择
    const savedId = localStorage.getItem('globalServiceId');
    if (savedId) {
        sel.value = savedId;
        onGlobalSvcChange();
    } else {
        loadGlobalEnvSelect();
    }
}

function loadGlobalEnvSelect() {
    const sel = document.getElementById('globalEnvSelect');
    if (!sel) return;
    const envs = normalizeServiceEnvironments(globalService);
    const savedEnv = getCurrentEnvironmentName();
    sel.innerHTML = '<option value="">默认</option>' +
        envs.map(item => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`).join('');
    if (savedEnv && envs.some(item => item.name === savedEnv)) {
        sel.value = savedEnv;
    } else {
        sel.value = '';
    }
}

// 加载组件
async function loadComponent(id, path) {
    const response = await fetch(path);
    const html = await response.text();
    document.getElementById(id).innerHTML = html;
}

// 初始化应用
function authToken() {
    return localStorage.getItem('probeAuthToken') || '';
}

function appAuthHeaders() {
    const token = authToken();
    return token ? {'X-Probe-Token': token} : {};
}

function toggleAuthMode() {
    authMode = authMode === 'login' ? 'register' : 'login';
    document.getElementById('authTitle').textContent = authMode === 'login' ? '登录工作台' : '创建账号';
    document.getElementById('authSubtitle').textContent = authMode === 'login' ? '登录后访问被授权的项目与工具。' : '注册完成后，请等待管理员分配项目。';
    document.querySelector('.auth-submit').textContent = authMode === 'login' ? '继续' : '注册并登录';
    document.querySelector('.auth-switch').textContent = authMode === 'login' ? '没有账号？注册' : '已有账号？登录';
    document.getElementById('authError').textContent = '';
}

async function submitAuth(event) {
    event.preventDefault();
    const errorEl = document.getElementById('authError');
    errorEl.textContent = '';
    try {
        const response = await fetch(API + `/auth/${authMode}`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            credentials: 'same-origin',
            body: JSON.stringify({
                username: document.getElementById('authUsername').value.trim(),
                password: document.getElementById('authPassword').value
            })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || '操作失败');
        localStorage.setItem('probeAuthToken', result.token);
        currentUser = result.user;
        document.getElementById('authScreen').classList.add('hidden');
        await initWorkspace();
    } catch (err) {
        errorEl.textContent = err.message;
    }
}

async function restoreSession() {
    if (!authToken()) return false;
    try {
        const response = await fetch(API + '/auth/me', {
            headers: appAuthHeaders(),
            credentials: 'same-origin'
        });
        if (!response.ok) return false;
        currentUser = await response.json();
        return true;
    } catch (err) {
        return false;
    }
}

async function logout() {
    try { await api('POST', '/auth/logout'); } catch (err) {}
    localStorage.removeItem('probeAuthToken');
    location.reload();
}

async function initApp() {
    if (!await restoreSession()) {
        localStorage.removeItem('probeAuthToken');
        document.getElementById('authScreen').classList.remove('hidden');
        return;
    }
    document.getElementById('authScreen').classList.add('hidden');
    await initWorkspace();
}

async function initWorkspace() {
    if (document.getElementById('main-content').children.length) return;
    // 加载所有组件
    await loadComponent('header', 'components/header.html');
    await loadComponent('sidebar', 'components/sidebar.html');
    await loadComponent('footer', 'components/footer.html');

    // 加载页面
    const mainContent = document.getElementById('main-content');
    const servicesPage = await fetch('pages/services.html').then(r => r.text());
    const apisPage = await fetch('pages/apis.html').then(r => r.text());
    const apiExplorerPage = await fetch('pages/api-explorer.html').then(r => r.text());
    const testServicesPage = await fetch('pages/test-services.html').then(r => r.text());
    const testDetailPage = await fetch('pages/test-detail.html').then(r => r.text());
    const testUsersPage = await fetch('pages/test-users.html').then(r => r.text());
    const loadTestsPage = await fetch('pages/load-tests.html').then(r => r.text());
    const agentTracePage = await fetch('pages/agent-trace.html').then(r => r.text());
    const testFlowPage = await fetch('pages/test-flow.html').then(r => r.text());
    const signAlgosPage = await fetch('pages/sign-algos.html').then(r => r.text());
    const aiPage = await fetch('pages/ai.html').then(r => r.text());
    const backendAnalysisPage = await fetch('pages/backend-analysis.html').then(r => r.text());
    const adminUsersPage = await fetch('pages/admin-users.html').then(r => r.text());
    mainContent.innerHTML = servicesPage + adminUsersPage + apisPage + apiExplorerPage + aiPage + backendAnalysisPage + testServicesPage + testDetailPage + testUsersPage + loadTestsPage + agentTracePage + testFlowPage + signAlgosPage;

    document.querySelectorAll('[onclick="saveAsTestCase()"]').forEach((el) => el.remove());
    initProbeRequestModeControls();
    applyPermissionUI();

    // 绑定导航事件
    document.querySelectorAll('.menu-item').forEach(item => {
        item.addEventListener('click', function() {
            const page = this.getAttribute('data-page');
            navigate(page, this);
        });
    });

    // 恢复折叠状态
    restoreGroupStates();

    // 加载全局服务选择器
    await loadGlobalSvcSelect();

    // 加载初始数据
    const initialPage = getInitialPage();
    navigate(initialPage, document.querySelector(`.menu-item[data-page="${initialPage}"]`), true);
}

function applyPermissionUI() {
    const isAdmin = currentUser && currentUser.role === 'admin';
    document.querySelectorAll('[data-admin-only]').forEach(el => {
        el.style.display = isAdmin ? '' : 'none';
    });
    const username = document.getElementById('currentUsername');
    const role = document.getElementById('currentUserRole');
    if (username) username.textContent = currentUser ? currentUser.username : '';
    if (role) role.textContent = isAdmin ? '管理员' : '成员';
}

// 切换菜单组折叠状态
function toggleGroup(header) {
    const items = header.nextElementSibling;
    const isCollapsed = items.classList.contains('collapsed');

    if (isCollapsed) {
        items.classList.remove('collapsed');
        header.classList.remove('collapsed');
    } else {
        items.classList.add('collapsed');
        header.classList.add('collapsed');
    }

    // 保存状态到 localStorage
    saveGroupStates();
}

// 保存折叠状态
function saveGroupStates() {
    const states = {};
    document.querySelectorAll('.menu-group').forEach((group, index) => {
        const header = group.querySelector('.menu-group-header');
        states[index] = header.classList.contains('collapsed');
    });
    localStorage.setItem('menuGroupStates', JSON.stringify(states));
}

// 恢复折叠状态
function restoreGroupStates() {
    const states = JSON.parse(localStorage.getItem('menuGroupStates') || '{}');
    document.querySelectorAll('.menu-group').forEach((group, index) => {
        if (states[index]) {
            const header = group.querySelector('.menu-group-header');
            const items = group.querySelector('.menu-items');
            header.classList.add('collapsed');
            items.classList.add('collapsed');
        }
    });
}

// Toast 提示
function toast(msg, ok, durationMs) {
    const d = document.createElement('div');
    d.className = 'toast ' + (ok ? 'toast-ok' : 'toast-err');
    d.textContent = msg;
    document.body.appendChild(d);
    requestAnimationFrame(() => d.classList.add('show'));
    setTimeout(() => {
        d.classList.remove('show');
        setTimeout(() => d.remove(), 300);
    }, typeof durationMs === 'number' && durationMs >= 0 ? durationMs : 2500);
}

// API 请求封装
async function api(method, path, body) {
    const opt = {
        method,
        credentials: 'same-origin',
        headers: {
            'Content-Type': 'application/json'
        }
    };
    const token = authToken();
    if (token) {
        opt.headers['X-Probe-Token'] = token;
    }
    if (body) opt.body = JSON.stringify(body);
    try {
        const r = await fetch(API + path, opt);
        if (r.status === 401) {
            localStorage.removeItem('probeAuthToken');
            document.getElementById('authScreen')?.classList.remove('hidden');
            throw new Error('登录已失效，请重新登录');
        }
        if (!r.ok) {
            const errText = await r.text().catch(() => '请求失败');
            let errMsg = `HTTP ${r.status}`;
            let errPayload = null;
            try {
                const errJson = JSON.parse(errText);
                errPayload = errJson;
                errMsg = errJson.error || errMsg;
            } catch (e) {}
            const error = new Error(errMsg);
            error.status = r.status;
            error.payload = errPayload;
            error.details = errPayload && errPayload.details;
            error.code = errPayload && errPayload.code;
            throw error;
        }
        return r.json();
    } catch (err) {
        if (err.name !== 'AbortError') {
            console.error('[API Error]', method, path, err.message);
            toast('请求失败: ' + err.message, false);
        }
        throw err;
    }
}

const PROBE_REQUEST_MODE_KEY = 'probeRequestMode';
const PROBE_CURRENT_PAGE_KEY = 'probeCurrentPage';
const AI_CONVERSATION_STORAGE_KEY = 'aiConversation';
const CLOUD_PROJECT_STORAGE_KEY = 'cloudProjectServiceId';

function getPageFromHash() {
    const hash = (location.hash || '').replace(/^#\/?/, '').trim();
    return hash || '';
}

function getInitialPage() {
    const preferred = getPageFromHash() || localStorage.getItem(PROBE_CURRENT_PAGE_KEY) || 'services';
    return document.getElementById('page-' + preferred) ? preferred : 'services';
}

function getProbeRequestMode() {
    const mode = localStorage.getItem(PROBE_REQUEST_MODE_KEY) || 'server';
    return mode === 'web' ? 'web' : 'server';
}

function setProbeRequestMode(mode) {
    localStorage.setItem(PROBE_REQUEST_MODE_KEY, mode === 'web' ? 'web' : 'server');
    document.querySelectorAll('.probe-request-mode').forEach(sel => {
        sel.value = getProbeRequestMode();
    });
    document.querySelectorAll('[data-probe-request-mode-button]').forEach(btn => {
        const active = btn.getAttribute('data-probe-request-mode-button') === getProbeRequestMode();
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function initProbeRequestModeControls() {
    setProbeRequestMode(getProbeRequestMode());
}

async function executeProbeTest(testData) {
    if (getProbeRequestMode() !== 'web') {
        return api('POST', '/test/execute', testData);
    }

    const prepared = await api('POST', '/test/prepare', testData);
    if (prepared.error || !prepared.request) {
        return prepared;
    }

    const request = prepared.request;
    const headers = request.headers || {};
    const method = (request.method || 'GET').toUpperCase();
    const fetchOptions = {
        method,
        headers,
        credentials: 'same-origin'
    };
    if (method !== 'GET' && method !== 'HEAD' && request.body) {
        fetchOptions.body = request.body;
    }

    const start = performance.now();
    let completePayload = {
        execution: prepared.execution || {},
        assertions: testData.assertions || '',
        statusCode: 0,
        responseData: '',
        duration: 0,
        error: ''
    };

    try {
        const resp = await fetch(request.url, fetchOptions);
        completePayload.duration = Math.round(performance.now() - start);
        completePayload.statusCode = resp.status;
        completePayload.responseData = await resp.text();
    } catch (err) {
        completePayload.duration = Math.round(performance.now() - start);
        completePayload.error = err.message || String(err);
    }

    return api('POST', '/test/complete', completePayload);
}

// 页面导航
function navigate(page, el, skipHistory) {
    if (!document.getElementById('page-' + page)) {
        page = 'services';
    }
    localStorage.setItem(PROBE_CURRENT_PAGE_KEY, page);
    if (!skipHistory && location.hash !== '#' + page) {
        history.replaceState(null, '', '#' + page);
    }
    document.querySelectorAll('.menu-item').forEach(m => m.classList.remove('active'));
    const menuItem = el || document.querySelector(`.menu-item[data-page="${page}"]`);
    if (menuItem) menuItem.classList.add('active');
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const pageEl = document.getElementById('page-' + page);
    if (pageEl) pageEl.classList.add('active');

    if (page === 'services') loadServices();
    if (page === 'admin-users') loadAdminUsers();
    if (page === 'apis') {
        if (globalService) autoSelectSvc('apiSvcSelect', globalService.id, onApiSvcChange);
        else loadSvcOptions('apiSvcSelect');
    }
    if (page === 'api-explorer') {
        if (globalService) autoSelectSvc('explorerSvcSelect', globalService.id, onExplorerSvcChange);
        else loadSvcOptions('explorerSvcSelect');
    }
    if (page === 'ai-project' || page === 'ai-chat' || page === 'ai-settings') {
        initAIPage();
    }
    if (page === 'backend-analysis' && typeof initBackendAnalysisPage === 'function') {
        initBackendAnalysisPage();
    }
    if (page === 'test-services') loadTestServices();
    if (page === 'test-users') {
        if (globalService) autoSelectSvc('tuSvcSelect', globalService.id, loadTestUsers);
        else loadSvcOptions('tuSvcSelect');
    }
    if (page === 'load-tests') {
        if (globalService) autoSelectSvc('ltSvcSelect', globalService.id, loadLoadTests);
        else loadSvcOptions('ltSvcSelect');
    }
    if (page === 'agent-trace') {
        loadAgentTracePage();
    }
    if (page === 'test-flow') {
        initFlow();
    }
    if (page === 'sign-algos') {
        loadSignAlgos();
    }
}

// 自动选中指定服务并触发回调
async function autoSelectSvc(selectId, svcId, callback) {
    await loadSvcOptions(selectId);
    const sel = document.getElementById(selectId);
    if (sel) {
        sel.value = svcId;
        if (callback) callback();
    }
}

// ========== 服务管理 ==========
async function loadServices() {
    const list = await api('GET', '/services');
    allServices = list || [];
    const tb = document.getElementById('svcList');
    document.getElementById('svcStats').innerHTML = `<div class="stat-card"><div class="stat-label">服务总数</div><div class="stat-value">${list ? list.length : 0}</div></div>`;

    if (!list || !list.length) {
        tb.innerHTML = '<tr><td colspan="6" class="empty">暂无服务，请先添加</td></tr>';
        return;
    }

    tb.innerHTML = list.map(s => `
        <tr>
            <td>${s.id}</td>
            <td>${escapeHtml(s.name)}</td>
            <td style="font-size:12px;color:#666">
                <div>${escapeHtml(s.baseUrl || '-')}</div>
                ${s.swaggerBaseUrl ? `<div style="margin-top:4px;color:#0f766e">Swagger: ${escapeHtml(s.swaggerBaseUrl)}</div>` : ''}
            </td>
            <td style="font-size:12px;color:${s.testBaseUrl ? '#1890ff' : '#ccc'}">${escapeHtml(s.testBaseUrl || '未配置')}</td>
            <td style="font-size:12px;color:#999">${s.created ? new Date(s.created).toLocaleString() : '-'}</td>
            <td>
                <button class="btn-default btn-sm" onclick="selectService(${s.id},'${escapeHtml(s.name).replace(/'/g, "\\'")}')">管理</button>
                ${currentUser && currentUser.role === 'admin' ? `<button class="btn-danger btn-sm" onclick="delService(${s.id})">删除</button>` : ''}
            </td>
        </tr>
    `).join('');

    list.forEach((service, index) => {
        const row = tb.children[index];
        const envCell = row && row.children[3];
        if (envCell) {
            envCell.style.color = '#666';
            envCell.innerHTML = formatServiceEnvironmentSummary(service);
        }
    });
}

async function addService() {
    const name = document.getElementById('svcName').value.trim();
    const baseUrl = document.getElementById('svcUrl').value.trim();
    const swaggerBaseUrl = document.getElementById('svcSwaggerUrl')?.value.trim() || '';

    if (!name || (!baseUrl && !swaggerBaseUrl)) {
        toast('请填写服务名称，并至少填写一个文档地址', false);
        return;
    }

    const r = await api('POST', '/services', {
        name,
        baseUrl,
        swaggerBaseUrl
    });
    if (r.error) {
        toast(r.error, false);
        return;
    }

    document.getElementById('svcName').value = '';
    document.getElementById('svcUrl').value = '';
    const swaggerInput = document.getElementById('svcSwaggerUrl');
    if (swaggerInput) swaggerInput.value = '';
    toast('添加成功', true);
    loadServices();
    loadGlobalSvcSelect();
}

async function delService(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', '/services/' + id);

    if (curSvcId === id) {
        curSvcId = null;
        document.getElementById('svcVersions').style.display = 'none';
    }

    toast('已删除', true);
    loadServices();
}

function selectService(id, name) {
    curSvcId = id;
    document.getElementById('curSvcNameVer').textContent = name;
    document.getElementById('svcDetail').style.display = 'block';
    // 默认显示版本 tab
    switchSvcTab('versions', document.querySelector('.tab-item'));
    loadVersions();
    // 加载服务配置
    loadSvcConfig(id);
}

function closeSvcDetail() {
    document.getElementById('svcDetail').style.display = 'none';
    curSvcId = null;
}

function switchSvcTab(tab, el) {
    document.querySelectorAll('.tab-item').forEach(t => t.classList.remove('active'));
    if (el) el.classList.add('active');
    document.querySelectorAll('.svc-tab-content').forEach(c => c.style.display = 'none');
    const content = document.getElementById('svcTab-' + tab);
    if (content) content.style.display = 'block';
    if (tab === 'base-params') loadBaseParams();
    if (tab === 'db-config') loadServiceDbConnections();
    if (tab === 'code-config') loadServiceGitConfig(false);
}

function renderServiceEnvRows(environments) {
    const list = document.getElementById('svcEnvList');
    if (!list) return;
    list.innerHTML = '';
    const envs = Array.isArray(environments) ? environments : [];
    if (!envs.length) {
        addServiceEnvRow();
        return;
    }
    envs.forEach(item => addServiceEnvRow(item.name, item.baseUrl));
}

function addServiceEnvRow(name = '', baseUrl = '') {
    const list = document.getElementById('svcEnvList');
    if (!list) return;
    const row = document.createElement('div');
    row.className = 'kv-item';
    row.innerHTML = `
        <input type="text" class="svc-env-name" placeholder="环境名，如 local / staging / preview" value="${escapeHtml(name)}">
        <input type="text" class="svc-env-base-url" placeholder="BaseURL，如 http://api.example.test:8080" value="${escapeHtml(baseUrl)}">
        <button class="btn-danger btn-sm" onclick="this.parentElement.remove()">删除</button>
    `;
    list.appendChild(row);
}

function collectServiceEnvironments() {
    return Array.from(document.querySelectorAll('#svcEnvList .kv-item')).map(row => ({
        name: row.querySelector('.svc-env-name')?.value.trim() || '',
        baseUrl: row.querySelector('.svc-env-base-url')?.value.trim() || ''
    })).filter(item => item.name && item.baseUrl);
}

function getServiceEnvironmentOptions(service) {
    return normalizeServiceEnvironments(service).map(item => item.name);
}

async function loadSvcConfig(id) {
    const list = await api('GET', '/services');
    allServices = list || [];
    const svc = getServiceById(id);
    const promptEl = document.getElementById('svcAiPrompt');
    if (promptEl) promptEl.value = svc ? (svc.aiPrompt || '') : '';
    const docUrlEl = document.getElementById('svcDocUrl');
    if (docUrlEl) docUrlEl.value = svc ? (svc.baseUrl || '') : '';
    const swaggerDocUrlEl = document.getElementById('svcSwaggerDocUrl');
    if (swaggerDocUrlEl) swaggerDocUrlEl.value = svc ? (svc.swaggerBaseUrl || '') : '';
    renderServiceEnvRows(svc ? normalizeServiceEnvironments(svc) : []);
    renderServiceDbEnvironmentOptions(svc);
    resetServiceDbConnectionForm('mysql');
    resetServiceDbConnectionForm('redis');
}

function renderServiceGitConfig(data) {
    const config = data || {};
    const repoEl = document.getElementById('svcGitRepositoryUrl');
    const usernameEl = document.getElementById('svcGitUsername');
    const passwordEl = document.getElementById('svcGitPassword');
    const branchEl = document.getElementById('svcGitDefaultBranch');
    const clearEl = document.getElementById('svcGitClearPassword');
    if (repoEl) repoEl.value = config.repositoryUrl || '';
    if (usernameEl) usernameEl.value = config.username || '';
    if (passwordEl) passwordEl.value = '';
    if (branchEl) branchEl.value = config.defaultBranch || '';
    if (clearEl) clearEl.checked = false;
    renderServiceGitStatus(data);
}

function renderServiceGitStatus(data) {
    const summaryEl = document.getElementById('svcGitSummary');
    const changesEl = document.getElementById('svcGitChanges');
    const branchSelect = document.getElementById('svcGitBranch');
    if (!summaryEl || !changesEl) return;
    const config = data || {};
    const branches = Array.isArray(config.branches) ? config.branches : [];
    const changes = Array.isArray(config.changes) ? config.changes : [];
    const clonedText = config.cloned ? '已克隆' : '未克隆';
    const passwordText = config.hasPassword ? `已保存凭据 ${config.maskedPassword || '********'}` : '未保存凭据';
    summaryEl.innerHTML = [
        `状态：${escapeHtml(clonedText)}`,
        `当前分支：${escapeHtml(config.currentBranch || config.defaultBranch || '-')}`,
        `本地路径：${escapeHtml(config.workspacePath || '-')}`,
        passwordText
    ].join(' ｜ ');
    if (branchSelect) {
        const activeBranch = config.currentBranch || config.defaultBranch || '';
        const options = branches.length ? branches : (activeBranch ? [activeBranch] : []);
        branchSelect.innerHTML = options.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
        if (activeBranch) branchSelect.value = activeBranch;
    }
    const checkoutInput = document.getElementById('svcGitCheckoutBranch');
    if (checkoutInput) checkoutInput.value = '';
    changesEl.textContent = changes.length ? changes.join('\n') : (config.cloned ? '工作区干净' : '仓库尚未 clone');
    if (config.cloned && document.getElementById('svcCodeTree')) {
        loadServiceCodeTree(false);
    }
}

async function loadServiceGitConfig(includeStatus = true) {
    if (!curSvcId || !document.getElementById('svcGitRepositoryUrl')) return;
    const config = await api('GET', `/services/${curSvcId}/git`);
    renderServiceGitConfig(config);
    if (includeStatus && config && config.cloned) {
        await loadServiceGitStatus(false);
    }
}

function collectServiceGitConfig() {
    return {
        repositoryUrl: document.getElementById('svcGitRepositoryUrl')?.value.trim() || '',
        username: document.getElementById('svcGitUsername')?.value.trim() || '',
        password: document.getElementById('svcGitPassword')?.value.trim() || '',
        defaultBranch: document.getElementById('svcGitDefaultBranch')?.value.trim() || '',
        clearPassword: !!document.getElementById('svcGitClearPassword')?.checked
    };
}

async function saveServiceGitConfig() {
    if (!curSvcId) return;
    const result = await api('PUT', `/services/${curSvcId}/git`, collectServiceGitConfig());
    renderServiceGitConfig(result);
    toast('仓库配置已保存', true);
}

async function loadServiceGitStatus(showToast = true) {
    if (!curSvcId) return;
    const result = await api('GET', `/services/${curSvcId}/git/status`);
    renderServiceGitStatus(result);
    if (showToast) toast('仓库状态已刷新', true);
}

async function cloneServiceRepository() {
    if (!curSvcId) return;
    await saveServiceGitConfig();
    const result = await api('POST', `/services/${curSvcId}/git/clone`, {});
    renderServiceGitStatus(result);
    toast('Clone 完成', true);
}

async function checkoutServiceGitBranch() {
    if (!curSvcId) return;
    const branch = document.getElementById('svcGitCheckoutBranch')?.value.trim() || document.getElementById('svcGitBranch')?.value.trim() || document.getElementById('svcGitDefaultBranch')?.value.trim() || '';
    if (!branch) {
        toast('请输入或选择分支', false);
        return;
    }
    const result = await api('POST', `/services/${curSvcId}/git/checkout`, { branch });
    renderServiceGitStatus(result);
    toast('分支已切换', true);
}

async function pullServiceRepository() {
    if (!curSvcId) return;
    const result = await api('POST', `/services/${curSvcId}/git/pull`, {});
    renderServiceGitStatus(result);
    toast('Pull 完成', true);
}

async function pushServiceRepository() {
    if (!curSvcId) return;
    const result = await api('POST', `/services/${curSvcId}/git/push`, {});
    renderServiceGitStatus(result);
    toast('Push 完成', true);
}

async function loadServiceCodeTree(showToast = true) {
    if (!curSvcId || !document.getElementById('svcCodeTree')) return;
    const dirPath = document.getElementById('svcCodeDirPath')?.value.trim() || '';
    const entries = await api('GET', `/services/${curSvcId}/code/tree?path=${encodeURIComponent(dirPath)}`);
    renderServiceCodeTree(entries || [], dirPath);
    if (showToast) toast('目录已加载', true);
}

function renderServiceCodeTree(entries, dirPath) {
    const box = document.getElementById('svcCodeTree');
    if (!box) return;
    const parentPath = getParentCodePath(dirPath || '');
    const items = [];
    if (dirPath) {
        items.push(`<button class="btn-default btn-sm" onclick="openServiceCodeDir(decodeURIComponent('${escapeJs(encodeURIComponent(parentPath))}'))">../</button>`);
    }
    items.push(...entries.map(item => {
        const label = `${item.isDir ? '[DIR]' : '[FILE]'} ${escapeHtml(item.name)}`;
        const path = escapeJs(encodeURIComponent(item.path || item.name));
        if (item.isDir) {
            return `<button class="btn-default btn-sm" onclick="openServiceCodeDir(decodeURIComponent('${path}'))">${label}</button>`;
        }
        return `<button class="btn-default btn-sm" onclick="openServiceCodeFile(decodeURIComponent('${path}'))">${label}</button>`;
    }));
    box.innerHTML = items.length ? items.join('') : '<span style="font-size:12px;color:#999">目录为空</span>';
}

function getParentCodePath(path) {
    const parts = String(path || '').split('/').filter(Boolean);
    parts.pop();
    return parts.join('/');
}

function escapeJs(text) {
    return String(text || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '');
}

function openServiceCodeDir(path) {
    const input = document.getElementById('svcCodeDirPath');
    if (input) input.value = path || '';
    loadServiceCodeTree();
}

function openServiceCodeFile(path) {
    const input = document.getElementById('svcCodeFilePath');
    if (input) input.value = path || '';
    readServiceCodeFile();
}

async function readServiceCodeFile() {
    if (!curSvcId) return;
    const path = document.getElementById('svcCodeFilePath')?.value.trim() || '';
    if (!path) {
        toast('请输入文件路径', false);
        return;
    }
    const result = await api('GET', `/services/${curSvcId}/code/file?path=${encodeURIComponent(path)}`);
    const editor = document.getElementById('svcCodeFileContent');
    if (editor) editor.value = result.content || '';
    toast('文件已读取', true);
}

async function saveServiceCodeFile() {
    if (!curSvcId) return;
    const path = document.getElementById('svcCodeFilePath')?.value.trim() || '';
    if (!path) {
        toast('请输入文件路径', false);
        return;
    }
    const content = document.getElementById('svcCodeFileContent')?.value || '';
    await api('PUT', `/services/${curSvcId}/code/file`, { path, content });
    await loadServiceGitStatus(false);
    toast('文件已保存', true);
}

async function loadCloudProjectOptions() {
    const sel = document.getElementById('cloudProjectService');
    if (!sel) return;
    const list = await api('GET', '/services') || [];
    const saved = localStorage.getItem(CLOUD_PROJECT_STORAGE_KEY) || (cloudProjectId ? String(cloudProjectId) : '');
    sel.innerHTML = '<option value="">选择服务项目</option>' + list.map(item => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join('');
    if (saved) sel.value = saved;
    cloudProjectId = sel.value ? parseInt(sel.value, 10) : null;
    if (cloudProjectId) await loadCloudProjectStatus(false);
}

function onCloudProjectChange() {
    const sel = document.getElementById('cloudProjectService');
    cloudProjectId = sel && sel.value ? parseInt(sel.value, 10) : null;
    if (cloudProjectId) localStorage.setItem(CLOUD_PROJECT_STORAGE_KEY, String(cloudProjectId));
    else localStorage.removeItem(CLOUD_PROJECT_STORAGE_KEY);
    cloudProjectStatus = null;
    renderCloudProjectStatus(null);
    loadCloudProjectCommits(null);
    if (cloudProjectId) loadCloudProjectStatus();
}

function requireCloudProject() {
    if (!cloudProjectId) {
        toast('请先选择服务项目', false);
        return false;
    }
    return true;
}

async function loadCloudProjectStatus(showToast = true) {
    if (!requireCloudProject()) return;
    const result = await api('GET', `/services/${cloudProjectId}/git/status`);
    cloudProjectStatus = result;
    renderCloudProjectStatus(result);
    await loadCloudProjectCommits(result);
    if (showToast) toast('项目状态已刷新', true);
}

function renderCloudProjectStatus(data) {
    const changesEl = document.getElementById('cloudProjectChanges');
    const branchEl = document.getElementById('cloudProjectBranch');
    if (!changesEl) return;
    const status = data || {};
    const branches = Array.isArray(status.branches) ? status.branches : [];
    const changes = Array.isArray(status.changes) ? status.changes : [];
    const branch = status.currentBranch || status.defaultBranch || '-';
    const currentBranchEl = document.getElementById('cloudCurrentBranch');
    const workspaceStateEl = document.getElementById('cloudWorkspaceState');
    const repositoryUrlEl = document.getElementById('cloudRepositoryUrl');
    if (currentBranchEl) currentBranchEl.textContent = branch;
    if (workspaceStateEl) workspaceStateEl.textContent = status.cloned ? (changes.length ? `${changes.length} 项未提交变更` : '工作区干净') : '仓库尚未 Clone';
    if (repositoryUrlEl) repositoryUrlEl.textContent = status.repositoryUrl || '-';
    changesEl.textContent = changes.length ? changes.join('\n') : (status.cloned ? '工作区干净' : '仓库尚未 clone');
    if (branchEl) {
        const activeBranch = status.currentBranch || status.defaultBranch || '';
        const options = branches.length ? branches : (activeBranch ? [activeBranch] : []);
        branchEl.innerHTML = options.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
        if (activeBranch) branchEl.value = activeBranch;
    }
    const input = document.getElementById('cloudProjectCheckoutBranch');
    if (input) input.value = '';
    if (status.cloned) {
        cloudCodeTreeCache = {};
        cloudCodeExpandedPaths = new Set();
        loadCloudCodeTree(false);
    } else {
        renderCloudCodeTree([], '');
        const editor = document.getElementById('cloudCodeFileContent');
        if (editor) editor.value = '';
    }
}

async function loadCloudProjectCommits(status = cloudProjectStatus) {
    const box = document.getElementById('cloudProjectCommits');
    if (!box) return;
    if (!status?.cloned || !cloudProjectId) {
        box.innerHTML = '<div class="empty">仓库 Clone 后可查看提交记录</div>';
        return;
    }
    const commits = await api('GET', `/services/${cloudProjectId}/git/commits?limit=10`) || [];
    box.innerHTML = commits.length ? commits.map(commit => `
        <div class="cloud-commit">
            <code>${escapeHtml(commit.shortHash || '')}</code>
            <div><strong>${escapeHtml(commit.subject || '(无提交说明)')}</strong><span>${escapeHtml(commit.author || '')} · ${escapeHtml(commit.relativeTime || '')}</span></div>
        </div>
    `).join('') : '<div class="empty">暂无提交记录</div>';
}

async function cloneCloudProject() {
    if (!requireCloudProject()) return;
    const result = await api('POST', `/services/${cloudProjectId}/git/clone`, {});
    cloudProjectStatus = result;
    renderCloudProjectStatus(result);
    await loadCloudProjectCommits(result);
    toast('Clone 完成', true);
}

async function pullCloudProject() {
    if (!requireCloudProject()) return;
    const result = await api('POST', `/services/${cloudProjectId}/git/pull`, {});
    cloudProjectStatus = result;
    renderCloudProjectStatus(result);
    await loadCloudProjectCommits(result);
    toast('Pull 完成', true);
}

async function pushCloudProject() {
    if (!requireCloudProject()) return;
    const result = await api('POST', `/services/${cloudProjectId}/git/push`, {});
    cloudProjectStatus = result;
    renderCloudProjectStatus(result);
    await loadCloudProjectCommits(result);
    toast('Push 完成', true);
}

async function checkoutCloudProjectBranch() {
    if (!requireCloudProject()) return;
    const branch = document.getElementById('cloudProjectCheckoutBranch')?.value.trim() || document.getElementById('cloudProjectBranch')?.value.trim() || '';
    if (!branch) {
        toast('请输入或选择分支', false);
        return;
    }
    const result = await api('POST', `/services/${cloudProjectId}/git/checkout`, { branch });
    cloudProjectStatus = result;
    renderCloudProjectStatus(result);
    await loadCloudProjectCommits(result);
    toast('分支已切换', true);
}

async function loadCloudCodeTree(showToast = true) {
    if (!requireCloudProject()) return;
    const dirPath = document.getElementById('cloudCodeDirPath')?.value.trim() || '';
    cloudCodeTreeCache = {};
    cloudCodeExpandedPaths = new Set([dirPath]);
    const entries = await fetchCloudCodeTreeEntries(dirPath);
    renderCloudCodeTree(entries, dirPath);
    if (showToast) toast('目录已加载', true);
}

async function fetchCloudCodeTreeEntries(dirPath) {
    const key = String(dirPath || '');
    if (Object.prototype.hasOwnProperty.call(cloudCodeTreeCache, key)) {
        return cloudCodeTreeCache[key];
    }
    const entries = await api('GET', `/services/${cloudProjectId}/code/tree?path=${encodeURIComponent(key)}`) || [];
    cloudCodeTreeCache[key] = entries;
    return entries;
}

function renderCloudCodeTree(entries, dirPath) {
    const box = document.getElementById('cloudCodeTree');
    if (!box) return;
    const normalizedRoot = String(dirPath || '');
    const rootName = normalizedRoot ? normalizedRoot.split('/').filter(Boolean).slice(-1)[0] : 'repository';
    if (!entries.length && !normalizedRoot) {
        box.innerHTML = '<span style="font-size:12px;color:#999">鐩綍涓虹┖</span>';
        return;
    }
    box.innerHTML = `
        <div class="cloud-repo-tree">
            <div class="cloud-repo-tree-root">
                ${normalizedRoot ? `<button class="cloud-repo-root-back" onclick="openCloudCodeDir(decodeURIComponent('${escapeJs(encodeURIComponent(getParentCodePath(normalizedRoot)))}'))" title="Back">..</button>` : '<span class="cloud-repo-root-back is-placeholder"></span>'}
                <span class="cloud-repo-node-icon">[D]</span>
                <span class="cloud-repo-node-label">${escapeHtml(rootName)}</span>
            </div>
            <div class="cloud-repo-tree-children">
                ${renderCloudCodeTreeNodes(entries, 0)}
            </div>
        </div>
    `;
    return;
    const items = [];
    const parentPath = getParentCodePath(dirPath || '');
    if (dirPath) {
        items.push(`<button class="btn-default btn-sm" onclick="openCloudCodeDir(decodeURIComponent('${escapeJs(encodeURIComponent(parentPath))}'))">../</button>`);
    }
    items.push(...entries.map(item => {
        const label = `${item.isDir ? '[DIR]' : '[FILE]'} ${escapeHtml(item.name)}`;
        const path = escapeJs(encodeURIComponent(item.path || item.name));
        if (item.isDir) return `<button class="btn-default btn-sm" onclick="openCloudCodeDir(decodeURIComponent('${path}'))">${label}</button>`;
        return `<button class="btn-default btn-sm" onclick="openCloudCodeFile(decodeURIComponent('${path}'))">${label}</button>`;
    }));
    box.innerHTML = items.length ? items.join('') : '<span style="font-size:12px;color:#999">目录为空</span>';
}

function renderCloudCodeTreeNodes(entries, depth) {
    return (entries || []).map((item) => {
        const path = String(item.path || item.name || '');
        const encodedPath = escapeJs(encodeURIComponent(path));
        if (item.isDir) {
            const expanded = cloudCodeExpandedPaths.has(path);
            const children = expanded ? (cloudCodeTreeCache[path] || []) : [];
            return `
                <div class="cloud-repo-node">
                    <div class="cloud-repo-node-row is-dir" style="padding-left:${depth * 16}px" onclick="toggleCloudCodeDir(decodeURIComponent('${encodedPath}'))">
                        <button class="cloud-repo-toggle" type="button">${expanded ? 'v' : '>'}</button>
                        <span class="cloud-repo-node-icon">${expanded ? '[O]' : '[D]'}</span>
                        <span class="cloud-repo-node-label">${escapeHtml(item.name || path)}</span>
                    </div>
                    ${expanded ? `<div class="cloud-repo-node-children">${renderCloudCodeTreeNodes(children, depth + 1)}</div>` : ''}
                </div>
            `;
        }
        return `
            <div class="cloud-repo-node-row is-file ${cloudCodeSelectedFilePath === path ? 'is-active' : ''}" style="padding-left:${depth * 16 + 24}px" onclick="openCloudCodeFile(decodeURIComponent('${encodedPath}'))">
                <span class="cloud-repo-node-icon">[F]</span>
                <span class="cloud-repo-node-label">${escapeHtml(item.name || path)}</span>
            </div>
        `;
    }).join('');
}

async function toggleCloudCodeDir(path) {
    const normalized = String(path || '').trim();
    if (!normalized) return;
    const rootPath = document.getElementById('cloudCodeDirPath')?.value.trim() || '';
    if (cloudCodeExpandedPaths.has(normalized)) {
        cloudCodeExpandedPaths.delete(normalized);
        renderCloudCodeTree(cloudCodeTreeCache[rootPath] || [], rootPath);
        return;
    }
    cloudCodeExpandedPaths.add(normalized);
    await fetchCloudCodeTreeEntries(normalized);
    renderCloudCodeTree(cloudCodeTreeCache[rootPath] || [], rootPath);
}

function openCloudCodeDir(path) {
    const input = document.getElementById('cloudCodeDirPath');
    if (input) input.value = path || '';
    cloudCodeSelectedFilePath = '';
    loadCloudCodeTree();
}

function openCloudCodeFile(path) {
    const input = document.getElementById('cloudCodeFilePath');
    if (input) input.value = path || '';
    readCloudCodeFile();
}

async function readCloudCodeFile() {
    if (!requireCloudProject()) return null;
    const path = document.getElementById('cloudCodeFilePath')?.value.trim() || '';
    if (!path) {
        toast('请输入文件路径', false);
        return null;
    }
    const result = await api('GET', `/services/${cloudProjectId}/code/file?path=${encodeURIComponent(path)}`);
    cloudCodeSelectedFilePath = result.path || path;
    const editor = document.getElementById('cloudCodeFileContent');
    if (editor) editor.value = result.content || '';
    const rootPath = document.getElementById('cloudCodeDirPath')?.value.trim() || '';
    renderCloudCodeTree(cloudCodeTreeCache[rootPath] || [], rootPath);
    toast('文件已读取', true);
    return result;
}

async function analyzeCloudProject() {
    if (!requireCloudProject()) return;
    const dirPath = document.getElementById('cloudCodeDirPath')?.value.trim() || '';
    const entries = await api('GET', `/services/${cloudProjectId}/code/tree?path=${encodeURIComponent(dirPath)}`) || [];
    const treeText = entries.map(item => `${item.isDir ? '[DIR]' : '[FILE]'} ${item.path}`).join('\n') || '目录为空';
    const status = cloudProjectStatus || {};
    await openCloudChat('project', `请阅读并分析当前项目代码结构。\n\n服务ID: ${cloudProjectId}\n仓库: ${status.repositoryUrl || '-'}\n当前分支: ${status.currentBranch || '-'}\n目录: ${dirPath || '/'}\n\n目录内容:\n${treeText}\n\n请指出项目模块职责、建议优先阅读的文件，以及可能的开发排查入口。`, true);
}

async function analyzeCloudCodeFile() {
    const result = await readCloudCodeFile();
    if (!result) return;
    await openCloudChat('file', `请阅读并分析这个代码文件，说明职责、关键逻辑、潜在问题和修改建议。\n\n文件: ${result.path}\n\n代码:\n\`\`\`\n${result.content}\n\`\`\``, true);
}

async function saveSvcConfig() {
    if (!curSvcId) return;
    const list = await api('GET', '/services');
    allServices = list || [];
    const svc = getServiceById(curSvcId);
    if (!svc) return;
    const environments = collectServiceEnvironments();
    const aiPrompt = document.getElementById('svcAiPrompt')?.value || '';
    const baseUrl = document.getElementById('svcDocUrl')?.value.trim() || '';
    const swaggerBaseUrl = document.getElementById('svcSwaggerDocUrl')?.value.trim() || '';
    if (!baseUrl && !swaggerBaseUrl) {
        toast('probe-api 和 swagger 文档地址至少填写一个', false);
        return;
    }
    await api('PUT', `/services/${curSvcId}`, {
        ...svc,
        baseUrl,
        swaggerBaseUrl,
        environments,
        aiPrompt
    });
    toast('保存成功', true);
    loadServices();
    loadGlobalSvcSelect();
    if (globalService && globalService.id == curSvcId) {
        globalService = {
            ...svc,
            baseUrl,
            swaggerBaseUrl,
            environments,
            aiPrompt
        };
        loadGlobalEnvSelect();
        syncRuntimeEnvironmentSelection();
    }
    renderServiceDbEnvironmentOptions({
        ...(svc || {}),
        baseUrl,
        swaggerBaseUrl,
        environments,
        aiPrompt
    });
    await loadServiceDbConnections();
}

function renderServiceDbEnvironmentOptions(service) {
    const sel = document.getElementById('svcDbEnvSelect');
    if (!sel) return;
    const envs = getServiceEnvironmentOptions(service || getServiceById(curSvcId) || {});
    const preferred = getCurrentEnvironmentName();
    sel.innerHTML = '<option value="">请选择环境</option>' +
        envs.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
    if (preferred && envs.includes(preferred)) sel.value = preferred;
    else if (envs.length === 1) sel.value = envs[0];
    else if (!sel.value && envs.length > 0) sel.value = envs[0];
}

function onSvcDbEnvironmentChange() {
    loadServiceDbConnections();
    resetServiceDbConnectionForm('mysql');
    resetServiceDbConnectionForm('redis');
}

function resetServiceDbConnectionForm(type) {
    if (type === 'redis') {
        const ids = ['svcRedisEditId', 'svcRedisName', 'svcRedisHost', 'svcRedisDatabase', 'svcRedisUsername', 'svcRedisPassword', 'svcRedisDescription', 'svcRedisAddresses', 'svcRedisMasterName'];
        ids.forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const modeEl = document.getElementById('svcRedisMode');
        const portEl = document.getElementById('svcRedisPort');
        const readonlyEl = document.getElementById('svcRedisReadonly');
        if (modeEl) modeEl.value = 'standalone';
        if (portEl) portEl.value = '6379';
        if (readonlyEl) readonlyEl.checked = true;
        refreshRedisModeForm();
        return;
    }
    const ids = ['svcMysqlEditId', 'svcMysqlName', 'svcMysqlHost', 'svcMysqlDatabase', 'svcMysqlUsername', 'svcMysqlPassword', 'svcMysqlDescription'];
    ids.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const portEl = document.getElementById('svcMysqlPort');
    const readonlyEl = document.getElementById('svcMysqlReadonly');
    if (portEl) portEl.value = '3306';
    if (readonlyEl) readonlyEl.checked = true;
}

async function loadServiceDbConnections() {
    const mysqlListEl = document.getElementById('svcMysqlConnectionList');
    const redisListEl = document.getElementById('svcRedisConnectionList');
    if (!mysqlListEl || !redisListEl) return;
    if (!curSvcId) {
        mysqlListEl.innerHTML = '';
        redisListEl.innerHTML = '';
        currentServiceDbConnections = [];
        return;
    }
    const environment = document.getElementById('svcDbEnvSelect')?.value || '';
    if (!environment) {
        currentServiceDbConnections = [];
        const tip = '<div style="color:#999;font-size:12px;padding:12px;border:1px dashed #d9d9d9;border-radius:4px">Select an environment first, then maintain DB connections.</div>';
        mysqlListEl.innerHTML = tip;
        redisListEl.innerHTML = tip;
        return;
    }
    currentServiceDbConnections = await api('GET', `/db-connections?serviceId=${curSvcId}&environment=${encodeURIComponent(environment)}`) || [];
    renderServiceDbConnectionList(currentServiceDbConnections, environment);
}

function renderServiceDbConnectionList(items, environment) {
    const mysqlListEl = document.getElementById('svcMysqlConnectionList');
    const redisListEl = document.getElementById('svcRedisConnectionList');
    if (!mysqlListEl || !redisListEl) return;
    mysqlListEl.innerHTML = renderDbConnectionGroup(items.filter(conn => (conn.dbType || '').toLowerCase() === 'mysql'), environment, 'MySQL');
    redisListEl.innerHTML = renderDbConnectionGroup(items.filter(conn => (conn.dbType || '').toLowerCase() === 'redis'), environment, 'Redis');
}

function renderDbConnectionGroup(items, environment, label) {
    if (!items.length) {
        return `<div style="color:#999;font-size:12px;padding:12px;border:1px dashed #d9d9d9;border-radius:4px">${escapeHtml(environment)} has no ${escapeHtml(label)} connection yet.</div>`;
    }
    return items.map(conn => `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid #e5e7eb;border-radius:4px;margin-bottom:6px;background:#fff">
            <strong style="min-width:140px">${escapeHtml(conn.name || '')}</strong>
            <span style="font-size:12px;color:#475569">${escapeHtml(formatDbConnectionTarget(conn))}</span>
            <span style="font-size:12px;color:#999">${escapeHtml(conn.description || '')}</span>
            <span style="margin-left:auto;font-size:12px;color:${conn.readonly ? '#15803d' : '#b45309'}">${conn.readonly ? 'readonly' : 'read/write'}</span>
            <button class="btn-default btn-sm" onclick="editServiceDbConnection(${conn.id})">Edit</button>
            <button class="btn-danger btn-sm" onclick="deleteServiceDbConnection(${conn.id})">Delete</button>
        </div>
    `).join('');
}

function formatDbConnectionTarget(conn) {
    const dbType = (conn.dbType || '').toLowerCase();
    if (dbType === 'redis') {
        const mode = normalizeRedisModeValue(conn.mode || '');
        if (mode === 'standalone') {
            const address = [conn.host || '', conn.port || ''].filter(Boolean).join(':');
            return `REDIS/${mode} ${address}${conn.database ? ' / DB ' + conn.database : ''}`;
        }
        const addresses = splitRedisAddresses(conn.addresses || '').join(', ');
        const masterName = conn.masterName ? ` / master=${conn.masterName}` : '';
        return `REDIS/${mode} ${addresses || '-'}${masterName}${conn.database ? ' / DB ' + conn.database : ''}`;
    }
    const address = [conn.host || '', conn.port || ''].filter(Boolean).join(':');
    return `MYSQL ${address}${conn.database ? '/' + conn.database : ''}`;
}

function editServiceDbConnection(id) {
    const conn = currentServiceDbConnections.find(item => item.id == id);
    if (!conn) return;
    if ((conn.dbType || '').toLowerCase() === 'redis') {
        document.getElementById('svcRedisEditId').value = String(conn.id || '');
        document.getElementById('svcRedisName').value = conn.name || '';
        document.getElementById('svcRedisMode').value = normalizeRedisModeValue(conn.mode || '');
        document.getElementById('svcRedisHost').value = conn.host || '';
        document.getElementById('svcRedisPort').value = conn.port || '';
        document.getElementById('svcRedisDatabase').value = conn.database || '';
        document.getElementById('svcRedisUsername').value = conn.username || '';
        document.getElementById('svcRedisPassword').value = '';
        document.getElementById('svcRedisReadonly').checked = !!conn.readonly;
        document.getElementById('svcRedisDescription').value = conn.description || '';
        document.getElementById('svcRedisAddresses').value = splitRedisAddresses(conn.addresses || '').join('\n');
        document.getElementById('svcRedisMasterName').value = conn.masterName || '';
        refreshRedisModeForm();
        return;
    }
    document.getElementById('svcMysqlEditId').value = String(conn.id || '');
    document.getElementById('svcMysqlName').value = conn.name || '';
    document.getElementById('svcMysqlHost').value = conn.host || '';
    document.getElementById('svcMysqlPort').value = conn.port || '';
    document.getElementById('svcMysqlDatabase').value = conn.database || '';
    document.getElementById('svcMysqlUsername').value = conn.username || '';
    document.getElementById('svcMysqlPassword').value = '';
    document.getElementById('svcMysqlReadonly').checked = !!conn.readonly;
    document.getElementById('svcMysqlDescription').value = conn.description || '';
}

function refreshRedisModeForm() {
    const mode = normalizeRedisModeValue(document.getElementById('svcRedisMode')?.value || 'standalone');
    const hostWrap = document.getElementById('svcRedisHostWrap');
    const portWrap = document.getElementById('svcRedisPortWrap');
    const addressesWrap = document.getElementById('svcRedisAddressesWrap');
    const masterNameWrap = document.getElementById('svcRedisMasterNameWrap');
    const hostInput = document.getElementById('svcRedisHost');
    const portInput = document.getElementById('svcRedisPort');
    const addressesInput = document.getElementById('svcRedisAddresses');
    const masterNameInput = document.getElementById('svcRedisMasterName');
    const isStandalone = mode === 'standalone';
    const isSentinel = mode === 'sentinel';
    if (hostWrap) hostWrap.style.display = isStandalone ? '' : 'none';
    if (portWrap) portWrap.style.display = isStandalone ? '' : 'none';
    if (addressesWrap) addressesWrap.style.display = isStandalone ? 'none' : '';
    if (masterNameWrap) masterNameWrap.style.display = isSentinel ? '' : 'none';
    if (hostInput) hostInput.placeholder = isStandalone ? 'Standalone host' : '';
    if (portInput) portInput.placeholder = isStandalone ? '6379' : '';
    if (addressesInput) {
        if (mode === 'sentinel') addressesInput.placeholder = 'One Sentinel address per line, for example cache-a.example.test:26379';
        else if (mode === 'cluster') addressesInput.placeholder = 'One Cluster node per line, for example cache-a.example.test:6379';
        else if (mode === 'masterSlave') addressesInput.placeholder = 'One node per line. Put master first, replicas after it.';
        else addressesInput.placeholder = '';
    }
    if (masterNameInput && !isSentinel) masterNameInput.value = '';
}

function normalizeRedisModeValue(mode) {
    const value = String(mode || '').trim().toLowerCase();
    if (!value || value === 'single' || value === 'standalone') return 'standalone';
    if (value === 'sentinel') return 'sentinel';
    if (value === 'cluster') return 'cluster';
    if (value === 'masterslave' || value === 'master-slave' || value === 'master_slave') return 'masterSlave';
    return mode || 'standalone';
}

function splitRedisAddresses(value) {
    return String(value || '')
        .split(/[\n,;]+/)
        .map(item => item.trim())
        .filter(Boolean);
}

async function saveServiceDbConnection(type) {
    if (!curSvcId) return;
    const environment = document.getElementById('svcDbEnvSelect')?.value || '';
    if (!environment) {
        toast('Please select an environment first.', false);
        return;
    }
    const payload = buildServiceDbConnectionPayload(type, environment);
    if (!payload) return;
    const editId = parseInt(document.getElementById(type === 'redis' ? 'svcRedisEditId' : 'svcMysqlEditId').value, 10) || 0;
    if (editId > 0) await api('PUT', `/db-connections/${editId}`, payload);
    else await api('POST', '/db-connections', payload);
    resetServiceDbConnectionForm(type);
    await loadServiceDbConnections();
    toast('Connection saved.', true);
}

function buildServiceDbConnectionPayload(type, environment) {
    if (type === 'redis') {
        const mode = normalizeRedisModeValue(document.getElementById('svcRedisMode').value);
        const payload = {
            serviceId: parseInt(curSvcId, 10),
            environment,
            name: document.getElementById('svcRedisName').value.trim(),
            dbType: 'redis',
            mode,
            host: document.getElementById('svcRedisHost').value.trim(),
            port: parseInt(document.getElementById('svcRedisPort').value, 10) || 6379,
            database: document.getElementById('svcRedisDatabase').value.trim(),
            username: document.getElementById('svcRedisUsername').value.trim(),
            password: document.getElementById('svcRedisPassword').value,
            readonly: !!document.getElementById('svcRedisReadonly').checked,
            description: document.getElementById('svcRedisDescription').value.trim(),
            addresses: splitRedisAddresses(document.getElementById('svcRedisAddresses').value).join(','),
            masterName: document.getElementById('svcRedisMasterName').value.trim()
        };
        if (!payload.name) {
            toast('Please enter a Redis connection name.', false);
            return null;
        }
        if (mode === 'standalone' && !payload.host) {
            toast('Standalone Redis requires a host.', false);
            return null;
        }
        if (mode !== 'standalone' && !payload.addresses) {
            toast('Please fill in Redis node addresses.', false);
            return null;
        }
        if (mode === 'sentinel' && !payload.masterName) {
            toast('Sentinel mode requires a master name.', false);
            return null;
        }
        return payload;
    }
    const payload = {
        serviceId: parseInt(curSvcId, 10),
        environment,
        name: document.getElementById('svcMysqlName').value.trim(),
        dbType: 'mysql',
        host: document.getElementById('svcMysqlHost').value.trim(),
        port: parseInt(document.getElementById('svcMysqlPort').value, 10) || 3306,
        database: document.getElementById('svcMysqlDatabase').value.trim(),
        username: document.getElementById('svcMysqlUsername').value.trim(),
        password: document.getElementById('svcMysqlPassword').value,
        readonly: !!document.getElementById('svcMysqlReadonly').checked,
        description: document.getElementById('svcMysqlDescription').value.trim()
    };
    if (!payload.name || !payload.host) {
        toast('Please enter the MySQL connection name and host.', false);
        return null;
    }
    return payload;
}

async function deleteServiceDbConnection(id) {
    if (!confirm('Delete this connection?')) return;
    await api('DELETE', `/db-connections/${id}`);
    await loadServiceDbConnections();
    toast('Connection deleted.', true);
}

async function loadVersions() {
    if (!curSvcId) return;
    const list = await api('GET', `/services/${curSvcId}/versions`);
    const tb = document.getElementById('verList');

    if (!list || !list.length) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">暂无版本，可使用上方导入按钮添加版本</td></tr>';
        return;
    }

    tb.innerHTML = list.map(v => `
        <tr>
            <td>${v.id}</td>
            <td>${v.tag || '-'}</td>
            <td>${v.apiCount}</td>
            <td style="font-size:12px;color:#999">${new Date(v.created).toLocaleString()}</td>
            <td><button class="btn-danger btn-sm" onclick="delVersion(${v.id})">删除</button></td>
        </tr>
    `).join('');
}

async function syncApis() {
    if (!curSvcId) return;
    const tag = '';
    toast('同步中...', true);

    const r = await api('POST', `/services/${curSvcId}/sync`, {
        tag
    });
    if (r.error) {
        toast(r.error, false);
        return;
    }

    toast(`同步完成，${r.apiCount} 个接口`, true);
    loadVersions();
}

function openApiImportModal(mode = 'manual') {
    if (!curSvcId) {
        toast('请先选择服务', false);
        return;
    }
    apiImportMode = apiImportModeConfig[mode] ? mode : 'manual';
    apiImportFormat = 'probe';
    const modal = ensureApiImportModal();
    const urlInput = document.getElementById('apiImportUrlInput');
    if (urlInput) urlInput.value = getCurrentServiceDocURL(apiImportFormat);
    setApiImportFormat(apiImportFormat);
    setApiImportMode(apiImportMode);
    modal.style.display = 'flex';
}

function ensureApiImportModal() {
    let modal = document.getElementById('apiImportModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'apiImportModal';
    modal.className = 'modal';
    modal.style.display = 'none';
    modal.innerHTML = `
        <div class="modal-content" style="max-width:860px;max-height:88vh">
            <div class="modal-header">
                <span id="apiImportModalTitle" class="modal-title">JSON导入</span>
                <span class="modal-close" onclick="document.getElementById('apiImportModal').style.display='none'">&times;</span>
            </div>
            <div class="modal-body" style="max-height:70vh;overflow-y:auto">
                <div id="apiImportModeTip" style="margin-bottom:12px;padding:10px 12px;background:#f6ffed;border:1px solid #b7eb8f;border-radius:4px;font-size:12px;color:#333;line-height:1.7">
                    在本机打开接口文档 JSON 地址，例如 <code>/api-doc/json</code>，全选复制后粘贴到下方。适合服务只能在你本地访问、后端无法直接拉取的场景。
                </div>
                <div class="form-group">
                    <label>版本标签</label>
                    <input id="apiImportTag" placeholder="如 local-2026-05-14" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                </div>
                <div class="form-group">
                    <label>文档格式</label>
                    <div style="display:flex;gap:12px;flex-wrap:wrap">
                        <label style="display:flex;align-items:center;gap:6px;font-size:13px;color:#333">
                            <input type="radio" name="apiImportFormat" value="probe" checked onchange="setApiImportFormat(this.value)">
                            <span>默认格式</span>
                        </label>
                        <label style="display:flex;align-items:center;gap:6px;font-size:13px;color:#333">
                            <input type="radio" name="apiImportFormat" value="swagger" onchange="setApiImportFormat(this.value)">
                            <span>Swagger 格式</span>
                        </label>
                    </div>
                </div>
                <div style="display:none">
                    <strong style="font-size:13px;display:block;margin-bottom:6px">导入模式</strong>
                    <div style="display:flex;gap:8px;flex-wrap:wrap">
                        <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:#333">
                            <input type="radio" name="apiImportMode" value="server" onchange="setApiImportMode(this.value)">
                            <span>server调用api导入</span>
                        </label>
                        <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:#333">
                            <input type="radio" name="apiImportMode" value="web" onchange="setApiImportMode(this.value)">
                            <span>web调用api传递给server导入</span>
                        </label>
                        <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:#333">
                            <input type="radio" name="apiImportMode" value="manual" checked onchange="setApiImportMode(this.value)">
                            <span>手动输入json导入</span>
                        </label>
                    </div>
                </div>
                <div id="apiImportUrlGroup" style="display:none;margin-bottom:12px">
                    <label id="apiImportUrlLabel" style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">probe-api JSON URL</label>
                    <input id="apiImportUrlInput" type="url" placeholder="http://localhost:8603/api-doc/json"
                        style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                </div>
                <div id="apiImportTextHeader" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                    <strong id="apiImportTextLabel" style="font-size:13px">probe-api JSON</strong>
                    <div style="display:flex;gap:6px">
                        <button class="btn-default btn-sm" type="button" onclick="formatApiImportText()">格式化</button>
                        <button class="btn-default btn-sm" type="button" onclick="chooseApiImportFile()">选择 JSON 文件</button>
                    </div>
                </div>
                <textarea id="apiImportTextarea" rows="18" placeholder='粘贴 probe-api JSON，例如 {"title":"...","groups":[...]}'
                    style="width:100%;padding:10px 12px;border:1px solid #d9d9d9;border-radius:4px;font-family:Consolas, Monaco, monospace;font-size:12px;resize:vertical"></textarea>
                <input id="apiImportFileInput" type="file" accept=".json,application/json,text/plain" style="display:none" onchange="onApiImportFileChange(event)">
                <div id="apiImportProgress" class="api-import-progress" style="display:none">
                    <div class="api-import-progress-head">
                        <span id="apiImportProgressTitle">准备导入</span>
                        <span id="apiImportProgressPercent">0%</span>
                    </div>
                    <div class="api-import-progress-bar">
                        <div id="apiImportProgressFill" class="api-import-progress-fill" style="width:0%"></div>
                    </div>
                    <div id="apiImportProgressText" class="api-import-progress-text">等待开始</div>
                </div>
            </div>
            <div class="modal-footer">
                <button class="btn-default" onclick="document.getElementById('apiImportModal').style.display='none'">取消</button>
                <button class="btn-primary" onclick="submitApiImport()">导入</button>
            </div>
        </div>
    `;
    modal.addEventListener('click', (e) => {
        const busy = document.querySelector('#apiImportModal .modal-footer .btn-primary')?.disabled;
        if (e.target === modal && !busy) modal.style.display = 'none';
    });
    document.body.appendChild(modal);
    setApiImportFormat(apiImportFormat);
    setApiImportMode(apiImportMode);
    return modal;
}

function setApiImportFormat(format) {
    apiImportFormat = normalizeApiImportFormat(format);
    document.querySelectorAll('input[name="apiImportFormat"]').forEach(input => {
        input.checked = input.value === apiImportFormat;
    });
    const isSwagger = apiImportFormat === 'swagger';
    const urlLabel = document.getElementById('apiImportUrlLabel');
    const textLabel = document.getElementById('apiImportTextLabel');
    const textarea = document.getElementById('apiImportTextarea');
    const urlInput = document.getElementById('apiImportUrlInput');
    if (urlLabel) urlLabel.textContent = isSwagger ? 'Swagger JSON URL' : 'probe-api JSON URL';
    if (textLabel) textLabel.textContent = isSwagger ? 'Swagger JSON' : 'probe-api JSON';
    if (textarea) textarea.placeholder = isSwagger
        ? '粘贴 Swagger 2.0 JSON，例如 {"swagger":"2.0","paths":{...}}'
        : '粘贴 probe-api JSON，例如 {"title":"...","groups":[...]}';
    if (urlInput) urlInput.value = getCurrentServiceDocURL(apiImportFormat);
}

function setApiImportMode(mode) {
    apiImportMode = apiImportModeConfig[mode] ? mode : 'manual';
    const cfg = apiImportModeConfig[apiImportMode];
    const title = document.getElementById('apiImportModalTitle');
    const tip = document.getElementById('apiImportModeTip');
    document.querySelectorAll('input[name="apiImportMode"]').forEach(input => {
        input.checked = input.value === apiImportMode;
    });
    const urlGroup = document.getElementById('apiImportUrlGroup');
    const textHeader = document.getElementById('apiImportTextHeader');
    const textarea = document.getElementById('apiImportTextarea');
    const fileInput = document.getElementById('apiImportFileInput');
    if (title) title.textContent = cfg.title;
    if (tip) tip.textContent = cfg.tip;
    if (urlGroup) urlGroup.style.display = apiImportMode === 'manual' ? 'none' : 'block';
    if (textHeader) textHeader.style.display = apiImportMode === 'manual' ? 'flex' : 'none';
    if (textarea) textarea.style.display = apiImportMode === 'manual' ? 'block' : 'none';
    if (fileInput) fileInput.value = '';
    resetApiImportProgress();
}

function setApiImportProgress(percent, title, detail) {
    const panel = document.getElementById('apiImportProgress');
    const titleEl = document.getElementById('apiImportProgressTitle');
    const percentEl = document.getElementById('apiImportProgressPercent');
    const fillEl = document.getElementById('apiImportProgressFill');
    const textEl = document.getElementById('apiImportProgressText');
    const value = Math.max(0, Math.min(100, Math.round(percent || 0)));
    if (panel) panel.style.display = 'block';
    if (titleEl) titleEl.textContent = title || '导入中';
    if (percentEl) percentEl.textContent = `${value}%`;
    if (fillEl) fillEl.style.width = `${value}%`;
    if (textEl) textEl.textContent = detail || '';
}

function resetApiImportProgress() {
    if (apiImportProgressTimer) {
        clearInterval(apiImportProgressTimer);
        apiImportProgressTimer = null;
    }
    setApiImportBusy(false);
    setApiImportProgress(0, '准备导入', '等待开始');
    const panel = document.getElementById('apiImportProgress');
    if (panel) panel.style.display = 'none';
}

function setApiImportBusy(busy) {
    const submitBtn = document.querySelector('#apiImportModal .modal-footer .btn-primary');
    const closeBtn = document.querySelector('#apiImportModal .modal-close');
    if (submitBtn) {
        submitBtn.disabled = !!busy;
        submitBtn.textContent = busy ? '导入中...' : '导入';
    }
    if (closeBtn) closeBtn.style.pointerEvents = busy ? 'none' : '';
}

function startApiImportPendingProgress(from, to, title, detail) {
    if (apiImportProgressTimer) clearInterval(apiImportProgressTimer);
    let current = from;
    setApiImportProgress(current, title, detail);
    apiImportProgressTimer = setInterval(() => {
        current = Math.min(to, current + Math.max(1, Math.ceil((to - current) * 0.08)));
        setApiImportProgress(current, title, detail);
        if (current >= to && apiImportProgressTimer) {
            clearInterval(apiImportProgressTimer);
            apiImportProgressTimer = null;
        }
    }, 500);
}

function chooseApiImportFile() {
    const input = document.getElementById('apiImportFileInput');
    if (input) input.click();
}

async function onApiImportFileChange(event) {
    const file = event.target.files[0];
    if (!file) return;
    const text = await file.text();
    const textarea = document.getElementById('apiImportTextarea');
    if (textarea) textarea.value = text;
}

function formatApiImportText() {
    const textarea = document.getElementById('apiImportTextarea');
    if (!textarea || !textarea.value.trim()) return;
    try {
        textarea.value = JSON.stringify(JSON.parse(textarea.value), null, 2);
        toast('已格式化', true);
    } catch (err) {
        toast('JSON 格式不正确: ' + err.message, false);
    }
}

async function submitApiImport() {
    if (!curSvcId) return;
    const textarea = document.getElementById('apiImportTextarea');
    const tagInput = document.getElementById('apiImportTag');
    const text = textarea ? textarea.value.trim() : '';
    const tag = tagInput ? tagInput.value.trim() : '';
    const payload = { tag, mode: apiImportMode, format: apiImportFormat };
    setApiImportBusy(true);
    try {
        if (apiImportMode === 'server') {
            setApiImportProgress(10, '连接网络', '服务端将直接连接 probe-api JSON 地址');
            payload.url = getApiImportUrl();
        } else if (apiImportMode === 'web') {
            payload.url = getApiImportUrl();
            setApiImportProgress(10, '连接网络', '浏览器正在连接 probe-api JSON 地址');
            payload.text = await fetchApiImportTextInBrowser(payload.url, (percent, loadedText) => {
                setApiImportProgress(percent, '获取数据', loadedText);
            });
        } else {
            setApiImportProgress(18, '检查内容', '正在检查本地 JSON 内容');
            payload.text = text;
        }
    } catch (err) {
        toast(err.message, false);
        setApiImportProgress(100, '导入失败', err.message);
        setApiImportBusy(false);
        return;
    }
    if (!payload.text && apiImportMode !== 'server') {
        setApiImportProgress(100, '导入失败', '没有可导入的 JSON 内容');
        setApiImportBusy(false);
        toast('请填写 probe-api JSON 内容', false);
        return;
    }

    const start = apiImportMode === 'server' ? 25 : 65;
    const detail = apiImportMode === 'server'
        ? '服务端正在拉取 JSON、解析 API 并写入数据库'
        : '服务端正在解析 API 并写入数据库';
    startApiImportPendingProgress(start, 92, '解析并入库', detail);
    try {
        const result = await api('POST', `/services/${curSvcId}/import`, payload);
        if (apiImportProgressTimer) {
            clearInterval(apiImportProgressTimer);
            apiImportProgressTimer = null;
        }
        setApiImportProgress(100, '导入完成', `已入库 ${result.apiCount} 个接口`);
        setTimeout(() => {
            const modal = document.getElementById('apiImportModal');
            if (modal) modal.style.display = 'none';
            resetApiImportProgress();
            if (textarea) textarea.value = '';
            if (tagInput) tagInput.value = '';
        }, 700);
        toast(`导入完成：${result.apiCount} 个接口`, true);
        loadVersions();
    } catch (err) {
        if (apiImportProgressTimer) {
            clearInterval(apiImportProgressTimer);
            apiImportProgressTimer = null;
        }
        setApiImportProgress(100, '导入失败', err.message);
        setApiImportBusy(false);
    }
}

function getApiImportUrl() {
    const input = document.getElementById('apiImportUrlInput');
    const url = input ? input.value.trim() : '';
    if (!url) throw new Error('请填写 probe-api JSON URL');
    if (!/^https?:\/\//i.test(url)) throw new Error('probe-api JSON URL 必须以 http:// 或 https:// 开头');
    return url;
}

async function fetchApiImportTextInBrowser(url, onProgress) {
    const token = authToken();
    const headers = {};
    const target = new URL(url, window.location.href);
    if (token && target.origin === window.location.origin) headers['X-Probe-Token'] = token;
    const resp = await fetch(url, {
        method: 'GET',
        headers,
        credentials: 'same-origin'
    });
    if (!resp.ok) throw new Error(`web 调用 API 失败: HTTP ${resp.status}`);
    if (!resp.body || !window.TextDecoder) {
        if (onProgress) onProgress(50, '正在读取响应内容');
        return await resp.text();
    }
    const total = Number(resp.headers.get('content-length')) || 0;
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let received = 0;
    let text = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        text += decoder.decode(value, { stream: true });
        if (onProgress) {
            const percent = total ? 15 + (received / total) * 45 : Math.min(58, 20 + received / 1024 / 80);
            const sizeText = total
                ? `${formatBytes(received)} / ${formatBytes(total)}`
                : `已获取 ${formatBytes(received)}`;
            onProgress(percent, sizeText);
        }
    }
    text += decoder.decode();
    if (onProgress) onProgress(60, `已获取 ${formatBytes(received)}，准备上传导入`);
    return text;
}

function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

async function initAIPage() {
    currentAIContext = localStorage.getItem('cloudAIContext') || 'general';
    loadAIConversation(currentAIContext);
    await loadAIConfig();
    await loadAIChatRecords();
    await loadCloudProjectOptions();
    bindAIComposerShortcuts();
    renderAIConversation();
    const contextEl = document.getElementById('aiContextSelect');
    if (contextEl) contextEl.value = currentAIContext;
    setAIChatBusy(false);
}

function onAIContextChange() {
    const contextEl = document.getElementById('aiContextSelect');
    currentAIContext = contextEl?.value || 'general';
    localStorage.setItem('cloudAIContext', currentAIContext);
    loadAIConversation(currentAIContext);
    renderAIConversation();
}

async function openCloudChat(context = 'general', prompt = '', autoSend = false) {
    navigate('ai-chat');
    currentAIContext = context;
    localStorage.setItem('cloudAIContext', context);
    const contextEl = document.getElementById('aiContextSelect');
    if (contextEl) contextEl.value = context;
    loadAIConversation(context);
    renderAIConversation();
    if (!prompt) return;
    const input = document.getElementById('aiUserInput');
    if (input) input.value = prompt;
    if (autoSend) {
        if (input) input.value = '';
        await sendAIText(prompt);
    }
}

async function loadAIConfig() {
    aiConfigList = await api('GET', '/ai/configs') || [];
    if (!aiConfigList.length) {
        aiConfigState = null;
        aiConfigSelectedId = 0;
        renderAIConfigList();
        fillAIConfigForm(null);
        return;
    }
    const selected = aiConfigList.find(item => item.id === aiConfigSelectedId)
        || aiConfigList.find(item => item.enabled)
        || aiConfigList[0];
    aiConfigSelectedId = selected ? selected.id : 0;
    aiConfigState = selected || null;
    renderAIConfigList();
    fillAIConfigForm(aiConfigState);
}

function fillAIConfigForm(config) {
    const state = config || {};
    const provider = normalizeAIProviderValue(state.provider || 'openai');
    const baseUrl = (state.baseUrl || getDefaultAIBaseUrl(provider)).trim();
    const keyEl = document.getElementById('aiApiKey');
    const clearKeyEl = document.getElementById('aiClearApiKey');
    const nameEl = document.getElementById('aiConfigName');
    const nicknameEl = document.getElementById('aiConfigNickname');
    const remarkEl = document.getElementById('aiConfigRemark');
    const providerEl = document.getElementById('aiProvider');
    const modelEl = document.getElementById('aiModel');
    const promptEl = document.getElementById('aiSystemPrompt');
    const baseUrlEl = document.getElementById('aiBaseUrl');
    const enabledEl = document.getElementById('aiConfigEnabled');
    if (keyEl) keyEl.value = '';
    if (clearKeyEl) clearKeyEl.checked = false;
    if (nameEl) nameEl.value = state.name || '';
    if (nicknameEl) nicknameEl.value = state.nickname || state.name || '';
    if (remarkEl) remarkEl.value = state.remark || '';
    if (providerEl) providerEl.value = provider;
    if (modelEl) modelEl.value = state.model || getDefaultAIModel(provider);
    if (promptEl) promptEl.value = state.systemPrompt || '';
    if (baseUrlEl) baseUrlEl.value = baseUrl;
    if (enabledEl) enabledEl.checked = !!state.enabled;
    syncAIBaseUrlPreset(provider, baseUrl);
    const hintEl = document.getElementById('aiConfigHint');
    if (hintEl) {
        const keyHint = state.hasApiKey ? `Saved key: ${state.maskedApiKey || '********'}` : 'No API key saved yet';
        const nameHint = state.name ? `名称: ${state.name}` : '名称: default';
        const nicknameHint = state.nickname ? ` 昵称: ${state.nickname}` : '';
        const remarkHint = state.remark ? ` 备注: ${state.remark}` : '';
        const enabledHint = state.enabled ? ' 启用中' : ' 已停用';
        hintEl.textContent = `${nameHint}.${nicknameHint}. Provider: ${provider}.${enabledHint}. ${keyHint}.${remarkHint}`;
    }
}

function renderAIConfigList() {
    const box = document.getElementById('aiConfigList');
    if (!box) return;
    if (!aiConfigList.length) {
        box.innerHTML = '<div class="empty">还没有保存任何 AI 配置。</div>';
        return;
    }
    box.innerHTML = aiConfigList.map(item => {
        const active = item.id === aiConfigSelectedId;
        const enabled = !!item.enabled;
        return `
            <div class="ai-config-item${active ? ' active' : ''}" onclick="selectAIConfig(${item.id})">
                <div class="ai-config-item-head">
                    <div class="ai-config-item-title">${escapeHtml(item.name || 'default')}</div>
                    <label class="cloud-checkbox ai-enabled-switch" onclick="event.stopPropagation()">
                        <input type="checkbox" ${enabled ? 'checked' : ''} onchange="toggleAIConfigEnabled(${item.id}, this.checked)">
                        启用
                    </label>
                </div>
                <div class="ai-config-item-meta">${escapeHtml(item.nickname || item.name || 'AI助手')} · ${escapeHtml(item.remark || '无备注')} · ${escapeHtml((item.provider || 'openai').toUpperCase())} · ${escapeHtml(item.model || '')}</div>
                <div class="ai-config-item-badges">
                    <span class="ai-config-badge ${enabled ? 'enabled' : 'disabled'}">${enabled ? '启用中' : '已停用'}</span>
                    <span class="ai-config-badge">${escapeHtml(item.baseUrl || '')}</span>
                </div>
                <div class="ai-config-item-actions">
                    <span class="ai-config-badge">${item.hasApiKey ? '已保存 Key' : '未保存 Key'}</span>
                    <button class="btn-default btn-sm" onclick="event.stopPropagation(); selectAIConfig(${item.id})">编辑</button>
                </div>
            </div>
        `;
    }).join('');
}

function selectAIConfig(id) {
    const selected = aiConfigList.find(item => item.id == id);
    if (!selected) return;
    aiConfigSelectedId = selected.id;
    aiConfigState = selected;
    renderAIConfigList();
    fillAIConfigForm(selected);
}

function newAIConfig() {
    aiConfigSelectedId = 0;
    aiConfigState = {
        id: 0,
        name: '',
        nickname: '',
        remark: '',
        provider: 'openai',
        baseUrl: getDefaultAIBaseUrl('openai'),
        model: getDefaultAIModel('openai'),
        systemPrompt: '',
        enabled: false,
        hasApiKey: false,
        maskedApiKey: ''
    };
    renderAIConfigList();
    fillAIConfigForm(aiConfigState);
    const nameEl = document.getElementById('aiConfigName');
    if (nameEl) nameEl.focus();
}

function normalizeAIProviderValue(provider) {
    const value = String(provider || '').trim().toLowerCase();
    return value === 'zhipu' ? 'zhipu' : 'openai';
}

function getDefaultAIBaseUrl(provider) {
    return normalizeAIProviderValue(provider) === 'zhipu'
        ? 'https://open.bigmodel.cn/api/paas/v4'
        : 'https://api.openai.com/v1';
}

function getDefaultAIModel(provider) {
    return normalizeAIProviderValue(provider) === 'zhipu' ? 'glm-4.5-air' : 'gpt-5-codex';
}

function syncAIBaseUrlPreset(provider, baseUrl) {
    const presetEl = document.getElementById('aiBaseUrlPreset');
    if (!presetEl) return;
    const normalized = (baseUrl || '').replace(/\/+$/, '');
    const presets = Array.from(presetEl.options).map(option => option.value.replace(/\/+$/, ''));
    if (presets.includes(normalized) && normalized !== 'custom') {
        presetEl.value = baseUrl;
    } else {
        presetEl.value = 'custom';
    }
}

function onAIProviderChange() {
    const provider = normalizeAIProviderValue(document.getElementById('aiProvider')?.value || 'openai');
    const baseUrlPresetEl = document.getElementById('aiBaseUrlPreset');
    const baseUrlEl = document.getElementById('aiBaseUrl');
    const modelEl = document.getElementById('aiModel');
    const defaultBaseUrl = getDefaultAIBaseUrl(provider);
    if (baseUrlPresetEl) baseUrlPresetEl.value = defaultBaseUrl;
    if (baseUrlEl) baseUrlEl.value = defaultBaseUrl;
    if (modelEl && (!modelEl.value.trim() || modelEl.value === 'gpt-5-codex' || modelEl.value === 'glm-4.5-air')) {
        modelEl.value = getDefaultAIModel(provider);
    }
}

function onAIBaseUrlPresetChange() {
    const presetEl = document.getElementById('aiBaseUrlPreset');
    const inputEl = document.getElementById('aiBaseUrl');
    if (!presetEl || !inputEl) return;
    if (presetEl.value !== 'custom') {
        inputEl.value = presetEl.value;
    }
}

async function saveAISettings() {
    const provider = normalizeAIProviderValue(document.getElementById('aiProvider')?.value || 'openai');
    const payload = {
        id: aiConfigSelectedId || 0,
        name: document.getElementById('aiConfigName')?.value.trim() || '',
        nickname: document.getElementById('aiConfigNickname')?.value.trim() || '',
        remark: document.getElementById('aiConfigRemark')?.value.trim() || '',
        provider,
        baseUrl: document.getElementById('aiBaseUrl')?.value.trim() || '',
        model: document.getElementById('aiModel')?.value.trim() || getDefaultAIModel(provider),
        systemPrompt: document.getElementById('aiSystemPrompt')?.value.trim() || '',
        apiKey: document.getElementById('aiApiKey')?.value.trim() || '',
        clearApiKey: !!document.getElementById('aiClearApiKey')?.checked,
        enabled: !!document.getElementById('aiConfigEnabled')?.checked
    };
    await api('PUT', '/ai/config', payload);
    await loadAIConfig();
    toast('AI config saved.', true);
}

async function toggleAIConfigEnabled(id, enabled) {
    await api('PATCH', `/ai/configs/${id}/enabled`, { enabled });
    await loadAIConfig();
    toast(enabled ? 'AI config enabled.' : 'AI config disabled.', true);
}

function getAIConversationStorageKey(context = currentAIContext) {
    return `${AI_CONVERSATION_STORAGE_KEY}:${context}`;
}

function loadAIConversation(context = currentAIContext) {
    stopAIOutputAnimation();
    try {
        const raw = localStorage.getItem(getAIConversationStorageKey(context)) || '[]';
        const items = JSON.parse(raw);
        aiConversation = Array.isArray(items)
            ? items.filter(item => item && item.role && item.content).map(item => ({
                id: item.id || `ai-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
                role: item.role,
                content: item.content,
                createdAt: item.createdAt || new Date().toISOString()
            }))
            : [];
    } catch (err) {
        aiConversation = [];
    }
    aiConversationLoaded[context] = true;
}

function saveAIConversation() {
    localStorage.setItem(getAIConversationStorageKey(), JSON.stringify(aiConversation.slice(-20)));
}

function bindAIComposerShortcuts() {
    const input = document.getElementById('aiUserInput');
    if (!input || input.dataset.shortcutBound === '1') return;
    input.dataset.shortcutBound = '1';
    input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        if (event.shiftKey) return;
        event.preventDefault();
        sendAIMessage();
    });
}

function buildAIConversationItem(role, content) {
    return {
        id: `ai-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        role,
        content,
        createdAt: new Date().toISOString()
    };
}

function formatAIConversationTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
}

async function loadAIChatRecords() {
    aiChatRecords = await api('GET', '/ai/chat-records?limit=100') || [];
    renderAIChatRecords();
}

function renderAIChatRecords() {
    const box = document.getElementById('aiChatRecordList');
    if (!box) return;
    if (!aiChatRecords.length) {
        box.innerHTML = '<div class="empty">暂无 AI 调用记录。服务重启迁移后，新调用会记录在这里。</div>';
        return;
    }
    box.innerHTML = aiChatRecords.map(item => {
        const source = 'AI 对话';
        const status = item.status || 'unknown';
        return `
            <div class="ai-chat-record-item">
                <div class="ai-chat-record-head">
                    <strong>${escapeHtml(source)} · ${escapeHtml(item.aiConfigName || item.aiNickname || item.provider || '未命名 AI')}</strong>
                    <span class="ai-chat-record-status ${escapeHtml(status)}">${escapeHtml(status)}</span>
                </div>
                <div class="ai-chat-record-meta">${escapeHtml(item.model || '-')} · ${Number(item.durationMs) || 0}ms · ${escapeHtml(formatAIConversationTime(item.created))} · ${escapeHtml(item.requester || item.requestIp || '-')}</div>
                <div class="ai-chat-record-question">${escapeHtml(item.question || '-')}</div>
                ${item.errorMessage ? `<div class="ai-chat-record-error">${escapeHtml(item.errorMessage)}</div>` : ''}
            </div>
        `;
    }).join('');
}

function renderAIInlineMarkup(text) {
    return escapeHtml(String(text || ''))
        .replace(/`([^`]+)`/g, '<code class="ai-inline-code">$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function normalizeAIAssistantText(text) {
    return String(text || '')
        .replace(/\r\n/g, '\n')
        .replace(/([^\n])(#{2,6})/g, '$1\n$2')
        .replace(/(^|\n)(#{1,6})([^\s#])/g, '$1$2 $3')
        .replace(/([^\n])(```)/g, '$1\n$2')
        .replace(/(```[a-zA-Z0-9_-]*)([^\n])/g, '$1\n$2')
        .replace(/([^\n])((?:\d+\.|[-*•])\s+)/g, '$1\n$2')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function renderAIAssistantTextSection(sectionText) {
    const lines = String(sectionText || '').split('\n');
    const parts = [];
    let index = 0;
    while (index < lines.length) {
        const rawLine = lines[index];
        const line = rawLine.trim();
        if (!line) {
            index += 1;
            continue;
        }

        const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
        if (headingMatch) {
            const level = Math.min(headingMatch[1].length, 6);
            parts.push(`<h${level} class="ai-message-heading ai-message-heading-${level}">${renderAIInlineMarkup(headingMatch[2])}</h${level}>`);
            index += 1;
            continue;
        }

        const orderedMatch = line.match(/^(\d+)\.\s+(.+)$/);
        const unorderedMatch = line.match(/^[-*•]\s+(.+)$/);
        if (orderedMatch || unorderedMatch) {
            const ordered = !!orderedMatch;
            const items = [];
            while (index < lines.length) {
                const current = lines[index].trim();
                const orderedCurrent = current.match(/^(\d+)\.\s+(.+)$/);
                const unorderedCurrent = current.match(/^[-*•]\s+(.+)$/);
                if ((ordered && !orderedCurrent) || (!ordered && !unorderedCurrent)) {
                    break;
                }
                items.push(`<li>${renderAIInlineMarkup((orderedCurrent || unorderedCurrent)[2] || (orderedCurrent || unorderedCurrent)[1])}</li>`);
                index += 1;
            }
            parts.push(`<${ordered ? 'ol' : 'ul'} class="ai-message-list">${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
            continue;
        }

        const paragraphLines = [];
        while (index < lines.length) {
            const current = lines[index].trim();
            if (!current) break;
            if (/^(#{1,6})\s+/.test(current)) break;
            if (/^(?:\d+\.\s+|[-*•]\s+)/.test(current)) break;
            paragraphLines.push(current);
            index += 1;
        }
        parts.push(`<p class="ai-message-paragraph">${renderAIInlineMarkup(paragraphLines.join('\n')).replace(/\n/g, '<br>')}</p>`);
    }
    return parts.join('');
}

function formatAIMessageBody(text, role) {
    const normalized = String(text || '').replace(/\r\n/g, '\n').trimEnd();
    if (!normalized) {
        return '<div class="ai-message-content"></div>';
    }
    if (role !== 'assistant') {
        return `<div class="ai-message-content ai-message-content-user">${escapeHtml(normalized).replace(/\n/g, '<br>')}</div>`;
    }

    const assistantText = normalizeAIAssistantText(normalized);
    const parts = [];
    const codeBlockPattern = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
    let cursor = 0;
    let match;
    while ((match = codeBlockPattern.exec(assistantText)) !== null) {
        const before = assistantText.slice(cursor, match.index);
        if (before.trim()) {
            parts.push(renderAIAssistantTextSection(before));
        }
        const language = match[1] ? `<div class="ai-message-code-lang">${escapeHtml(match[1])}</div>` : '';
        const code = escapeHtml((match[2] || '').replace(/\n$/, ''));
        parts.push(`<div class="ai-message-code-block">${language}<pre class="ai-message-code"><code>${code}</code></pre></div>`);
        cursor = match.index + match[0].length;
    }
    const tail = assistantText.slice(cursor);
    if (tail.trim()) {
        parts.push(renderAIAssistantTextSection(tail));
    }

    return `<div class="ai-message-content ai-message-content-assistant">${parts.join('')}</div>`;
}

function formatAIThinkingDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes <= 0) return `${seconds}s`;
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

function getAIThinkingElapsedText() {
    if (!aiThinkingStartedAt) return '0s';
    return formatAIThinkingDuration(Date.now() - aiThinkingStartedAt);
}

function updateAIChatStatusText() {
    const statusEl = document.getElementById('aiChatStatus');
    if (!statusEl) return;
    const busy = !!aiThinkingStartedAt;
    const phase = aiOutputAnimation ? 'typing' : 'thinking';
    if (busy) {
        statusEl.textContent = phase === 'typing'
            ? `Outputting ${getAIThinkingElapsedText()}`
            : `Thinking ${getAIThinkingElapsedText()}`;
    } else {
        statusEl.textContent = 'Ready';
    }
    statusEl.classList.toggle('busy', busy);
}

function getAIOutputVisibleText(item) {
    if (!aiOutputAnimation || !item || item.id !== aiOutputAnimation.itemId) {
        return item && item.content ? item.content : '';
    }
    const elapsed = Math.max(0, Date.now() - aiOutputAnimation.startedAt);
    const visibleChars = Math.min(aiOutputAnimation.fullText.length, Math.floor((elapsed / 1000) * AI_OUTPUT_CHARS_PER_SECOND));
    return aiOutputAnimation.fullText.slice(0, visibleChars);
}

function stopAIOutputAnimation() {
    if (aiOutputFrameId) {
        cancelAnimationFrame(aiOutputFrameId);
        aiOutputFrameId = 0;
    }
    aiOutputAnimation = null;
}

function runAIOutputAnimation() {
    if (!aiOutputAnimation) return;
    const tick = () => {
        if (!aiOutputAnimation) return;
        const elapsed = Math.max(0, Date.now() - aiOutputAnimation.startedAt);
        const visibleChars = Math.min(aiOutputAnimation.fullText.length, Math.floor((elapsed / 1000) * AI_OUTPUT_CHARS_PER_SECOND));
        updateAIChatStatusText();
        renderAIConversation();
        if (aiOutputAnimation.streamDone && visibleChars >= aiOutputAnimation.fullText.length) {
            stopAIOutputAnimation();
            setAIChatBusy(false);
            renderAIConversation();
            return;
        }
        aiOutputFrameId = requestAnimationFrame(tick);
    };
    if (aiOutputFrameId) cancelAnimationFrame(aiOutputFrameId);
    aiOutputFrameId = requestAnimationFrame(tick);
}

function renderAIConversation() {
    const box = document.getElementById('aiChatMessages');
    if (!box) return;
    const assistantName = (aiConfigState && (aiConfigState.nickname || aiConfigState.name)) || 'AI助手';
    if (!aiConversation.length && !aiThinkingStartedAt) {
        box.innerHTML = `<div class="empty">这里会显示你和 ${escapeHtml(assistantName)} 的对话。</div>`;
        return;
    }
    const html = aiConversation.map((item) => {
        const role = item.role === 'user' ? 'user' : 'assistant';
        const title = role === 'user' ? '你' : assistantName;
        const content = formatAIMessageBody(getAIOutputVisibleText(item) || '', role);
        const typing = !!(aiOutputAnimation && item.id === aiOutputAnimation.itemId);
        return `
        <div class="ai-message-row ai-message-row-${role}${typing ? ' ai-message-row-typing' : ''}">
            <div class="ai-message-meta ai-message-meta-${role}">
                <span>${title}</span>
                <span class="ai-message-time">${formatAIConversationTime(item.createdAt)}</span>
            </div>
            <div class="ai-message ai-message-${role}${typing ? ' ai-message-typing' : ''}">${content}${typing ? '<span class="ai-typing-cursor" aria-hidden="true"></span>' : ''}</div>
        </div>`;
    }).join('');
    const thinkingHtml = aiThinkingStartedAt ? `
        <div class="ai-message-row ai-message-row-assistant ai-message-row-thinking">
            <div class="ai-message-meta ai-message-meta-assistant">
                <span>${escapeHtml(assistantName)}</span>
                <span class="ai-message-time">Thinking ${getAIThinkingElapsedText()}</span>
            </div>
            <div class="ai-message ai-message-assistant ai-message-thinking">
                <span class="ai-thinking-dots" aria-hidden="true"><span></span><span></span><span></span></span>
                <span class="ai-thinking-label">正在思考...</span>
            </div>
        </div>` : '';
    box.innerHTML = html + thinkingHtml;
    box.scrollTop = box.scrollHeight;
}

function parseAIStreamEventBlock(block) {
    const lines = String(block || '').split(/\r?\n/);
    let eventName = '';
    const dataLines = [];
    for (const line of lines) {
        if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
        }
    }
    return { eventName, data: dataLines.join('\n') };
}

async function streamAIChat(payload, onDelta, onDone) {
    const token = authToken();
    const headers = {
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream'
    };
    if (token) headers['X-Probe-Token'] = token;

    const resp = await fetch(API + '/ai/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        credentials: 'same-origin'
    });

    if (resp.status === 401) {
        localStorage.removeItem('probeAuthToken');
        document.getElementById('authScreen')?.classList.remove('hidden');
        throw new Error('登录已失效，请重新登录');
    }
    if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        let errMsg = `HTTP ${resp.status}`;
        try {
            const errJson = JSON.parse(errText);
            errMsg = errJson.error || errMsg;
        } catch (e) {
            if (errText.trim()) errMsg = errText.trim();
        }
        throw new Error(errMsg);
    }

    if (!resp.body || !resp.body.getReader) {
        const text = await resp.text();
        if (text) onDelta(text);
        if (onDone) onDone({});
        return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let eventBlock = '';
    let doneCalled = false;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx = buffer.indexOf('\n');
        while (idx >= 0) {
            const line = buffer.slice(0, idx).replace(/\r$/, '');
            buffer = buffer.slice(idx + 1);
            if (line === '') {
                if (eventBlock.trim()) {
                    const { eventName, data } = parseAIStreamEventBlock(eventBlock);
                    eventBlock = '';
                    if (eventName === 'error') {
                        let message = data;
                        try {
                            const errJson = JSON.parse(data);
                            message = errJson.error || message;
                        } catch (e) {}
                        throw new Error(message || 'AI request failed');
                    }
                    if (eventName === 'done') {
                        let donePayload = {};
                        try {
                            donePayload = JSON.parse(data);
                        } catch (e) {}
                        doneCalled = true;
                        if (onDone) onDone(donePayload);
                        return;
                    }
                    if (eventName === 'delta') {
                        let deltaText = '';
                        try {
                            const deltaPayload = JSON.parse(data);
                            deltaText = deltaPayload.text || '';
                        } catch (e) {}
                        if (deltaText) onDelta(deltaText);
                    }
                }
            } else {
                eventBlock += line + '\n';
            }
            idx = buffer.indexOf('\n');
        }
    }

    if (eventBlock.trim()) {
        const { eventName, data } = parseAIStreamEventBlock(eventBlock);
        if (eventName === 'delta') {
            try {
                const deltaPayload = JSON.parse(data);
                if (deltaPayload.text) onDelta(deltaPayload.text);
            } catch (e) {}
        } else if (eventName === 'done' && onDone) {
            try {
                doneCalled = true;
                onDone(JSON.parse(data));
            } catch (e) {
                doneCalled = true;
                onDone({});
            }
        }
    }

    if (onDone && !doneCalled) onDone({});
}

function clearAIConversation() {
    stopAIOutputAnimation();
    aiConversation = [];
    saveAIConversation();
    renderAIConversation();
    const input = document.getElementById('aiUserInput');
    if (input) input.value = '';
    toast('Conversation cleared.', true);
}

function appendAIQuickPrompt(text) {
    const input = document.getElementById('aiUserInput');
    if (!input) return;
    input.value = text;
    input.focus();
}

function setAIChatBusy(busy) {
    const sendBtn = document.getElementById('aiSendBtn');
    if (busy) {
        if (!aiThinkingStartedAt) aiThinkingStartedAt = Date.now();
        if (!aiThinkingTimer) {
            aiThinkingTimer = setInterval(() => {
                updateAIChatStatusText();
                renderAIConversation();
            }, 1000);
        }
    } else {
        aiThinkingStartedAt = 0;
        if (aiThinkingTimer) {
            clearInterval(aiThinkingTimer);
            aiThinkingTimer = null;
        }
    }
    updateAIChatStatusText();
    renderAIConversation();
    if (sendBtn) {
        sendBtn.disabled = !!busy;
        sendBtn.textContent = busy ? 'Sending...' : 'Send';
    }
}

async function sendAIMessage() {
    const input = document.getElementById('aiUserInput');
    const text = input ? input.value.trim() : '';
    if (!text) {
        toast('Please enter a message.', false);
        return;
    }
    if (input) input.value = '';
    await sendAIText(text);
}

async function sendAIText(text) {
    stopAIOutputAnimation();
    const userItem = buildAIConversationItem('user', text);
    aiConversation.push(userItem);
    saveAIConversation();
    renderAIConversation();
    setAIChatBusy(true);

    try {
        const assistantItem = buildAIConversationItem('assistant', '');
        aiConversation.push(assistantItem);
        aiOutputAnimation = {
            itemId: assistantItem.id,
            fullText: '',
            startedAt: Date.now(),
            streamDone: false
        };
        renderAIConversation();
        runAIOutputAnimation();
        await streamAIChat({
            conversationId: currentAIContext,
            messages: aiConversation.filter(item => item.id !== assistantItem.id)
        }, (deltaText) => {
            const target = aiConversation.find(item => item.id === assistantItem.id);
            if (!target) return;
            target.content = (target.content || '') + deltaText;
            if (aiOutputAnimation) {
                aiOutputAnimation.fullText = target.content;
            }
            renderAIConversation();
        }, (donePayload) => {
            const target = aiConversation.find(item => item.id === assistantItem.id);
            if (target && donePayload && typeof donePayload.text === 'string' && donePayload.text.trim()) {
                target.content = donePayload.text;
                if (aiOutputAnimation) {
                    aiOutputAnimation.fullText = donePayload.text;
                }
            }
            if (aiOutputAnimation) {
                aiOutputAnimation.streamDone = true;
            }
            saveAIConversation();
            renderAIConversation();
        });
    } catch (err) {
        toast(err.message || 'AI request failed', false);
        if (aiOutputAnimation) {
            aiOutputAnimation.streamDone = true;
        }
    } finally {
        saveAIConversation();
    }
}

async function delVersion(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', '/versions/' + id);
    toast('已删除', true);
    loadVersions();
}

// ========== 接口管理 ==========
async function loadSvcOptions(selectId) {
    const list = await api('GET', '/services');
    const sel = document.getElementById(selectId);
    const old = sel.value;
    sel.innerHTML = '<option value="">选择服务</option>' + (list || []).map(s => `<option value="${s.id}">${s.name}</option>`).join('');
    if (old) sel.value = old;
}

async function onApiSvcChange() {
    const svcId = document.getElementById('apiSvcSelect').value;
    const sel = document.getElementById('apiVerSelect');

    if (!svcId) {
        sel.innerHTML = '<option value="">选择版本</option>';
        document.getElementById('apiList').innerHTML = '';
        return;
    }

    const list = await api('GET', `/services/${svcId}/versions`);
    sel.innerHTML = '<option value="">选择版本</option>' + (list || []).map(v => `<option value="${v.id}">${v.tag || 'v' + v.id} (${v.apiCount})</option>`).join('');

    if (list && list.length > 0) {
        sel.value = list[0].id;
        loadVersionApis();
    }
}

async function loadVersionApis() {
    const vid = document.getElementById('apiVerSelect').value;
    const tb = document.getElementById('apiList');

    if (!vid) {
        tb.innerHTML = '<tr><td colspan="6" class="empty">请选择版本</td></tr>';
        return;
    }

    allApiGroups = await api('GET', `/versions/${vid}/apis`) || [];
    if (curSvcId) {
        cachedBaseParams = await api('GET', `/services/${curSvcId}/base-params`) || [];
    }
    filterApis();
}

function filterApis() {
    const kw = (document.getElementById('apiSearch').value || '').toLowerCase();
    const method = document.getElementById('apiMethodFilter').value;
    const tb = document.getElementById('apiList');

    let totalCount = 0;
    let html = '';

    for (const group of allApiGroups) {
        let filtered = (group.records || []).filter(a => {
            if (method && (a.httpMethod || '').toUpperCase() !== method) return false;
            if (kw && !(a.url || '').toLowerCase().includes(kw) &&
                !(a.controller || '').toLowerCase().includes(kw) &&
                !(a.methodName || '').toLowerCase().includes(kw) &&
                !(a.alias || '').toLowerCase().includes(kw) &&
                !(a.description || '').toLowerCase().includes(kw)) return false;
            return true;
        });
        totalCount += filtered.length;

        const collapsed = filtered.length === 0;
        html += `
            <tr class="ctrl-group-header" onclick="toggleCtrlGroup(this)">
                <td colspan="6" style="cursor:pointer;background:#fafafa;font-weight:600">
                    <span class="ctrl-arrow">&#9658;</span>
                    ${escapeHtml(group.controller)} <span style="color:#999;font-weight:400">(${filtered.length})</span>
                </td>
            </tr>`;
        if (!collapsed) {
            html += filtered.map(a => {
                const m = (a.httpMethod || 'GET').toUpperCase();
                const desc = a.description || '';
                const alias = a.alias || '';
                const signBadge = a.signEnabled ? '<span style="color:#389e0d;font-size:10px">🔐签名</span>' : '';
                return `
            <tr class="ctrl-group-row api-detail-row" data-controller="${escapeHtml(group.controller)}" style="display:none" data-api-id="${a.id}" data-api-url="${escapeHtml(a.url)}" data-api-method="${m}">
                <td style="width:70px"><span class="tag tag-${m.toLowerCase()}">${m}</span></td>
                <td style="font-size:12px">
                    ${alias ? `<div style="font-weight:600;color:#333">${escapeHtml(alias)}</div>` : ''}
                    <div>${a.url}</div>
                    ${desc ? `<div style="color:#999;font-size:11px;margin-top:2px">${escapeHtml(desc)}</div>` : ''}
                    ${signBadge}
                </td>
                <td style="font-size:12px;color:#666">${a.controller}</td>
                <td style="font-size:12px">${a.methodName}</td>
                <td style="font-size:12px;color:#999">${a.returnType || ''}</td>
                <td>
                    ${a.deprecated ? '⚠️' : ''}
                    <button class="btn-sm" style="margin-left:4px;padding:2px 6px;font-size:11px" onclick="event.stopPropagation();editApiIdentity(${a.apiIdentityId}, '${escapeHtml(a.url)}', '${m}')">编辑</button>
                    <button class="btn-sm" style="margin-left:4px;padding:2px 6px;font-size:11px" onclick="event.stopPropagation();toggleApiDetail(this, ${a.id})">详情</button>
                </td>
            </tr>
            <tr class="api-detail-expand" data-api-id="${a.id}" style="display:none">
                <td colspan="6" style="padding:0;border:0">
                    <div class="api-detail-content" id="apidetail_${a.id}" style="padding:12px 16px;background:#fafafa;border-top:1px solid #f0f0f0"></div>
                </td>
            </tr>`;
            }).join('');
        }
    }

    document.getElementById('apiCountLabel').textContent = `共 ${totalCount} 个`;
    if (!totalCount) {
        tb.innerHTML = '<tr><td colspan="6" class="empty">无匹配接口</td></tr>';
    } else {
        tb.innerHTML = html;
    }
}

async function toggleApiDetail(btn, apiId) {
    const row = document.querySelector(`.api-detail-expand[data-api-id="${apiId}"]`);
    if (!row) return;

    if (row.style.display === 'none') {
        row.style.display = '';
        btn.textContent = '收起';
        const content = document.getElementById(`apidetail_${apiId}`);
        if (content.innerHTML.trim() === '') {
            content.innerHTML = '<div style="color:#999;text-align:center">加载中...</div>';
            const apiRecord = findApiRecordById(apiId);
            renderApiDetailContent(content, apiRecord);
        }
    } else {
        row.style.display = 'none';
        btn.textContent = '详情';
    }
}

function findApiRecordById(apiId) {
    for (const group of allApiGroups) {
        for (const r of (group.records || [])) {
            if (r.id === apiId) return r;
        }
    }
    return null;
}

function renderApiDetailContent(el, api) {
    if (!api) {
        el.innerHTML = '<div style="color:#999">接口信息不存在</div>';
        return;
    }

    let params = [];
    try {
        params = JSON.parse(api.paramsJson || '[]');
    } catch (e) {
        params = [];
    }
    let bodyFields = [];
    try {
        bodyFields = (api.bodyJson && api.bodyJson !== 'null' && api.bodyJson !== '') ? JSON.parse(api.bodyJson) : [];
    } catch (e) {
        bodyFields = [];
    }
    let returnFields = [];
    try {
        returnFields = (api.returnJson && api.returnJson !== 'null' && api.returnJson !== '') ? JSON.parse(api.returnJson) : [];
    } catch (e) {
        returnFields = [];
    }

    if (params.length === 0 && cachedBaseParams.length === 0 && bodyFields.length === 0 && returnFields.length === 0) {
        el.innerHTML = '<div style="color:#999;font-size:12px">该接口暂无参数</div>';
        return;
    }

    const queryParams = params.filter(p => p.paramType === 'query');
    const headerParams = params.filter(p => p.paramType === 'header');
    const pathParams = params.filter(p => p.paramType === 'path');
    const bodyParams = params.filter(p => p.paramType === 'body');
    const bpQuery = cachedBaseParams.filter(p => p.paramType === 'query');
    const bpHeader = cachedBaseParams.filter(p => p.paramType === 'header');

    let html = '<div style="display:flex;flex-direction:column;gap:12px">';

    if (queryParams.length > 0 || bpQuery.length > 0) {
        html += renderParamSection('Query 参数', queryParams, bpQuery);
    }
    if (headerParams.length > 0 || bpHeader.length > 0) {
        html += renderParamSection('Header 参数', headerParams, bpHeader);
    }
    if (pathParams.length > 0) {
        html += renderParamSection('Path 参数', pathParams, []);
    }
    if (bodyParams.length > 0) {
        html += renderParamSection('Body 参数', bodyParams, []);
    }

    if (returnFields.length > 0) {
        html += `
        <div>
            <div style="font-weight:600;font-size:12px;margin-bottom:6px;color:#333">响应字段</div>
            <table style="width:100%;border-collapse:collapse;font-size:11px">
                <tr style="background:#f5f5f5">
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">字段</th>
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">类型</th>
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">说明</th>
                </tr>
                ${renderReturnFields(returnFields, 0)}
            </table>
        </div>`;
    }

    html += '</div>';
    el.innerHTML = html;
}

function renderParamSection(title, apiParams, baseParams) {
    const isGlobal = baseParams.length > 0 && apiParams.length === 0;
    const rows = [...apiParams, ...baseParams.filter(bp => !apiParams.find(ap => ap.name === bp.name))];
    if (rows.length === 0) return '';

    const globalTag = isGlobal ? ' <span style="background:#1890ff;color:#fff;font-size:10px;padding:1px 4px;border-radius:2px">全局</span>' : '';
    const tagStyle = isGlobal ? 'border-left:3px solid #1890ff;background:#e6f7ff' : '';

    return `
        <div>
            <div style="font-weight:600;font-size:12px;margin-bottom:6px;color:#333">${escapeHtml(title)}${globalTag}</div>
            <table style="width:100%;border-collapse:collapse;font-size:11px">
                <tr style="background:#f5f5f5">
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">参数名</th>
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">类型</th>
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">必填</th>
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">示例值</th>
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">说明</th>
                    <th style="padding:4px 8px;text-align:left;border:1px solid #e8e8e8">来源</th>
                </tr>
                ${rows.map(p => {
                    const isBase = baseParams.find(bp => bp.name === p.name);
                    const source = isBase ? '全局' : '接口';
                    const rowStyle = isBase ? 'background:#e6f7ff' : '';
                    return `
                <tr style="${rowStyle}">
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#389e0d;font-family:monospace">${escapeHtml(p.name || '')}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#666;font-family:monospace">${escapeHtml(p.type || '')}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#999">${p.required ? '是' : '否'}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#666;font-family:monospace;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(p.example || '')}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#999;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(p.desc || p.description || '')}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;color:${isBase ? '#1890ff' : '#999'};font-size:10px">${source}</td>
                </tr>`;
                }).join('')}
            </table>
        </div>`;
}

function renderReturnFields(fields, depth) {
    const indent = depth * 12;
    return fields.map(f => {
        const children = f.children && f.children.length > 0;
        const rowStyle = depth > 0 ? `background:#fafafa` : '';
        const prefix = depth > 0 ? '&nbsp;'.repeat(depth * 2) + '└ ' : '';
        let html = `
        <tr>
            <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#389e0d;font-family:monospace;padding-left:${8 + indent}px">${prefix}${escapeHtml(f.name || '')}</td>
            <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#666;font-family:monospace">${escapeHtml(f.type || '')}</td>
            <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#999">${escapeHtml(f.description || '')}</td>
        </tr>`;
        if (children) {
            html += renderReturnFields(f.children, depth + 1);
        }
        return html;
    }).join('');
}

function toggleCtrlGroup(headerRow) {
    const rows = [];
    let next = headerRow.nextElementSibling;
    while (next && next.classList.contains('ctrl-group-row')) {
        rows.push(next);
        next = next.nextElementSibling;
    }
    const isCollapsed = rows[0] && rows[0].style.display === 'none';
    rows.forEach(r => r.style.display = isCollapsed ? '' : 'none');
    const arrow = headerRow.querySelector('.ctrl-arrow');
    if (arrow) arrow.innerHTML = isCollapsed ? '&#9660;' : '&#9658;';
}

// ========== 基础参数 ==========
async function loadBaseParams() {
    const svcId = curSvcId;
    const tb = document.getElementById('bpList');

    if (!svcId) {
        tb.innerHTML = '<tr><td colspan="7" class="empty">请先选择服务</td></tr>';
        return;
    }

    const list = await api('GET', `/services/${svcId}/base-params`);

    if (!list || !list.length) {
        tb.innerHTML = '<tr><td colspan="7" class="empty">暂无基础参数</td></tr>';
        return;
    }

    tb.innerHTML = list.map(p => `
        <tr>
            <td>${p.id}</td>
            <td>${p.name}</td>
            <td>${p.type}</td>
            <td>${p.paramType}</td>
            <td style="font-size:12px;color:#666">${p.example || ''}</td>
            <td style="font-size:12px;color:#666">${p.desc || ''}</td>
            <td><button class="btn-danger btn-sm" onclick="delBaseParam(${p.id})">删除</button></td>
        </tr>
    `).join('');
}

async function addBaseParam() {
    const svcId = curSvcId;
    if (!svcId) return;

    const p = {
        name: document.getElementById('bpName').value.trim(),
        type: document.getElementById('bpType').value.trim(),
        paramType: document.getElementById('bpParamType').value,
        example: document.getElementById('bpExample').value.trim(),
        desc: document.getElementById('bpDesc').value.trim()
    };

    if (!p.name) {
        toast('参数名不能为空', false);
        return;
    }

    await api('POST', `/services/${svcId}/base-params`, p);
    ['bpName', 'bpExample', 'bpDesc'].forEach(id => document.getElementById(id).value = '');
    toast('添加成功', true);
    loadBaseParams();
}

async function delBaseParam(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', '/base-params/' + id);
    toast('已删除', true);
    loadBaseParams();
}

// 启动应用
initApp();

// JSON 格式化工具
function formatJson(str) {
    if (!str) return '';
    try {
        return JSON.stringify(JSON.parse(str), null, 2);
    } catch (e) {
        return str;
    }
}

// DB 连接测试
async function testDbConnection() {
    try {
        const r = await fetch(API + '/debug/db');
        const data = await r.json();
        const msg = `DB: ${data.driver}\n状态: ${data.status}\n${data.error ? '错误: ' + data.error : '服务数量: ' + data.serviceCount}`;
        alert(msg);
    } catch (e) {
        alert('请求失败: ' + e.message);
    }
}


// ========== 测试用例管理 ==========
let curTcApiId = null;
let curTcSvcId = null;
let curEditTcId = null;

async function onTcSvcChange() {
    const svcId = document.getElementById('tcSvcSelect').value;
    curTcSvcId = svcId;

    if (!svcId) {
        document.getElementById('tcApiSelect').innerHTML = '<option value="">选择 API</option>';
        return;
    }

    const versions = await api('GET', `/services/${svcId}/versions`);
    if (!versions || !versions.length) {
        toast('该服务还没有 API 版本', false);
        return;
    }

    const latestVersion = versions[0];
    const apis = await api('GET', `/versions/${latestVersion.id}/apis`);

    const sel = document.getElementById('tcApiSelect');
    sel.innerHTML = '<option value="">选择 API</option>' +
        (apis || []).map(a => `<option value="${a.id}">${a.httpMethod} ${a.url}</option>`).join('');
}

async function loadTestCases() {
    const apiId = document.getElementById('tcApiSelect').value;
    curTcApiId = apiId;

    const tb = document.getElementById('tcList');

    if (!apiId) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">请选择 API</td></tr>';
        return;
    }

    const testCases = await api('GET', `/test-cases?apiId=${apiId}`);

    if (!testCases || !testCases.length) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">暂无测试用例</td></tr>';
        return;
    }

    tb.innerHTML = testCases.map(tc => `
        <tr>
            <td>${tc.id}</td>
            <td>${tc.name}</td>
            <td style="font-size:12px;color:#666">${tc.description || '-'}</td>
            <td style="font-size:12px;color:#999">${new Date(tc.created).toLocaleString()}</td>
            <td>
                <button class="btn-success btn-sm" onclick="executeTestCase(${tc.id})">执行</button>
                <button class="btn-default btn-sm" onclick="editTestCase(${tc.id})">编辑</button>
                <button class="btn-danger btn-sm" onclick="deleteTestCase(${tc.id})">删除</button>
            </td>
        </tr>
    `).join('');
}

function showCreateTestCase() {
    if (!curTcApiId) {
        toast('请先选择 API', false);
        return;
    }

    curEditTcId = null;
    document.getElementById('tcModalTitle').textContent = '新建测试用例';
    document.getElementById('tcName').value = '';
    document.getElementById('tcDesc').value = '';
    document.getElementById('tcParamValues').value = '';
    document.getElementById('tcAssertions').value = '';
    document.getElementById('tcModal').style.display = 'flex';
}

async function editTestCase(id) {
    curEditTcId = id;
    const tc = await api('GET', `/test-cases/${id}`);

    document.getElementById('tcModalTitle').textContent = '编辑测试用例';
    document.getElementById('tcName').value = tc.name;
    document.getElementById('tcDesc').value = tc.description || '';
    document.getElementById('tcParamValues').value = tc.paramValues || '';
    document.getElementById('tcAssertions').value = tc.assertions || '';
    document.getElementById('tcModal').style.display = 'flex';
}

async function saveTc() {
    const data = {
        serviceId: parseInt(curTcSvcId),
        apiId: parseInt(curTcApiId),
        name: document.getElementById('tcName').value.trim(),
        description: document.getElementById('tcDesc').value.trim(),
        paramValues: document.getElementById('tcParamValues').value.trim(),
        assertions: document.getElementById('tcAssertions').value.trim()
    };

    if (!data.name) {
        toast('请输入用例名称', false);
        return;
    }

    if (curEditTcId) {
        await api('PUT', `/test-cases/${curEditTcId}`, data);
        toast('更新成功', true);
    } else {
        await api('POST', '/test-cases', data);
        toast('创建成功', true);
    }

    closeTcModal();
    loadTestCases();
}

async function deleteTestCase(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', `/test-cases/${id}`);
    toast('已删除', true);
    loadTestCases();
}

async function executeTestCase(id) {
    toast('执行中...', true);
    const result = await api('POST', `/test-cases/${id}/execute`);

    const execution = result.execution;
    const statusClass = execution.status === 'success' ? 'status-success' : 'status-failed';

    let assertHtml = '';
    if (execution.assertResult) {
        const assertions = JSON.parse(execution.assertResult);
        assertHtml = '<div class="result-section"><h4>断言结果</h4><table style="font-size:12px"><thead><tr><th>类型</th><th>字段</th><th>期望</th><th>实际</th><th>结果</th></tr></thead><tbody>' +
            assertions.map(a => `<tr><td>${a.type}</td><td>${a.field || '-'}</td><td>${JSON.stringify(a.expect)}</td><td>${JSON.stringify(a.actual)}</td><td><span class="status-tag ${a.passed ? 'status-success' : 'status-failed'}">${a.passed ? '通过' : '失败'}</span></td></tr>`).join('') +
            '</tbody></table></div>';
    }

    document.getElementById('tcResultContent').innerHTML = `
        <div class="result-section">
            <h4>执行状态</h4>
            <p><span class="status-tag ${statusClass}">${execution.status}</span> 耗时: ${execution.duration}ms 状态码: ${execution.statusCode}</p>
            ${execution.errorMsg ? `<p style="color:#ff4d4f">${execution.errorMsg}</p>` : ''}
        </div>
        <div class="result-section">
            <h4>请求数据</h4>
            <pre>${JSON.stringify(JSON.parse(execution.requestData), null, 2)}</pre>
        </div>
        <div class="result-section">
            <h4>响应数据</h4>
            <pre>${formatJson(execution.responseData)}</pre>
        </div>
        ${assertHtml}
    `;

    document.getElementById('tcResultModal').style.display = 'flex';
}

function closeTcModal() {
    document.getElementById('tcModal').style.display = 'none';
}

function closeTcResultModal() {
    document.getElementById('tcResultModal').style.display = 'none';
}

// ========== 测试链管理 ==========
let curChainId = null;
let curChainSvcId = null;

async function loadTestChains() {
    const svcId = document.getElementById('chainSvcSelect').value;
    curChainSvcId = svcId;

    const tb = document.getElementById('chainList');

    if (!svcId) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">请选择服务</td></tr>';
        return;
    }

    const chains = await api('GET', `/test-chains?serviceId=${svcId}`);

    if (!chains || !chains.length) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">暂无测试链</td></tr>';
        return;
    }

    tb.innerHTML = chains.map(c => `
        <tr>
            <td>${c.id}</td>
            <td>${c.name}</td>
            <td style="font-size:12px;color:#666">${c.description || '-'}</td>
            <td style="font-size:12px;color:#999">${new Date(c.created).toLocaleString()}</td>
            <td>
                <button class="btn-default btn-sm" onclick="viewChainSteps(${c.id}, '${c.name}')">步骤</button>
                <button class="btn-success btn-sm" onclick="executeChain(${c.id})">执行</button>
                <button class="btn-danger btn-sm" onclick="deleteChain(${c.id})">删除</button>
            </td>
        </tr>
    `).join('');
}

function showCreateChain() {
    if (!curChainSvcId) {
        toast('请先选择服务', false);
        return;
    }

    document.getElementById('chainName').value = '';
    document.getElementById('chainDesc').value = '';
    document.getElementById('chainModal').style.display = 'flex';
}

async function saveChain() {
    const data = {
        serviceId: parseInt(curChainSvcId),
        name: document.getElementById('chainName').value.trim(),
        description: document.getElementById('chainDesc').value.trim()
    };

    if (!data.name) {
        toast('请输入测试链名称', false);
        return;
    }

    await api('POST', '/test-chains', data);
    toast('创建成功', true);
    closeChainModal();
    loadTestChains();
}

async function deleteChain(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', `/test-chains/${id}`);
    toast('已删除', true);
    loadTestChains();
}

async function viewChainSteps(chainId, chainName) {
    curChainId = chainId;
    document.getElementById('curChainName').textContent = chainName;
    document.getElementById('chainStepsCard').style.display = 'block';

    const steps = await api('GET', `/test-chains/${chainId}/steps`);
    const tb = document.getElementById('chainStepsList');

    if (!steps || !steps.length) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">暂无步骤，点击"添加步骤"开始配置</td></tr>';
        return;
    }

    tb.innerHTML = steps.map(s => `
        <tr>
            <td>${s.stepOrder}</td>
            <td>测试用例 #${s.testCaseId}</td>
            <td style="font-size:11px">${s.varExtract || '-'}</td>
            <td style="font-size:11px">${s.varMapping || '-'}</td>
            <td>
                <button class="btn-danger btn-sm" onclick="deleteStep(${s.id})">删除</button>
            </td>
        </tr>
    `).join('');
}

async function showAddStep() {
    if (!curChainId) return;

    const testCases = await api('GET', `/test-cases?serviceId=${curChainSvcId}`);
    const sel = document.getElementById('stepTestCase');
    sel.innerHTML = '<option value="">选择测试用例</option>' +
        (testCases || []).map(tc => `<option value="${tc.id}">${tc.name}</option>`).join('');

    document.getElementById('stepOrder').value = '1';
    document.getElementById('stepExtract').value = '';
    document.getElementById('stepMapping').value = '';
    document.getElementById('stepDesc').value = '';
    document.getElementById('stepModal').style.display = 'flex';
}

async function saveStep() {
    const data = {
        chainId: curChainId,
        testCaseId: parseInt(document.getElementById('stepTestCase').value),
        stepOrder: parseInt(document.getElementById('stepOrder').value),
        varExtract: document.getElementById('stepExtract').value.trim(),
        varMapping: document.getElementById('stepMapping').value.trim(),
        description: document.getElementById('stepDesc').value.trim()
    };

    if (!data.testCaseId) {
        toast('请选择测试用例', false);
        return;
    }

    await api('POST', '/test-chain-steps', data);
    toast('添加成功', true);
    closeStepModal();
    viewChainSteps(curChainId, document.getElementById('curChainName').textContent);
}

async function deleteStep(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', `/test-chain-steps/${id}`);
    toast('已删除', true);
    viewChainSteps(curChainId, document.getElementById('curChainName').textContent);
}

async function executeChain(id) {
    if (!confirm('确认执行测试链？')) return;
    await api('POST', `/test-chains/${id}/execute`);
    toast('测试链已开始执行，请稍后查看执行记录', true);
}

function closeChainModal() {
    document.getElementById('chainModal').style.display = 'none';
}

function closeStepModal() {
    document.getElementById('stepModal').style.display = 'none';
}

// ========== 压测管理 ==========
let curLtSvcId = null;

async function loadLoadTests() {
    const svcId = document.getElementById('ltSvcSelect').value;
    curLtSvcId = svcId;

    const tb = document.getElementById('ltList');

    if (!svcId) {
        tb.innerHTML = '<tr><td colspan="7" class="empty">请选择服务</td></tr>';
        return;
    }

    const loadTests = await api('GET', `/load-tests?serviceId=${svcId}`);

    if (!loadTests || !loadTests.length) {
        tb.innerHTML = '<tr><td colspan="7" class="empty">暂无压测任务</td></tr>';
        return;
    }

    tb.innerHTML = loadTests.map(lt => {
        const statusClass = `status-${lt.status}`;
        return `
            <tr>
                <td>${lt.id}</td>
                <td>${lt.name}</td>
                <td>${lt.concurrency}</td>
                <td>${lt.duration}s</td>
                <td><span class="status-tag ${statusClass}">${lt.status}</span></td>
                <td style="font-size:12px;color:#999">${new Date(lt.created).toLocaleString()}</td>
                <td>
                    ${lt.status === 'pending' ? `<button class="btn-success btn-sm" onclick="startLoadTest(${lt.id})">启动</button>` : ''}
                    ${lt.status === 'completed' ? `<button class="btn-default btn-sm" onclick="viewLoadTestResult(${lt.id})">查看结果</button>` : ''}
                    <button class="btn-danger btn-sm" onclick="deleteLoadTest(${lt.id})">删除</button>
                </td>
            </tr>
        `;
    }).join('');
}

async function showCreateLoadTest() {
    if (!curLtSvcId) {
        toast('请先选择服务', false);
        return;
    }

    const testCases = await api('GET', `/test-cases?serviceId=${curLtSvcId}`);
    const sel = document.getElementById('ltTestCase');
    sel.innerHTML = '<option value="">选择测试用例</option>' +
        (testCases || []).map(tc => `<option value="${tc.id}">${tc.name}</option>`).join('');

    document.getElementById('ltName').value = '';
    document.getElementById('ltConcurrency').value = '10';
    document.getElementById('ltDuration').value = '60';
    document.getElementById('ltTotalReqs').value = '0';
    document.getElementById('ltModal').style.display = 'flex';
}

async function saveLt() {
    const data = {
        serviceId: parseInt(curLtSvcId),
        testCaseId: parseInt(document.getElementById('ltTestCase').value),
        name: document.getElementById('ltName').value.trim(),
        concurrency: parseInt(document.getElementById('ltConcurrency').value),
        duration: parseInt(document.getElementById('ltDuration').value),
        totalReqs: parseInt(document.getElementById('ltTotalReqs').value)
    };

    if (!data.name) {
        toast('请输入任务名称', false);
        return;
    }

    if (!data.testCaseId) {
        toast('请选择测试用例', false);
        return;
    }

    await api('POST', '/load-tests', data);
    toast('创建成功', true);
    closeLtModal();
    loadLoadTests();
}

async function startLoadTest(id) {
    if (!confirm('确认启动压测？')) return;
    await api('POST', `/load-tests/${id}/start`);
    toast('压测已开始，请稍后查看结果', true);
    setTimeout(() => loadLoadTests(), 1000);
}

async function deleteLoadTest(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', `/load-tests/${id}`);
    toast('已删除', true);
    loadLoadTests();
}

async function viewLoadTestResult(id) {
    const result = await api('GET', `/load-tests/${id}/result`);

    document.getElementById('ltResultContent').innerHTML = `
        <div class="stat-grid">
            <div class="stat-item">
                <div class="label">总请求数</div>
                <div class="value">${result.totalRequests}</div>
            </div>
            <div class="stat-item">
                <div class="label">成功请求</div>
                <div class="value" style="color:#52c41a">${result.successRequests}</div>
            </div>
            <div class="stat-item">
                <div class="label">失败请求</div>
                <div class="value" style="color:#ff4d4f">${result.failedRequests}</div>
            </div>
            <div class="stat-item">
                <div class="label">QPS</div>
                <div class="value">${result.qps.toFixed(2)}</div>
            </div>
            <div class="stat-item">
                <div class="label">平均耗时</div>
                <div class="value">${result.avgDuration.toFixed(2)}ms</div>
            </div>
            <div class="stat-item">
                <div class="label">最小耗时</div>
                <div class="value">${result.minDuration}ms</div>
            </div>
            <div class="stat-item">
                <div class="label">最大耗时</div>
                <div class="value">${result.maxDuration}ms</div>
            </div>
            <div class="stat-item">
                <div class="label">错误率</div>
                <div class="value" style="color:${result.errorRate > 5 ? '#ff4d4f' : '#52c41a'}">${result.errorRate.toFixed(2)}%</div>
            </div>
        </div>
        <div class="result-section">
            <h4>响应时间百分位</h4>
            <div class="stat-grid">
                <div class="stat-item">
                    <div class="label">P50</div>
                    <div class="value" style="font-size:16px">${result.p50Duration}ms</div>
                </div>
                <div class="stat-item">
                    <div class="label">P90</div>
                    <div class="value" style="font-size:16px">${result.p90Duration}ms</div>
                </div>
                <div class="stat-item">
                    <div class="label">P95</div>
                    <div class="value" style="font-size:16px">${result.p95Duration}ms</div>
                </div>
                <div class="stat-item">
                    <div class="label">P99</div>
                    <div class="value" style="font-size:16px">${result.p99Duration}ms</div>
                </div>
            </div>
        </div>
    `;

    document.getElementById('ltResultModal').style.display = 'flex';
}

function closeLtModal() {
    document.getElementById('ltModal').style.display = 'none';
}

function closeLtResultModal() {
    document.getElementById('ltResultModal').style.display = 'none';
}

// ========== 签名算法管理 ==========

let editingSignAlgoId = null;

async function loadSignAlgos() {
    const algos = await api('GET', '/sign-algorithms') || [];
    const builtInInfo = await api('GET', '/sign-algorithms/builtin') || [];

    const tbody = document.getElementById('signAlgoTableBody');
    let html = '';

    // 内置算法
    builtInInfo.forEach(a => {
        html += `<tr>
            <td>-</td><td>${escapeHtml(a.name)}</td><td>内置算法</td>
            <td><span class="tag" style="background:#52c41a;color:#fff">builtin</span></td>
            <td><span class="tag" style="background:#52c41a;color:#fff">可用</span></td>
            <td>系统内置</td>
        </tr>`;
    });

    // 自定义算法
    (algos || []).forEach(a => {
        const statusTag = a.status === 'compiled' ?
            '<span class="tag" style="background:#52c41a;color:#fff">已编译</span>' :
            a.status === 'error' ?
            '<span class="tag" style="background:#ff4d4f;color:#fff">编译失败</span>' :
            '<span class="tag" style="background:#faad14;color:#fff">草稿</span>';
        html += `<tr>
            <td>${a.id}</td>
            <td><strong>${escapeHtml(a.name)}</strong></td>
            <td>${escapeHtml(a.description || '-')}</td>
            <td>自定义Go插件</td>
            <td>${statusTag}</td>
            <td>
                <button class="btn-default btn-sm" onclick="editSignAlgo(${a.id})">编辑</button>
                ${a.status !== 'compiled' ? '' : `<button class="btn-success btn-sm" onclick="recompileSignAlgo(${a.id})">重编译</button>`}
                <button class="btn-danger btn-sm" onclick="deleteSignAlgo(${a.id})">删除</button>
            </td>
        </tr>`;
    });

    if (!html) html = '<tr><td colspan="6" style="text-align:center;color:#999;padding:20px">暂无签名算法</td></tr>';
    tbody.innerHTML = html;
}

function openSignAlgoModal(id) {
    editingSignAlgoId = id;
    document.getElementById('signAlgoModalTitle').textContent = id ? '编辑签名算法' : '新建签名算法';
    document.getElementById('signCompileResult').style.display = 'none';

    if (id) {
        api('GET', `/sign-algorithms/${id}`).then(a => {
            document.getElementById('signAlgoName').value = a.name || '';
            document.getElementById('signAlgoDesc').value = a.description || '';
            document.getElementById('signAlgoCode').value = a.goCode || '';
        });
    } else {
        document.getElementById('signAlgoName').value = '';
        document.getElementById('signAlgoDesc').value = '';
        document.getElementById('signAlgoCode').value = '';
    }

    document.getElementById('signAlgoModal').style.display = 'flex';
}

function editSignAlgo(id) {
    openSignAlgoModal(id);
}

async function saveSignAlgorithm() {
    const name = document.getElementById('signAlgoName').value.trim();
    if (!name) {
        toast('请输入算法名称', false);
        return;
    }

    const data = {
        name: name,
        description: document.getElementById('signAlgoDesc').value.trim(),
        goCode: document.getElementById('signAlgoCode').value,
    };

    if (editingSignAlgoId) {
        await api('PUT', `/sign-algorithms/${editingSignAlgoId}`, data);
    } else {
        await api('POST', '/sign-algorithms', data);
    }

    document.getElementById('signAlgoModal').style.display = 'none';
    loadSignAlgos();
    toast('保存成功', true);
}

async function compileSignAlgorithm() {
    const name = document.getElementById('signAlgoName').value.trim();
    if (!name) {
        toast('请先输入算法名称', false);
        return;
    }

    // 先保存
    const data = {
        name,
        goCode: document.getElementById('signAlgoCode').value
    };
    let algo;
    if (editingSignAlgoId) {
        algo = await api('PUT', `/sign-algorithms/${editingSignAlgoId}`, data);
    } else {
        algo = await api('POST', '/sign-algorithms', data);
        editingSignAlgoId = algo.id;
    }

    const btn = document.getElementById('compileBtn');
    btn.disabled = true;
    btn.textContent = '编译中...';

    try {
        const result = await api('POST', `/sign-algorithms/${algo.id}/compile`);
        const el = document.getElementById('signCompileResult');
        el.style.display = 'block';

        if (result.status === 'compiled') {
            el.style.background = '#f6ffed';
            el.style.border = '1px solid #b7eb8f';
            el.innerHTML = `<div style="color:#389e0d;font-weight:bold">✅ 编译成功!</div>
                <pre style="font-size:11px;margin-top:4px">${escapeHtml(result.output || '')}</pre>`;
        } else {
            el.style.background = '#fff2f0';
            el.style.border = '1px solid #ffccc7';
            el.innerHTML = `<div style="color:#cf1322;font-weight:bold">❌ 编译失败</div>
                <pre style="font-size:11px;margin-top:4px;color:#cf1322">${escapeHtml(result.compileErr || '未知错误')}</pre>`;
        }
        loadSignAlgos();
    } catch (err) {
        toast('编译请求失败: ' + err.message, false);
    } finally {
        btn.disabled = false;
        btn.textContent = '编译测试';
    }
}

async function recompileSignAlgo(id) {
    editingSignAlgoId = id;
    const a = await api('GET', `/sign-algorithms/${id}`);
    document.getElementById('signAlgoName').value = a.name;
    document.getElementById('signAlgoDesc').value = a.description || '';
    document.getElementById('signAlgoCode').value = a.goCode || '';
    document.getElementById('signAlgoModal').style.display = 'flex';
    compileSignAlgorithm();
}

async function deleteSignAlgo(id) {
    if (!confirm('确认删除此签名算法？')) return;
    await api('DELETE', `/sign-algorithms/${id}`);
    loadSignAlgos();
    toast('已删除', true);
}

async function loadAdminUsers() {
    if (!currentUser || currentUser.role !== 'admin') return;
    const [users, services] = await Promise.all([api('GET', '/admin/users'), api('GET', '/services')]);
    const container = document.getElementById('adminUserList');
    if (!container) return;
    container.innerHTML = users.map(user => {
        const assigned = new Set(user.serviceIds || []);
        const projects = services.map(service => `
            <label class="permission-project">
                <input type="checkbox" value="${service.id}" ${assigned.has(service.id) ? 'checked' : ''}>
                <span>${escapeHtml(service.name)}</span>
            </label>`).join('');
        return `<section class="permission-user" data-user-id="${user.id}">
            <div class="permission-user-head">
                <div><strong>${escapeHtml(user.username)}</strong><small>#${user.id}</small></div>
                <div class="permission-controls">
                    <select class="permission-role" ${user.id === currentUser.id ? 'disabled' : ''}>
                        <option value="user" ${user.role === 'user' ? 'selected' : ''}>普通用户</option>
                        <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>管理员</option>
                    </select>
                    <label><input class="permission-enabled" type="checkbox" ${user.enabled ? 'checked' : ''} ${user.id === currentUser.id ? 'disabled' : ''}> 启用</label>
                    <button class="btn-primary btn-sm" onclick="saveUserPermission(${user.id})">保存</button>
                </div>
            </div>
            <div class="permission-projects">${user.role === 'admin' ? '<span class="permission-all">自动拥有全部项目</span>' : projects || '<span class="permission-all">暂无项目可分配</span>'}</div>
        </section>`;
    }).join('');
}

async function saveUserPermission(userId) {
    const section = document.querySelector(`.permission-user[data-user-id="${userId}"]`);
    const role = section.querySelector('.permission-role').value;
    const enabled = section.querySelector('.permission-enabled').checked;
    const serviceIds = Array.from(section.querySelectorAll('.permission-project input:checked')).map(el => Number(el.value));
    await api('PUT', `/admin/users/${userId}`, {role, enabled, serviceIds});
    toast('权限已保存', true);
    loadAdminUsers();
}

// ========== 接口身份编辑（描述、签名） ==========
async function editApiIdentity(identityId, url, method) {
    const identity = await api('GET', `/api-identities/${identityId}`);
    if (!identity) {
        toast('获取接口信息失败', false);
        return;
    }

    const algos = await api('GET', '/sign-algorithms');
    const algoOptions = (algos || []).map(a => `<option value="${a.id}" ${identity.signAlgorithmId == a.id ? 'selected' : ''}>${a.name}</option>`).join('');

    const modal = document.createElement('div');
    modal.id = 'apiIdentityModal';
    modal.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:10000';
    modal.innerHTML = `
        <div style="background:#fff;border-radius:8px;padding:24px;width:500px;max-height:80vh;overflow-y:auto;box-shadow:0 4px 20px rgba(0,0,0,0.2)">
            <h3 style="margin:0 0 16px 0;font-size:16px">编辑接口信息</h3>
            <div style="margin-bottom:8px;color:#666;font-size:12px">${method} ${escapeHtml(url)}</div>
            <div style="margin-bottom:12px">
                <label style="display:block;margin-bottom:4px;font-size:13px;font-weight:500">别名</label>
                <input type="text" id="editIdAlias" value="${escapeHtml(identity.alias || '')}" placeholder="接口别名" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
            </div>
            <div style="margin-bottom:12px">
                <label style="display:block;margin-bottom:4px;font-size:13px;font-weight:500">描述</label>
                <textarea id="editIdDesc" placeholder="接口描述" rows="3" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px;resize:vertical">${escapeHtml(identity.description || '')}</textarea>
            </div>
            <div style="margin-bottom:12px;padding:12px;background:#f9f9f9;border-radius:4px;border:1px solid #e8e8e8">
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
                    <input type="checkbox" id="editIdSignEnabled" ${identity.signEnabled ? 'checked' : ''} onchange="document.getElementById('editIdSignArea').style.display=this.checked?'block':'none'">
                    <span style="font-weight:500">启用签名</span>
                </label>
                <div id="editIdSignArea" style="${identity.signEnabled ? '' : 'display:none'}">
                    <div style="margin-bottom:8px">
                        <label style="display:block;margin-bottom:4px;font-size:12px">签名算法</label>
                        <select id="editIdSignAlgo" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                            <option value="">不使用自定义算法</option>
                            ${algoOptions}
                        </select>
                    </div>
                    <div style="margin-bottom:8px">
                        <label style="display:block;margin-bottom:4px;font-size:12px">参与签名的参数（逗号分隔）</label>
                        <input type="text" id="editIdSignParams" value="${escapeHtml(identity.signParams || '')}" placeholder="token,timestamp,nonce" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                    </div>
                    <div style="margin-bottom:8px">
                        <label style="display:block;margin-bottom:4px;font-size:12px">签名 Header 名称</label>
                        <input type="text" id="editIdSignHeader" value="${escapeHtml(identity.signHeaderName || '')}" placeholder="X-Sign" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                    </div>
                    <label style="display:flex;align-items:center;gap:6px;font-size:12px">
                        <input type="checkbox" id="editIdSignSort" ${identity.signSort ? 'checked' : ''}> 参数按 key 排序后拼接
                    </label>
                </div>
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end">
                <button onclick="document.getElementById('apiIdentityModal').remove()" style="padding:8px 16px;border:1px solid #d9d9d9;border-radius:4px;cursor:pointer">取消</button>
                <button onclick="saveApiIdentity(${identityId})" style="padding:8px 16px;background:#1890ff;color:#fff;border:none;border-radius:4px;cursor:pointer">保存</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.remove();
    });
}

async function saveApiIdentity(identityId) {
    const data = {
        alias: document.getElementById('editIdAlias').value.trim(),
        description: document.getElementById('editIdDesc').value.trim(),
        signEnabled: document.getElementById('editIdSignEnabled').checked,
        signAlgorithmId: document.getElementById('editIdSignAlgo').value ? parseInt(document.getElementById('editIdSignAlgo').value) : null,
        signParams: document.getElementById('editIdSignParams').value.trim(),
        signHeaderName: document.getElementById('editIdSignHeader').value.trim(),
        signSort: document.getElementById('editIdSignSort').checked,
    };
    try {
        await api('PUT', `/api-identities/${identityId}`, data);
        toast('保存成功', true);
        document.getElementById('apiIdentityModal').remove();
        loadVersionApis();
        if (typeof loadFlowApis === 'function') loadFlowApis();
    } catch (e) {
        toast('保存失败: ' + e.message, false);
    }
}

// ==================== 接口浏览器 ====================

let explorerGroups = []; // 原始分组数据
let explorerBaseParams = [];
let explorerSvcId = null;

async function onExplorerSvcChange() {
    const sel = document.getElementById('explorerSvcSelect');
    explorerSvcId = sel.value;
    const label = document.getElementById('explorerVersionLabel');
    const content = document.getElementById('explorerContent');

    if (!explorerSvcId) {
        label.textContent = '';
        content.innerHTML = '<div class="card"><div class="empty">请先选择服务</div></div>';
        return;
    }

    label.textContent = '加载中...';
    const versions = await api('GET', `/services/${explorerSvcId}/versions`);
    if (!versions || !versions.length) {
        label.textContent = '';
        content.innerHTML = '<div class="card"><div class="empty">该服务还没有同步过 API</div></div>';
        return;
    }

    const latest = versions[0];
    label.textContent = `版本: #${latest.id}  (${new Date(latest.created).toLocaleString()})  共 ${latest.apiCount} 个接口`;

    explorerGroups = await api('GET', `/versions/${latest.id}/apis`) || [];
    explorerBaseParams = await api('GET', `/services/${explorerSvcId}/base-params`) || [];

    // 获取服务信息用于拼接 baseUrl
    const services = await api('GET', '/services');
    allServices = services || [];
    const svc = getServiceById(explorerSvcId);
    explorerBaseUrl = getServiceRuntimeBaseUrl(svc, getCurrentEnvironmentName());

    filterExplorerApis();
}

let explorerBaseUrl = '';

function refreshExplorerRuntimeEnvironment() {
    const svc = getServiceById(explorerSvcId);
    explorerBaseUrl = getServiceRuntimeBaseUrl(svc, getCurrentEnvironmentName());
}

function filterExplorerApis() {
    const kw = (document.getElementById('explorerSearch').value || '').toLowerCase();
    const content = document.getElementById('explorerContent');

    let totalCount = 0;
    let html = '';

    for (const group of explorerGroups) {
        const records = (group.records || []).filter(a => {
            if (!kw) return true;
            return (a.url || '').toLowerCase().includes(kw) ||
                (a.methodName || '').toLowerCase().includes(kw) ||
                (a.controller || '').toLowerCase().includes(kw) ||
                (a.alias || '').toLowerCase().includes(kw);
        });
        if (records.length === 0) continue;
        totalCount += records.length;

        html += `<div class="card" style="margin-bottom:12px">
            <div class="card-title" style="cursor:pointer;user-select:none" onclick="toggleExplorerGroup(this)">
                <span class="ctrl-arrow" style="display:inline-block;transition:transform .2s;margin-right:6px">▶</span>
                ${escapeHtml(group.controller)}
                <span style="font-weight:400;color:#999;font-size:12px;margin-left:8px">${records.length} 个接口</span>
            </div>
            <div class="explorer-group-body" style="display:none">
                ${records.map(a => renderExplorerApiItem(a)).join('')}
            </div>
        </div>`;
    }

    if (!totalCount) {
        content.innerHTML = '<div class="card"><div class="empty">无匹配接口</div></div>';
    } else {
        content.innerHTML = html;
    }
}

function toggleExplorerGroup(titleEl) {
    const body = titleEl.nextElementSibling;
    const arrow = titleEl.querySelector('.ctrl-arrow');
    if (body.style.display === 'none') {
        body.style.display = '';
        arrow.style.transform = 'rotate(90deg)';
    } else {
        body.style.display = 'none';
        arrow.style.transform = '';
    }
}

function renderExplorerApiItem(a) {
    const m = (a.httpMethod || 'GET').split(',')[0].trim().toUpperCase();
    const base = explorerBaseUrl.replace(/\/+$/, '');
    const fullUrl = base + '/' + (a.url || '').replace(/^\/+/, '');
    const signBadge = a.signEnabled ? ' <span style="background:#f6ffed;color:#389e0d;font-size:10px;padding:1px 4px;border-radius:2px;border:1px solid #b7eb8f">🔐签名</span>' : '';
    const alias = a.alias ? `<span style="color:#1890ff;font-size:11px;margin-left:8px">${escapeHtml(a.alias)}</span>` : '';
    const desc = a.description ? `<div style="color:#999;font-size:11px;padding:2px 0 0 0">${escapeHtml(a.description)}</div>` : '';

    return `
    <div style="border:1px solid #f0f0f0;border-radius:6px;margin-bottom:8px;overflow:hidden">
        <div style="display:flex;align-items:center;padding:10px 14px;cursor:pointer;background:#fff;gap:8px" onclick="toggleExplorerDetail(this)">
            <span class="tag tag-${m.toLowerCase()}" style="min-width:50px;text-align:center">${escapeHtml(a.httpMethod || m)}</span>
            <div style="flex:1;min-width:0">
                <div style="font-family:monospace;font-size:13px;color:#333;word-break:break-all">${escapeHtml(a.url)}${alias}${signBadge}</div>
                <div style="font-size:11px;color:#999;margin-top:2px">${escapeHtml(a.controller)}.${escapeHtml(a.methodName)}()</div>
                ${desc}
            </div>
            <button class="btn-sm" style="padding:3px 8px;font-size:11px;white-space:nowrap" onclick="event.stopPropagation();editExplorerApi(${a.apiIdentityId}, ${a.id})">编辑</button>
            <span class="ctrl-arrow" style="color:#999;font-size:12px;transition:transform .2s">▶</span>
        </div>
        <div class="explorer-api-detail" style="display:none" data-record-id="${a.id}"></div>
    </div>`;
}

function toggleExplorerDetail(headerEl) {
    const detailEl = headerEl.nextElementSibling;
    const arrow = headerEl.querySelector('.ctrl-arrow');
    if (detailEl.style.display === 'none') {
        detailEl.style.display = '';
        arrow.style.transform = 'rotate(90deg)';
        if (detailEl.innerHTML.trim() === '') {
            const recordId = parseInt(detailEl.getAttribute('data-record-id'));
            const record = findExplorerRecord(recordId);
            renderExplorerDetail(detailEl, record);
        }
    } else {
        detailEl.style.display = 'none';
        arrow.style.transform = '';
    }
}

function findExplorerRecord(recordId) {
    for (const g of explorerGroups) {
        for (const r of (g.records || [])) {
            if (r.id === recordId) return r;
        }
    }
    return null;
}

function renderExplorerDetail(el, record) {
    if (!record) {
        el.innerHTML = '<div style="padding:12px;color:#999">数据不存在</div>';
        return;
    }

    let params = [];
    try {
        params = JSON.parse(record.paramsJson || '[]');
    } catch (e) {}
    let bodyFields = [];
    try {
        bodyFields = (record.bodyJson && record.bodyJson !== 'null') ? JSON.parse(record.bodyJson) : [];
    } catch (e) {}
    let returnFields = [];
    try {
        returnFields = (record.returnJson && record.returnJson !== 'null') ? JSON.parse(record.returnJson) : [];
    } catch (e) {}

    const base = explorerBaseUrl.replace(/\/+$/, '');
    const fullUrl = base + '/' + (record.url || '').replace(/^\/+/, '');

    let html = '<div style="padding:14px 16px;background:#fafafa;border-top:1px solid #f0f0f0;display:flex;flex-direction:column;gap:14px">';

    // 请求地址
    html += `<div>
        <div style="font-weight:600;font-size:12px;margin-bottom:6px;color:#555">📍 请求地址</div>
        <div style="background:#fff;border:1px solid #e8e8e8;border-radius:4px;padding:8px 12px;font-family:monospace;font-size:12px;color:#333;word-break:break-all">${escapeHtml(fullUrl)}</div>
    </div>`;

    // 请求参数
    const queryParams = params.filter(p => p.paramType === 'query');
    const headerParams = params.filter(p => p.paramType === 'header');
    const pathParams = params.filter(p => p.paramType === 'path');
    const bpQuery = explorerBaseParams.filter(p => p.paramType === 'query');
    const bpHeader = explorerBaseParams.filter(p => p.paramType === 'header');

    if (queryParams.length > 0 || bpQuery.length > 0) {
        html += renderExplorerParamTable('Query 参数', queryParams, bpQuery);
    }
    if (headerParams.length > 0 || bpHeader.length > 0) {
        html += renderExplorerParamTable('Header 参数', headerParams, bpHeader);
    }
    if (pathParams.length > 0) {
        html += renderExplorerParamTable('Path 参数', pathParams, []);
    }

    // Body 结构
    if (bodyFields.length > 0) {
        html += `<div>
            <div style="font-weight:600;font-size:12px;margin-bottom:6px;color:#555">📦 请求体结构</div>
            ${renderExplorerFieldTable(bodyFields)}
        </div>`;
    }

    // 返回值
    html += `<div>
        <div style="font-weight:600;font-size:12px;margin-bottom:6px;color:#555">📤 返回类型: <code style="background:#e6f7ff;padding:2px 6px;border-radius:3px;font-size:11px">${escapeHtml(record.returnType || '')}</code></div>
        ${returnFields.length > 0 ? renderExplorerFieldTable(returnFields) : '<div style="color:#999;font-size:12px">无返回字段信息</div>'}
    </div>`;

    if (params.length === 0 && bodyFields.length === 0 && returnFields.length === 0 && explorerBaseParams.length === 0) {
        html += '<div style="color:#999;font-size:12px">该接口暂无参数和返回值信息</div>';
    }

    html += '</div>';
    el.innerHTML = html;
}

function renderExplorerParamTable(title, apiParams, baseParams) {
    const merged = [...apiParams];
    baseParams.forEach(bp => {
        if (!merged.find(p => p.name === bp.name)) merged.push({
            ...bp,
            _isGlobal: true
        });
    });
    if (merged.length === 0) return '';

    return `<div>
        <div style="font-weight:600;font-size:12px;margin-bottom:6px;color:#555">📋 ${escapeHtml(title)}</div>
        <table style="width:100%;border-collapse:collapse;font-size:11px">
            <tr style="background:#f5f5f5">
                <th style="padding:5px 8px;text-align:left;border:1px solid #e8e8e8">参数名</th>
                <th style="padding:5px 8px;text-align:left;border:1px solid #e8e8e8">类型</th>
                <th style="padding:5px 8px;text-align:left;border:1px solid #e8e8e8">必填</th>
                <th style="padding:5px 8px;text-align:left;border:1px solid #e8e8e8">说明</th>
            </tr>
            ${merged.map(p => {
                const bg = p._isGlobal ? 'background:#e6f7ff' : '';
                const tag = p._isGlobal ? ' <span style="background:#1890ff;color:#fff;font-size:9px;padding:0 3px;border-radius:2px">全局</span>' : '';
                return `<tr style="${bg}">
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;font-family:monospace;color:#389e0d">${escapeHtml(p.name || '')}${tag}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;font-family:monospace;color:#666">${escapeHtml(p.type || '')}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8">${p.required ? '<span style="color:#f5222d">是</span>' : '<span style="color:#999">否</span>'}</td>
                    <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#999">${escapeHtml(p.description || p.desc || '')}</td>
                </tr>`;
            }).join('')}
        </table>
    </div>`;
}

function renderExplorerFieldTable(fields) {
    return `<table style="width:100%;border-collapse:collapse;font-size:11px">
        <tr style="background:#f5f5f5">
            <th style="padding:5px 8px;text-align:left;border:1px solid #e8e8e8">字段</th>
            <th style="padding:5px 8px;text-align:left;border:1px solid #e8e8e8">类型</th>
            <th style="padding:5px 8px;text-align:left;border:1px solid #e8e8e8">说明</th>
        </tr>
        ${renderExplorerFieldRows(fields, 0)}
    </table>`;
}

function renderExplorerFieldRows(fields, depth) {
    if (!fields) return '';
    const indent = depth * 14;
    return fields.map(f => {
        const prefix = depth > 0 ? '&nbsp;'.repeat(depth * 2) + '<span style="color:#ccc">└</span> ' : '';
        const bg = depth % 2 === 1 ? 'background:#fafafa' : '';
        let html = `<tr style="${bg}">
            <td style="padding:4px 8px;border:1px solid #e8e8e8;font-family:monospace;color:#389e0d;padding-left:${8 + indent}px">${prefix}${escapeHtml(f.name || '')}</td>
            <td style="padding:4px 8px;border:1px solid #e8e8e8;font-family:monospace;color:#666">${escapeHtml(f.type || '')}</td>
            <td style="padding:4px 8px;border:1px solid #e8e8e8;color:#999">${escapeHtml(f.description || '')}</td>
        </tr>`;
        if (f.children && f.children.length > 0) {
            html += renderExplorerFieldRows(f.children, depth + 1);
        }
        return html;
    }).join('');
}

// 编辑接口 - 带签名参数勾选
async function editExplorerApi(identityId, recordId) {
    const identity = await api('GET', `/api-identities/${identityId}`);
    if (!identity) {
        toast('获取接口信息失败', false);
        return;
    }

    const record = findExplorerRecord(recordId);
    let params = [];
    try {
        params = JSON.parse(record.paramsJson || '[]');
    } catch (e) {}
    let bodyFields = [];
    try {
        bodyFields = (record.bodyJson && record.bodyJson !== 'null') ? JSON.parse(record.bodyJson) : [];
    } catch (e) {}

    // 已选中的签名参数
    const signParamSet = new Set((identity.signParams || '').split(',').map(s => s.trim()).filter(Boolean));

    const algos = await api('GET', '/sign-algorithms');
    const algoOptions = (algos || []).map(a =>
        `<option value="${a.id}" ${identity.signAlgorithmId == a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`
    ).join('');

    // 收集所有可选参数
    const allParams = [];
    params.forEach(p => {
        if (p.name) allParams.push({
            name: p.name,
            type: p.paramType,
            dataType: p.type
        });
    });
    bodyFields.forEach(f => {
        if (f.name) allParams.push({
            name: f.name,
            type: 'body',
            dataType: f.type
        });
    });
    explorerBaseParams.forEach(p => {
        if (p.name && !allParams.find(a => a.name === p.name)) {
            allParams.push({
                name: p.name,
                type: p.paramType,
                dataType: p.type
            });
        }
    });

    const paramCheckboxes = allParams.length > 0 ? allParams.map(p => {
        const checked = signParamSet.has(p.name) ? 'checked' : '';
        return `<label style="display:inline-flex;align-items:center;gap:4px;margin:3px 8px 3px 0;font-size:12px;cursor:pointer;padding:3px 6px;border:1px solid #e8e8e8;border-radius:3px;background:${checked ? '#f6ffed' : '#fff'}">
            <input type="checkbox" class="sign-param-cb" value="${escapeHtml(p.name)}" ${checked} onchange="this.parentElement.style.background=this.checked?'#f6ffed':'#fff'">
            <span style="font-family:monospace;color:#333">${escapeHtml(p.name)}</span>
            <span style="color:#999;font-size:10px">${escapeHtml(p.type)}</span>
        </label>`;
    }).join('') : '<div style="color:#999;font-size:12px">该接口无可选参数</div>';

    const modal = document.createElement('div');
    modal.id = 'explorerEditModal';
    modal.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:10000';
    modal.innerHTML = `
        <div style="background:#fff;border-radius:8px;padding:24px;width:560px;max-height:85vh;overflow-y:auto;box-shadow:0 4px 20px rgba(0,0,0,0.2)">
            <h3 style="margin:0 0 12px 0;font-size:16px">编辑接口</h3>
            <div style="margin-bottom:12px;color:#666;font-size:12px;font-family:monospace">${escapeHtml(identity.httpMethod)} ${escapeHtml(identity.url)}</div>

            <div style="margin-bottom:12px">
                <label style="display:block;margin-bottom:4px;font-size:13px;font-weight:500">别名</label>
                <input type="text" id="expEditAlias" value="${escapeHtml(identity.alias || '')}" placeholder="接口别名" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
            </div>
            <div style="margin-bottom:12px">
                <label style="display:block;margin-bottom:4px;font-size:13px;font-weight:500">描述</label>
                <textarea id="expEditDesc" placeholder="接口描述" rows="2" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px;resize:vertical">${escapeHtml(identity.description || '')}</textarea>
            </div>

            <div style="padding:14px;background:#f9f9f9;border-radius:6px;border:1px solid #e8e8e8;margin-bottom:12px">
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:10px;cursor:pointer">
                    <input type="checkbox" id="expEditSignEnabled" ${identity.signEnabled ? 'checked' : ''} onchange="document.getElementById('expEditSignArea').style.display=this.checked?'block':'none'">
                    <span style="font-weight:600;font-size:13px">🔐 启用签名</span>
                </label>
                <div id="expEditSignArea" style="${identity.signEnabled ? '' : 'display:none'}">
                    <div style="margin-bottom:10px">
                        <label style="display:block;margin-bottom:4px;font-size:12px;font-weight:500">签名算法</label>
                        <select id="expEditSignAlgo" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                            <option value="">不使用自定义算法</option>
                            ${algoOptions}
                        </select>
                    </div>
                    <div style="margin-bottom:10px">
                        <label style="display:block;margin-bottom:6px;font-size:12px;font-weight:500">参与签名的参数 <span style="color:#999;font-weight:400">（勾选参与签名的参数）</span></label>
                        <div style="display:flex;flex-wrap:wrap;padding:8px;background:#fff;border:1px solid #e8e8e8;border-radius:4px;min-height:36px">
                            ${paramCheckboxes}
                        </div>
                    </div>
                    <div style="margin-bottom:10px">
                        <label style="display:block;margin-bottom:4px;font-size:12px;font-weight:500">签名 Header 名称</label>
                        <input type="text" id="expEditSignHeader" value="${escapeHtml(identity.signHeaderName || '')}" placeholder="X-Sign" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                    </div>
                    <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
                        <input type="checkbox" id="expEditSignSort" ${identity.signSort ? 'checked' : ''}> 参数按 key 排序后拼接
                    </label>
                </div>
            </div>

            <div style="display:flex;gap:8px;justify-content:flex-end">
                <button onclick="document.getElementById('explorerEditModal').remove()" style="padding:8px 16px;border:1px solid #d9d9d9;border-radius:4px;cursor:pointer;background:#fff">取消</button>
                <button onclick="saveExplorerApi(${identityId}, ${recordId})" style="padding:8px 16px;background:#1890ff;color:#fff;border:none;border-radius:4px;cursor:pointer">保存</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.remove();
    });
}

async function saveExplorerApi(identityId, recordId) {
    // 收集勾选的签名参数
    const cbs = document.querySelectorAll('#explorerEditModal .sign-param-cb:checked');
    const signParams = Array.from(cbs).map(cb => cb.value).join(',');

    const data = {
        alias: document.getElementById('expEditAlias').value.trim(),
        description: document.getElementById('expEditDesc').value.trim(),
        signEnabled: document.getElementById('expEditSignEnabled').checked,
        signAlgorithmId: document.getElementById('expEditSignAlgo').value ? parseInt(document.getElementById('expEditSignAlgo').value) : null,
        signParams: signParams,
        signHeaderName: document.getElementById('expEditSignHeader').value.trim(),
        signSort: document.getElementById('expEditSignSort').checked,
    };
    try {
        await api('PUT', `/api-identities/${identityId}`, data);
        toast('保存成功', true);
        document.getElementById('explorerEditModal').remove();
        // 刷新数据
        onExplorerSvcChange();
    } catch (e) {
        toast('保存失败: ' + e.message, false);
    }
}

async function editApiIdentity(identityId, url, method) {
    const identity = await api('GET', `/api-identities/${identityId}`);
    if (!identity) {
        toast('获取接口信息失败', false);
        return;
    }
    const scripts = await api('GET', '/sign-algorithms?scriptType=sign') || [];
    const scriptOptions = scripts.map((item) => `<option value="${item.id}" ${identity.signScriptId == item.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('');
    let selectedFields = [];
    try {
        selectedFields = JSON.parse(identity.signFieldConfig || '[]');
    } catch (e) {}

    const modal = document.createElement('div');
    modal.id = 'apiIdentityModal';
    modal.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:10000';
    modal.innerHTML = `
        <div style="background:#fff;border-radius:8px;padding:24px;width:720px;max-height:85vh;overflow-y:auto;box-shadow:0 4px 20px rgba(0,0,0,0.2)">
            <h3 style="margin:0 0 16px 0;font-size:16px">接口签名配置</h3>
            <div style="margin-bottom:8px;color:#666;font-size:12px">${escapeHtml(method)} ${escapeHtml(url)}</div>
            <div style="margin-bottom:12px">
                <label style="display:block;margin-bottom:4px;font-size:13px;font-weight:500">别名</label>
                <input type="text" id="editIdAlias" value="${escapeHtml(identity.alias || '')}" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
            </div>
            <div style="margin-bottom:12px">
                <label style="display:block;margin-bottom:4px;font-size:13px;font-weight:500">描述</label>
                <textarea id="editIdDesc" rows="3" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px;resize:vertical">${escapeHtml(identity.description || '')}</textarea>
            </div>
            <div style="margin-bottom:12px;padding:12px;background:#f9f9f9;border-radius:4px;border:1px solid #e8e8e8">
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
                    <input type="checkbox" id="editIdSignEnabled" ${identity.signEnabled ? 'checked' : ''} onchange="document.getElementById('editIdSignArea').style.display=this.checked?'block':'none'">
                    <span style="font-weight:500">启用签名</span>
                </label>
                <div id="editIdSignArea" style="${identity.signEnabled ? '' : 'display:none'}">
                    <div style="margin-bottom:8px">
                        <label style="display:block;margin-bottom:4px;font-size:12px">签名脚本</label>
                        <select id="editIdSignScript" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                            <option value="">请选择脚本</option>
                            ${scriptOptions}
                        </select>
                    </div>
                    <div style="margin-bottom:8px">
                        <label style="display:block;margin-bottom:4px;font-size:12px">参与字段模式</label>
                        <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:6px"><input type="radio" name="editIdFieldMode" value="all" ${!identity.signFieldMode || identity.signFieldMode === 'all' ? 'checked' : ''}> 全部字段参与签名</label>
                        <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:6px"><input type="radio" name="editIdFieldMode" value="selected" ${identity.signFieldMode === 'selected' ? 'checked' : ''}> 仅指定字段参与签名</label>
                        <textarea id="editIdFieldConfig" rows="5" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-family:Consolas, Monaco, monospace;font-size:12px;resize:vertical">${escapeHtml(JSON.stringify(selectedFields))}</textarea>
                    </div>
                    <div style="display:flex;gap:8px">
                        <div style="flex:1">
                            <label style="display:block;margin-bottom:4px;font-size:12px">签名写入位置</label>
                            <select id="editIdTargetType" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                                <option value="header" ${(identity.signTargetType || 'header') === 'header' ? 'selected' : ''}>Header</option>
                                <option value="query" ${identity.signTargetType === 'query' ? 'selected' : ''}>Query</option>
                                <option value="body" ${identity.signTargetType === 'body' ? 'selected' : ''}>Body</option>
                            </select>
                        </div>
                        <div style="flex:1">
                            <label style="display:block;margin-bottom:4px;font-size:12px">签名写入字段</label>
                            <input type="text" id="editIdTargetField" value="${escapeHtml(identity.signTargetField || identity.signHeaderName || 'X-Sign')}" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                        </div>
                    </div>
                </div>
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end">
                <button onclick="document.getElementById('apiIdentityModal').remove()" style="padding:8px 16px;border:1px solid #d9d9d9;border-radius:4px;cursor:pointer">取消</button>
                <button onclick="saveApiIdentity(${identityId})" style="padding:8px 16px;background:#1890ff;color:#fff;border:none;border-radius:4px;cursor:pointer">保存</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
}

async function saveApiIdentity(identityId) {
    const fieldModeEl = document.querySelector('input[name="editIdFieldMode"]:checked');
    const data = {
        alias: document.getElementById('editIdAlias').value.trim(),
        description: document.getElementById('editIdDesc').value.trim(),
        signEnabled: document.getElementById('editIdSignEnabled').checked,
        signScriptId: document.getElementById('editIdSignScript').value ? parseInt(document.getElementById('editIdSignScript').value) : null,
        signFieldMode: fieldModeEl ? fieldModeEl.value : 'all',
        signFieldConfig: document.getElementById('editIdFieldConfig').value.trim() || '[]',
        signTargetType: document.getElementById('editIdTargetType').value,
        signTargetField: document.getElementById('editIdTargetField').value.trim()
    };
    try {
        await api('PUT', `/api-identities/${identityId}`, data);
        toast('保存成功', true);
        document.getElementById('apiIdentityModal').remove();
        if (typeof loadVersionApis === 'function') loadVersionApis();
        if (typeof loadFlowApis === 'function') loadFlowApis();
    } catch (e) {
        toast('保存失败: ' + e.message, false);
    }
}

editingSignAlgoId = null;

function getScriptTypeLabel(scriptType) {
    return scriptType === 'variable' ? '变量脚本' : '签名脚本';
}

function getScriptCodeHint(scriptType) {
    if (scriptType === 'variable') {
        return [
            '// 支持在代码顶部声明 import，例如：import "time"',
            '// context map[string]interface{}',
            '// 可从 context["vars"] / context["paramValues"] / context["response"] 读取上下文',
            '// 将结果赋给 result，可返回单值或对象',
            'result = map[string]interface{}{"timestamp": nowMilliseconds()}'
        ].join('\n');
    }
    return [
        '// 支持在代码顶部声明 import，例如：import "time"',
        '// params map[string]string',
        '// 将签名结果赋给 result',
        'result = sha256Hex(md5Hex(sortedParamString(params, "&", "=")))'
    ].join('\n');
}

async function loadSignAlgos() {
    const scriptType = document.getElementById('signScriptTypeFilter')?.value || '';
    const query = scriptType ? `?scriptType=${scriptType}` : '';
    const scripts = await api('GET', `/sign-algorithms${query}`) || [];
    const tbody = document.getElementById('signAlgoTableBody');
    if (!tbody) return;
    if (!scripts.length) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#999;padding:20px">暂无脚本</td></tr>';
        return;
    }
    tbody.innerHTML = scripts.map((item) => {
        const statusTag = item.status === 'compiled'
            ? '<span class="tag" style="background:#52c41a;color:#fff">已编译</span>'
            : item.status === 'error'
                ? '<span class="tag" style="background:#ff4d4f;color:#fff">编译失败</span>'
                : '<span class="tag" style="background:#faad14;color:#fff">草稿</span>';
        return `<tr>
            <td>${item.id}</td>
            <td><strong>${escapeHtml(item.name)}</strong></td>
            <td>${getScriptTypeLabel(item.scriptType || 'sign')}</td>
            <td>${escapeHtml(item.description || '-')}</td>
            <td>${statusTag}</td>
            <td>
                <button class="btn-default btn-sm" onclick="editSignAlgo(${item.id})">编辑</button>
                <button class="btn-success btn-sm" onclick="recompileSignAlgo(${item.id})">编译</button>
                <button class="btn-danger btn-sm" onclick="deleteSignAlgo(${item.id})">删除</button>
            </td>
        </tr>`;
    }).join('');
}

function chooseScriptCodeFile() {
    document.getElementById('signAlgoCodeFile')?.click();
}

async function onScriptCodeFileChange(event) {
    const file = event.target.files[0];
    if (!file) return;
    const fileName = String(file.name || '').toLowerCase();
    const typeSelect = document.getElementById('signAlgoType');
    if (typeSelect) {
        if (fileName.endsWith('.variable.go')) {
            typeSelect.value = 'variable';
        } else if (fileName.endsWith('.sign.go')) {
            typeSelect.value = 'sign';
        }
        syncScriptEditorHint();
    }
    document.getElementById('signAlgoCode').value = await file.text();
}

function syncScriptEditorHint() {
    const type = document.getElementById('signAlgoType')?.value || 'sign';
    const hint = document.getElementById('signAlgoCodeHint');
    if (hint) hint.textContent = getScriptCodeHint(type);
}

function openSignAlgoModal(id) {
    editingSignAlgoId = id || null;
    document.getElementById('signAlgoModalTitle').textContent = id ? '编辑 Go 计算脚本' : '新建 Go 计算脚本';
    document.getElementById('signCompileResult').style.display = 'none';
    document.getElementById('signAlgoType').onchange = syncScriptEditorHint;
    if (id) {
        api('GET', `/sign-algorithms/${id}`).then((item) => {
            document.getElementById('signAlgoName').value = item.name || '';
            document.getElementById('signAlgoDesc').value = item.description || '';
            document.getElementById('signAlgoType').value = item.scriptType || 'sign';
            document.getElementById('signAlgoCode').value = item.goCode || '';
            syncScriptEditorHint();
        });
    } else {
        document.getElementById('signAlgoName').value = '';
        document.getElementById('signAlgoDesc').value = '';
        document.getElementById('signAlgoType').value = 'sign';
        document.getElementById('signAlgoCode').value = '';
        syncScriptEditorHint();
    }
    document.getElementById('signAlgoModal').style.display = 'flex';
}

function editSignAlgo(id) {
    openSignAlgoModal(id);
}

async function saveSignAlgorithm() {
    const name = document.getElementById('signAlgoName').value.trim();
    if (!name) {
        toast('请输入脚本名称', false);
        return;
    }
    const data = {
        name,
        description: document.getElementById('signAlgoDesc').value.trim(),
        scriptType: document.getElementById('signAlgoType').value,
        goCode: document.getElementById('signAlgoCode').value
    };
    if (editingSignAlgoId) await api('PUT', `/sign-algorithms/${editingSignAlgoId}`, data);
    else await api('POST', '/sign-algorithms', data);
    document.getElementById('signAlgoModal').style.display = 'none';
    loadSignAlgos();
    toast('保存成功', true);
}

async function compileSignAlgorithm() {
    const name = document.getElementById('signAlgoName').value.trim();
    if (!name) {
        toast('请先输入脚本名称', false);
        return;
    }
    const data = {
        name,
        description: document.getElementById('signAlgoDesc').value.trim(),
        scriptType: document.getElementById('signAlgoType').value,
        goCode: document.getElementById('signAlgoCode').value
    };
    let script;
    if (editingSignAlgoId) script = await api('PUT', `/sign-algorithms/${editingSignAlgoId}`, data);
    else {
        script = await api('POST', '/sign-algorithms', data);
        editingSignAlgoId = script.id;
    }
    const btn = document.getElementById('compileBtn');
    btn.disabled = true;
    btn.textContent = '编译中...';
    try {
        const result = await api('POST', `/sign-algorithms/${script.id}/compile`);
        const el = document.getElementById('signCompileResult');
        el.style.display = 'block';
        if (result.status === 'compiled') {
            el.style.background = '#f6ffed';
            el.style.border = '1px solid #b7eb8f';
            el.innerHTML = `<div style="color:#389e0d;font-weight:bold">编译成功</div><pre style="font-size:11px;margin-top:4px">${escapeHtml(result.output || '')}</pre>`;
            if (result.script && result.script.id) editingSignAlgoId = result.script.id;
        } else {
            el.style.background = '#fff2f0';
            el.style.border = '1px solid #ffccc7';
            el.innerHTML = `<div style="color:#cf1322;font-weight:bold">编译失败</div><pre style="font-size:11px;margin-top:4px;color:#cf1322">${escapeHtml(result.compileErr || '未知错误')}</pre>`;
        }
        loadSignAlgos();
    } finally {
        btn.disabled = false;
        btn.textContent = '编译测试';
    }
}

async function recompileSignAlgo(id) {
    openSignAlgoModal(id);
    setTimeout(() => compileSignAlgorithm(), 0);
}

async function deleteSignAlgo(id) {
    if (!confirm('确认删除这个脚本吗？')) return;
    await api('DELETE', `/sign-algorithms/${id}`);
    loadSignAlgos();
    toast('已删除', true);
}
