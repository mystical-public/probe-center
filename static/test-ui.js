// 测试相关全局变量
let currentTestService = null;
let currentTestApi = null;
let allTestApis = [];
let testUiVariableScripts = [];

function refreshTestRuntimeEnvironment() {
    if (!currentTestService || !currentTestService.id || typeof getServiceById !== 'function' || typeof getServiceRuntimeBaseUrl !== 'function') return;
    const svc = getServiceById(currentTestService.id);
    if (!svc) return;
    currentTestService = {
        ...currentTestService,
        name: svc.name,
        baseUrl: getServiceRuntimeBaseUrl(svc, typeof getCurrentEnvironmentName === 'function' ? getCurrentEnvironmentName() : '')
    };
}

function getStableTestPanelHost() {
    return document.getElementById('testPanelHost') || document.getElementById('page-test-detail');
}

function getTestPanel() {
    return document.getElementById('testPanel');
}

function restoreTestPanelToHost() {
    const testPanel = getTestPanel();
    const host = getStableTestPanelHost();
    if (testPanel && host && testPanel.parentElement !== host) {
        host.appendChild(testPanel);
    }
    return testPanel;
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function toggleApiGroup(header) {
    const items = header.nextElementSibling;
    const isCollapsed = header.classList.contains('collapsed');
    if (isCollapsed) {
        header.classList.remove('collapsed');
        items.classList.remove('collapsed');
    } else {
        header.classList.add('collapsed');
        items.classList.add('collapsed');
    }
}

// ========== 测试服务列表 ==========
async function loadTestServices() {
    // 如果有全局服务，直接进入测试详情
    if (globalService) {
        const runtimeUrl = typeof getGlobalRuntimeBaseUrl === 'function' ? getGlobalRuntimeBaseUrl() : (globalService.testBaseUrl || globalService.baseUrl);
        enterTestDetail(globalService.id, globalService.name, runtimeUrl);
        return;
    }

    const services = await api('GET', '/services');
    if (Array.isArray(services) && typeof allServices !== 'undefined') allServices = services;
    const grid = document.getElementById('testServiceGrid');

    if (!services || !services.length) {
        grid.innerHTML = '<div class="empty">暂无服务</div>';
        return;
    }

    // 获取每个服务的 API 数量
    const servicesWithStats = await Promise.all(services.map(async (svc) => {
        const versions = await api('GET', `/services/${svc.id}/versions`);
        const apiCount = versions && versions.length > 0 ? versions[0].apiCount : 0;
        return {
            ...svc,
            apiCount
        };
    }));

    grid.innerHTML = servicesWithStats.map(svc => {
        const testUrl = typeof getServiceRuntimeBaseUrl === 'function' ? getServiceRuntimeBaseUrl(svc, typeof getCurrentEnvironmentName === 'function' ? getCurrentEnvironmentName() : '') : (svc.testBaseUrl || svc.baseUrl);
        return `
        <div class="service-card" onclick="enterTestDetail(${svc.id}, '${svc.name}', '${testUrl}')">
            <div class="service-name">${svc.name}</div>
            <div class="service-url">${testUrl}</div>
            <div class="service-stats">
                <div class="stat"><span>📡</span><span>${svc.apiCount} 个接口</span></div>
            </div>
        </div>`;
    }).join('');
}

// ========== 测试详情页 ==========
async function enterTestDetail(serviceId, serviceName, baseUrl) {
    currentTestService = {
        id: serviceId,
        name: serviceName,
        baseUrl: baseUrl
    };
    refreshTestRuntimeEnvironment();
    document.getElementById('testDetailServiceName').textContent = serviceName;

    // 切换页面
    navigate('test-detail', null);

    // 加载 API 列表
    await loadTestApis(serviceId);

    updateGlobalTestUserDisplay();
}

function backToTestServices() {
    currentTestService = null;
    currentTestApi = null;
    const testPanel = restoreTestPanelToHost();
    if (testPanel) testPanel.style.display = 'none';
    navigate('test-services', document.querySelector('[data-page="test-services"]'));
}

async function loadTestApis(serviceId) {
    const versions = await api('GET', `/services/${serviceId}/versions`);
    if (!versions || !versions.length) {
        document.getElementById('testApiList').innerHTML = '<div class="empty">该服务还没有 API 版本</div>';
        return;
    }

    const latestVersion = versions[0];
    allTestApis = await api('GET', `/versions/${latestVersion.id}/apis/flat`) || [];
    filterTestApis();
}

function filterTestApis() {
    restoreTestPanelToHost();

    const kw = (document.getElementById('testApiSearch').value || '').toLowerCase();
    const method = document.getElementById('testApiMethodFilter').value;

    const filtered = allTestApis.filter(a => {
        if (method && (a.httpMethod || '').toUpperCase() !== method) return false;
        if (kw && !(a.url || '').toLowerCase().includes(kw) &&
            !(a.controller || '').toLowerCase().includes(kw)) return false;
        return true;
    });

    const listEl = document.getElementById('testApiList');

    if (!filtered.length) {
        listEl.innerHTML = '<div class="empty">无匹配接口</div>';
        return;
    }

    // 按 Controller 分组
    const groups = {};
    filtered.forEach(a => {
        const ctrl = a.controller || '未知';
        if (!groups[ctrl]) groups[ctrl] = [];
        groups[ctrl].push(a);
    });

    listEl.innerHTML = Object.entries(groups).map(([ctrl, apis]) => {
        const items = apis.map(a => {
            const m = (a.httpMethod || 'GET').toUpperCase();
            const base = (currentTestService && currentTestService.baseUrl) || '';
            const fullUrl = base.replace(/\/+$/, '') + '/' + (a.url || '').replace(/^\/+/, '');
            const desc = a.description || '';
            const signBadge = a.signEnabled ? ' 🔐' : '';
            return `
                <div class="api-item" onclick="selectTestApi(${a.id}, this)">
                    <div class="api-header">
                        <span class="tag tag-${m.toLowerCase()}">${m}</span>
                        <span class="api-url">${escapeHtml(a.url)}${signBadge}</span>
                        <button class="btn-sm" style="margin-left:auto;padding:1px 5px;font-size:10px" onclick="event.stopPropagation();editApiIdentity(${a.apiIdentityId}, '${escapeHtml(a.url)}', '${m}')">编辑</button>
                    </div>
                    ${desc ? `<div style="color:#999;font-size:11px;padding:0 4px">${escapeHtml(desc)}</div>` : ''}
                    <div class="api-meta">${escapeHtml(a.methodName)}</div>
                    <div class="api-full-url">${escapeHtml(fullUrl)}</div>
                </div>
            `;
        }).join('');
        return `
            <div class="api-group">
                <div class="api-group-header collapsed" onclick="toggleApiGroup(this)">
                    <span class="arrow">▶</span>
                    <span>${escapeHtml(ctrl)}</span>
                    <span style="margin-left:auto;color:#999;font-size:11px">${apis.length} 个接口</span>
                </div>
                <div class="api-group-items collapsed">
                    ${items}
                </div>
            </div>
        `;
    }).join('');
}

async function selectTestApi(apiId, itemEl) {
    const apiData = allTestApis.find(a => a.id === apiId);
    if (!apiData) return;

    const testPanel = restoreTestPanelToHost();
    if (!testPanel) return;
    const isSameApi = currentTestApi && currentTestApi.id === apiId;
    const isOpen = !!(testPanel && testPanel.style.display !== 'none' && itemEl && itemEl.classList.contains('active'));
    if (isSameApi && isOpen) {
        closeTestPanel();
        currentTestApi = null;
        return;
    }

    currentTestApi = apiData;
    await loadTestUiVariableScripts();

    // 高亮选中的 API
    document.querySelectorAll('.api-item').forEach(el => el.classList.remove('active'));
    if (itemEl) itemEl.classList.add('active');

    if (itemEl && testPanel) {
        itemEl.insertAdjacentElement('afterend', testPanel);
        testPanel.classList.add('inline-test-panel');
    }
    testPanel.style.display = 'block';
    document.getElementById('testApiTitle').textContent = `${apiData.httpMethod} ${apiData.url}`;

    // 渲染参数表单
    renderParamForm(apiData);

    renderSignConfig(apiData);

    fillTestUserParams();

    // 清空断言
    document.getElementById('assertionList').innerHTML = '';

    // 隐藏结果
    document.getElementById('testResult').style.display = 'none';

}

function renderParamForm(apiData) {
    const formEl = document.getElementById('testParamForm');
    let html = '';

    // 解析参数
    const params = JSON.parse(apiData.paramsJson || '[]') || [];
    const bodyFields = JSON.parse(apiData.bodyJson || '[]') || [];

    // Headers
    const headerParams = params.filter(p => p.paramType === 'header');
    if (headerParams.length > 0) {
        html += '<div class="param-section">';
        html += '<div class="param-section-title">Headers</div>';
        headerParams.forEach(p => {
            html += renderParamRow(p, 'header');
        });
        html += '</div>';
    }

    // Path 参数
    const pathParams = params.filter(p => p.paramType === 'path');
    if (pathParams.length > 0) {
        html += '<div class="param-section">';
        html += '<div class="param-section-title">Path 参数</div>';
        pathParams.forEach(p => {
            html += renderParamRow(p, 'path');
        });
        html += '</div>';
    }

    // Query 参数
    const queryParams = params.filter(p => p.paramType === 'query');
    if (queryParams.length > 0) {
        html += '<div class="param-section">';
        html += '<div class="param-section-title">Query 参数</div>';
        queryParams.forEach(p => {
            html += renderParamRow(p, 'query');
        });
        html += '</div>';
    }

    // Body 参数
    if (bodyFields.length > 0) {
        html += '<div class="param-section">';
        html += '<div class="param-section-title">Body 参数</div>';
        bodyFields.forEach(field => {
            html += renderFieldRows(field, 'body', 0);
        });
        html += '</div>';
    }

    formEl.innerHTML = html || '<div class="empty">该接口无参数</div>';

    // 添加自定义参数区域
    addCustomParamSection(formEl);
}

function renderParamRow(param, prefix, level = 0) {
    const id = `param_${prefix}_${param.name}`;
    const required = param.required ? '<span class="required">*</span>' : '';
    const type = param.type ? `<span class="type">[${param.type}]</span>` : '';
    const example = param.example || '';
    const desc = param.desc || param.description || '';

    let html = `
        <div class="param-row quick-config-row nested-${level}" data-param-name="${param.name}" data-param-type="${prefix}">
            <div class="param-label">
                ${param.name} ${required} ${type}
            </div>
            <select class="quick-value-type" onchange="onQuickValueTypeChange(this)">
                <option value="value">固定值</option>
                <option value="variable">变量</option>
                <option value="script">计算脚本</option>
            </select>
            <input type="text" class="param-input quick-value-input" id="${id}" 
                   placeholder="${example}" 
                   data-param-name="${param.name}"
                   data-param-type="${prefix}">
            <select class="quick-var-name" style="display:none">
                ${getTuKnownVarOptions('')}
            </select>
            <select class="quick-script-id" style="display:none">
                ${getTuScriptOptions('')}
            </select>
        </div>
    `;

    if (desc) {
        html += `<div class="param-desc">${desc}</div>`;
    }

    return html;
}

function renderFieldRows(field, prefix, level) {
    let html = '';
    const id = `param_${prefix}_${field.name}`;
    const required = field.required ? '<span class="required">*</span>' : '';
    const type = field.type ? `<span class="type">[${field.type}]</span>` : '';
    const desc = field.desc || field.description || '';

    // 如果有子字段，显示为对象
    if (field.children && field.children.length > 0) {
        html += `
            <div class="param-row nested-${level}">
                <div class="param-label">
                    ${field.name} ${required} ${type}
                </div>
                <span style="color:#999;font-size:12px">对象类型，包含 ${field.children.length} 个字段</span>
            </div>
        `;
        if (desc) {
            html += `<div class="param-desc">${desc}</div>`;
        }

        // 递归渲染子字段
        field.children.forEach(child => {
            html += renderFieldRows(child, `${prefix}.${field.name}`, level + 1);
        });
    } else {
        // 普通字段
        html += `
            <div class="param-row quick-config-row nested-${level}" data-param-name="${field.name}" data-param-type="${prefix}">
                <div class="param-label">
                    ${field.name} ${required} ${type}
                </div>
                <select class="quick-value-type" onchange="onQuickValueTypeChange(this)">
                    <option value="value">固定值</option>
                    <option value="variable">变量</option>
                    <option value="script">计算脚本</option>
                </select>
                <input type="text" class="param-input quick-value-input" id="${id}" 
                       placeholder="${field.type || ''}"
                       data-param-name="${field.name}"
                       data-param-type="${prefix}">
                <select class="quick-var-name" style="display:none">
                    ${getTuKnownVarOptions('')}
                </select>
                <select class="quick-script-id" style="display:none">
                    ${getTuScriptOptions('')}
                </select>
            </div>
        `;
        if (desc) {
            html += `<div class="param-desc">${desc}</div>`;
        }
    }

    return html;
}

// ========== 测试用户（全局） ==========
function updateGlobalTestUserDisplay() {
    const infoEl = document.getElementById('globalTestUserInfo');
    const nameEl = document.getElementById('globalTestUserName');
    const headersEl = document.getElementById('globalTestUserHeaders');
    const paramsEl = document.getElementById('globalTestUserParams');
    if (!infoEl) return;

    if (!globalTestUser) {
        infoEl.style.display = 'none';
        return;
    }

    nameEl.textContent = globalTestUser.name;
    let headersHtml = '';
    if (globalTestUser.headers) {
        const headers = JSON.parse(globalTestUser.headers);
        const items = Object.entries(headers).map(([k, v]) => `<span style="margin-right:12px"><b>${k}:</b> ${v}</span>`).join('');
        headersHtml = `<div style="margin-bottom:6px"><b>Headers:</b> ${items}</div>`;
    }
    let paramsHtml = '';
    if (globalTestUser.params) {
        const params = JSON.parse(globalTestUser.params);
        const items = Object.entries(params).map(([k, v]) => `<span style="margin-right:12px"><b>${k}:</b> ${v}</span>`).join('');
        paramsHtml = `<div><b>通用参数:</b> ${items}</div>`;
    }
    headersEl.innerHTML = headersHtml;
    paramsEl.innerHTML = paramsHtml;
    infoEl.style.display = 'block';
}

function fillTestUserParams() {
    if (!globalTestUser) return;
    if (globalTestUser.headers) {
        const headers = JSON.parse(globalTestUser.headers);
        Object.keys(headers).forEach(key => {
            const input = document.querySelector(`[data-param-type="header"][data-param-name="${key}"]`);
            if (input) input.value = headers[key];
        });
    }
    if (globalTestUser.params) {
        const params = JSON.parse(globalTestUser.params);
        Object.keys(params).forEach(key => {
            const inputs = document.querySelectorAll(`[data-param-name="${key}"]`);
            inputs.forEach(input => {
                if (!input.value) input.value = params[key];
            });
        });
    }
}

// ========== 断言管理 ==========
function addAssertion() {
    const listEl = document.getElementById('assertionList');
    const index = listEl.children.length;

    const html = `
        <div class="assertion-item" data-index="${index}">
            <select class="assertion-type" onchange="onAssertionTypeChange(${index})">
                <option value="statusCode">状态码</option>
                <option value="fieldExists">字段存在</option>
                <option value="fieldEquals">字段值等于</option>
                <option value="fieldContains">字段包含</option>
                <option value="fieldType">字段类型</option>
            </select>
            <input type="text" class="assertion-field" placeholder="字段路径（如 data.user.id）" style="flex:1">
            <input type="text" class="assertion-expect" placeholder="期望值" style="flex:1">
            <button class="btn-danger btn-sm" onclick="removeAssertion(${index})">删除</button>
        </div>
    `;

    listEl.insertAdjacentHTML('beforeend', html);
}

function onAssertionTypeChange(index) {
    const item = document.querySelector(`[data-index="${index}"]`);
    const type = item.querySelector('.assertion-type').value;
    const fieldInput = item.querySelector('.assertion-field');
    const expectInput = item.querySelector('.assertion-expect');

    if (type === 'statusCode') {
        fieldInput.style.display = 'none';
        expectInput.placeholder = '期望状态码（如 200）';
    } else if (type === 'fieldExists') {
        fieldInput.style.display = 'block';
        expectInput.style.display = 'none';
    } else {
        fieldInput.style.display = 'block';
        expectInput.style.display = 'block';

        if (type === 'fieldType') {
            expectInput.placeholder = '期望类型（string/number/boolean/array/object）';
        } else {
            expectInput.placeholder = '期望值';
        }
    }
}

function removeAssertion(index) {
    const item = document.querySelector(`[data-index="${index}"]`);
    if (item) item.remove();
}

// ========== 执行测试 ==========
async function executeTest() {
    if (!currentTestApi) return;

    // 收集参数（优先使用预览面板中的参数）
    const paramValues = collectParamValues();

    // 收集断言
    const assertions = [];
    document.querySelectorAll('.assertion-item').forEach(item => {
        const type = item.querySelector('.assertion-type').value;
        const field = item.querySelector('.assertion-field').value.trim();
        const expect = item.querySelector('.assertion-expect').value.trim();

        if (type === 'statusCode' && expect) {
            assertions.push({
                type,
                expect: parseInt(expect)
            });
        } else if (type === 'fieldExists' && field) {
            assertions.push({
                type,
                field
            });
        } else if (field && expect) {
            assertions.push({
                type,
                field,
                expect
            });
        }
    });

    const testUserId = globalTestUser ? globalTestUser.id : 0;

    const testData = {
        apiId: currentTestApi.id,
        serviceId: currentTestService.id,
        environment: typeof getCurrentEnvironmentName === 'function' ? getCurrentEnvironmentName() : '',
        testUserId: testUserId,
        paramValues: JSON.stringify(paramValues),
        assertions: assertions.length > 0 ? JSON.stringify(assertions) : ''
    };

    toast('执行中...', true);

    try {
        const result = await executeProbeTest(testData);
        displayTestResult(result);
    } catch (err) {
        toast('执行失败: ' + err.message, false);
    }
}

// ========== 请求预览 ==========
function previewRequest() {
    if (!currentTestApi) return;

    const previewEl = document.getElementById('requestPreview');
    previewEl.style.display = 'block';

    // 收集当前表单中的参数
    const paramValues = collectParamValues();
    const baseURL = currentTestService.baseUrl || '';

    // 构建URL
    let url = baseURL.replace(/\/+$/, '') + '/' + (currentTestApi.url || '').replace(/^\/+/, '');

    // 替换路径参数
    if (paramValues.path) {
        for (const [k, v] of Object.entries(paramValues.path)) {
            url = url.replace(`{${k}}`, String(v));
        }
    }

    // 添加query参数
    let queryParts = [];
    if (paramValues.query) {
        for (const [k, v] of Object.entries(paramValues.query)) {
            queryParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
        }
    }

    document.getElementById('previewUrl').value = queryParts.length > 0 ?
        (url + '?' + queryParts.join('&')) :
        url;
    document.getElementById('previewMethod').value = (currentTestApi.httpMethod || 'GET').toUpperCase();

    // 渲染Headers
    renderPreviewHeaders(paramValues.header || {});

    // 渲染Query Params
    renderPreviewQueryParams(paramValues.query || {});

    // 渲染Body
    const bodySection = document.getElementById('previewBodySection');
    const bodyEl = document.getElementById('previewBody');
    if (paramValues.body && Object.keys(paramValues.body).length > 0) {
        bodySection.style.display = 'block';
        bodyEl.value = JSON.stringify(paramValues.body, null, 2);
    } else {
        bodySection.style.display = 'none';
    }

    // 滚动到预览面板
    previewEl.scrollIntoView({
        behavior: 'smooth'
    });
}

function hidePreview() {
    document.getElementById('requestPreview').style.display = 'none';
}

function collectParamValues() {
    const paramValues = {};

    // 先从预览面板收集（如果已打开）
    const previewVisible = document.getElementById('requestPreview').style.display !== 'none';

    if (previewVisible) {
        // 从预览面板的Headers收集
        const headers = {};
        document.querySelectorAll('#previewHeaders .preview-kv-row').forEach(row => {
            const key = row.querySelector('.pv-key').value.trim();
            const val = row.querySelector('.pv-value').value.trim();
            if (key) headers[key] = val;
        });
        if (Object.keys(headers).length > 0) paramValues['header'] = headers;

        // 从预览面板的Query收集
        const queryParams = {};
        document.querySelectorAll('#previewQueryParams .preview-kv-row').forEach(row => {
            const key = row.querySelector('.pv-key').value.trim();
            const val = row.querySelector('.pv-value').value.trim();
            if (key) queryParams[key] = val;
        });
        if (Object.keys(queryParams).length > 0) paramValues['query'] = queryParams;

        // 从预览面板的Body收集
        const bodyText = document.getElementById('previewBody').value.trim();
        if (bodyText) {
            try {
                paramValues['body'] = JSON.parse(bodyText);
            } catch (e) {
                console.warn('Body JSON 解析失败，使用原始值');
            }
        }

        // 从预览面板收集Path（从URL中解析）
        const urlValue = document.getElementById('previewUrl').value;
        const pathParams = extractPathParams(urlValue, currentTestApi.url || '');
        if (Object.keys(pathParams).length > 0) paramValues['path'] = pathParams;
    } else {
        // 从原始表单收集
        document.querySelectorAll('.quick-config-row').forEach(row => {
            const name = row.dataset.paramName;
            const type = row.dataset.paramType;
            const valueType = row.querySelector('.quick-value-type')?.value || 'value';
            let value = '';
            if (valueType === 'script') {
                const scriptId = parseInt(row.querySelector('.quick-script-id')?.value) || 0;
                if (scriptId) value = { type: 'script', scriptId };
            } else if (valueType === 'variable') {
                const varName = row.querySelector('.quick-var-name')?.value.trim() || '';
                if (varName) value = toTuVarPlaceholder(varName);
            } else {
                value = row.querySelector('.quick-value-input')?.value.trim() || '';
            }

            if (value) {
                if (!paramValues[type]) paramValues[type] = {};

                if (type.startsWith('body.')) {
                    const parts = type.split('.');
                    let obj = paramValues;
                    for (let i = 0; i < parts.length; i++) {
                        const part = parts[i];
                        if (i === parts.length - 1) {
                            if (!obj[part]) obj[part] = {};
                            obj[part][name] = value;
                        } else {
                            if (!obj[part]) obj[part] = {};
                            obj = obj[part];
                        }
                    }
                } else {
                    paramValues[type][name] = value;
                }
            }
        });

        // 收集自定义参数
        document.querySelectorAll('.custom-param-row').forEach(row => {
            const name = row.querySelector('.custom-param-name').value.trim();
            const valueType = row.querySelector('.custom-value-type')?.value || 'value';
            const type = row.querySelector('.custom-param-type').value;
            let value = '';
            if (valueType === 'script') {
                const scriptId = parseInt(row.querySelector('.custom-script-id')?.value) || 0;
                if (scriptId) value = { type: 'script', scriptId };
            } else if (valueType === 'variable') {
                const varName = row.querySelector('.custom-var-name')?.value.trim() || '';
                if (varName) value = toTuVarPlaceholder(varName);
            } else {
                value = row.querySelector('.custom-param-value').value.trim();
            }
            if (name && value) {
                if (!paramValues[type]) paramValues[type] = {};
                paramValues[type][name] = value;
            }
        });
    }

    return paramValues;
}

function renderPreviewHeaders(headers) {
    const container = document.getElementById('previewHeaders');
    container.innerHTML = '';

    if (!headers || Object.keys(headers).length === 0) {
        container.innerHTML = '<div style="color:#999;font-size:12px;padding:4px 0">暂无 Headers</div>';
        addPreviewHeader();
        return;
    }

    for (const [key, value] of Object.entries(headers)) {
        addPreviewHeader(key, value);
    }
    addPreviewHeader();
}

function renderPreviewQueryParams(params) {
    const container = document.getElementById('previewQueryParams');
    container.innerHTML = '';

    if (!params || Object.keys(params).length === 0) {
        container.innerHTML = '<div style="color:#999;font-size:12px;padding:4px 0">暂无 Query 参数</div>';
        addPreviewQueryParam();
        return;
    }

    for (const [key, value] of Object.entries(params)) {
        addPreviewQueryParam(key, value);
    }
    addPreviewQueryParam();
}

function addPreviewHeader(key = '', value = '') {
    const container = document.getElementById('previewHeaders');

    // 移除空提示
    const emptyHint = container.querySelector('div[style*="color:#999"]');
    if (emptyHint && emptyHint.textContent.includes('暂无')) emptyHint.remove();

    const html = `
        <div class="preview-kv-row" style="display:flex;gap:8px;margin-bottom:6px;align-items:center">
            <input type="text" class="pv-key" placeholder="Header 名称" value="${key}" 
                   style="flex:1;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
            <input type="text" class="pv-value" placeholder="值" value="${value}" 
                   style="flex:2;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
            <button class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:3px 6px;font-size:11px">×</button>
        </div>
    `;
    container.insertAdjacentHTML('beforeend', html);
}

function addPreviewQueryParam(key = '', value = '') {
    const container = document.getElementById('previewQueryParams');

    // 移除空提示
    const emptyHint = container.querySelector('div[style*="color:#999"]');
    if (emptyHint && emptyHint.textContent.includes('暂无')) emptyHint.remove();

    const html = `
        <div class="preview-kv-row" style="display:flex;gap:8px;margin-bottom:6px;align-items:center">
            <input type="text" class="pv-key" placeholder="参数名" value="${key}" 
                   style="flex:1;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
            <input type="text" class="pv-value" placeholder="值" value="${value}" 
                   style="flex:2;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
            <button class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:3px 6px;font-size:11px">×</button>
        </div>
    `;
    container.insertAdjacentHTML('beforeend', html);
}

// ========== 自定义参数（可选 query/header/body）==========

let customParamCounter = 0;

function addCustomParamSection(formEl) {
    const section = document.createElement('div');
    section.className = 'param-section';
    section.style.marginTop = '16px';
    section.style.paddingTop = '12px';
    section.style.borderTop = '1px dashed #d9d9d9';
    section.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div class="param-section-title" style="margin:0">自定义参数</div>
            <button class="btn-default btn-sm" onclick="addCustomParamRow()">+ 添加参数</button>
        </div>
        <div id="customParamList"></div>
    `;
    formEl.appendChild(section);
}

function addCustomParamRow(name = '', value = '', type = 'query') {
    customParamCounter++;
    const list = document.getElementById('customParamList');
    const row = document.createElement('div');
    row.className = 'custom-param-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center';
    row.innerHTML = `
        <select class="custom-param-type" style="width:90px;padding:5px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;flex-shrink:0">
            <option value="query" ${type === 'query' ? 'selected' : ''}>Query</option>
            <option value="header" ${type === 'header' ? 'selected' : ''}>Header</option>
            <option value="body" ${type === 'body' ? 'selected' : ''}>Body</option>
        </select>
        <input type="text" class="custom-param-name" placeholder="参数名" value="${escapeHtml(name)}"
               style="flex:1;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <input type="text" class="custom-param-value" placeholder="值" value="${escapeHtml(value)}"
               style="flex:2;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <button class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:3px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    list.appendChild(row);
}

function extractPathParams(fullUrl, templateUrl) {
    const params = {};

    // 简单提取路径参数：从模板中找到 {xxx} 格式，然后从完整URL中匹配
    const pathParamNames = (templateUrl.match(/\{[^}]+\}/g) || []).map(s => s.slice(1, -1));

    if (pathParamNames.length === 0) return params;

    // 尝试从URL中提取路径参数值
    const urlParts = fullUrl.split('?')[0].split('/');
    const templateParts = templateUrl.split('/');

    for (let i = 0; i < templateParts.length; i++) {
        const part = templateParts[i];
        if (part.startsWith('{') && part.endsWith('}')) {
            const paramName = part.slice(1, -1);
            if (urlParts[i]) {
                params[paramName] = decodeURIComponent(urlParts[i]);
            }
        }
    }

    return params;
}

function displayTestResult(result) {
    const resultEl = document.getElementById('testResult');
    const execution = result.execution || result;

    const statusClass = execution.status === 'success' ? 'status-success' : 'status-failed';

    let assertHtml = '';
    if (execution.assertResult) {
        const assertions = JSON.parse(execution.assertResult);
        assertHtml = `
            <div class="result-section">
                <h4>断言结果</h4>
                <table style="font-size:12px">
                    <thead>
                        <tr><th>类型</th><th>字段</th><th>期望</th><th>实际</th><th>结果</th></tr>
                    </thead>
                    <tbody>
                        ${assertions.map(a => `
                            <tr>
                                <td>${a.type}</td>
                                <td>${a.field || '-'}</td>
                                <td>${JSON.stringify(a.expect)}</td>
                                <td>${JSON.stringify(a.actual)}</td>
                                <td><span class="status-tag ${a.passed ? 'status-success' : 'status-failed'}">${a.passed ? '通过' : '失败'}</span></td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    resultEl.innerHTML = `
        <div class="result-section">
            <h4>执行状态</h4>
            <p>
                <span class="status-tag ${statusClass}">${execution.status}</span> 
                耗时: ${execution.duration}ms 
                状态码: ${execution.statusCode}
            </p>
            ${execution.errorMsg ? `<p style="color:#ff4d4f">${execution.errorMsg}</p>` : ''}
        </div>
        <div class="result-section">
            <h4>请求数据</h4>
            <pre>${JSON.stringify(JSON.parse(execution.requestData || '{}'), null, 2)}</pre>
        </div>
        <div class="result-section">
            <h4>响应数据</h4>
            <pre>${formatJson(execution.responseData)}</pre>
        </div>
        ${assertHtml}
    `;

    resultEl.style.display = 'block';
}

async function saveAsTestCase() {
    const name = prompt('请输入测试用例名称：');
    if (!name) return;

    // 收集参数
    const paramValues = {};
    document.querySelectorAll('.param-input').forEach(input => {
        const name = input.dataset.paramName;
        const type = input.dataset.paramType;
        const value = input.value.trim();
        if (value) {
            if (!paramValues[type]) paramValues[type] = {};
            paramValues[type][name] = value;
        }
    });

    // 收集断言
    const assertions = [];
    document.querySelectorAll('.assertion-item').forEach(item => {
        const type = item.querySelector('.assertion-type').value;
        const field = item.querySelector('.assertion-field').value.trim();
        const expect = item.querySelector('.assertion-expect').value.trim();

        if (type === 'statusCode' && expect) {
            assertions.push({
                type,
                expect: parseInt(expect)
            });
        } else if (type === 'fieldExists' && field) {
            assertions.push({
                type,
                field
            });
        } else if (field && expect) {
            assertions.push({
                type,
                field,
                expect
            });
        }
    });

    const testUserId = globalTestUser ? globalTestUser.id : 0;

    const data = {
        serviceId: currentTestService.id,
        apiId: currentTestApi.id,
        environment: typeof getCurrentEnvironmentName === 'function' ? getCurrentEnvironmentName() : '',
        testUserId: testUserId,
        name: name,
        paramValues: JSON.stringify(paramValues),
        assertions: assertions.length > 0 ? JSON.stringify(assertions) : ''
    };

    await api('POST', '/test-cases', data);
    toast('保存成功', true);
}

function closeTestPanel() {
    const testPanel = restoreTestPanelToHost();
    if (testPanel) {
        testPanel.style.display = 'none';
        testPanel.classList.remove('inline-test-panel');
    }
    document.querySelectorAll('.api-item').forEach(el => el.classList.remove('active'));
    currentTestApi = null;
}

function renderSignConfig(apiData) {
    let container = document.getElementById('signConfigContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'signConfigContainer';
        const formEl = document.getElementById('testParamForm');
        formEl.parentNode.insertBefore(container, formEl.nextSibling);
    }

    const signEnabled = apiData.signEnabled || false;
    const signParams = apiData.signParams || '';
    const signHeaderName = apiData.signHeaderName || '';
    const signSort = apiData.signSort || false;

    container.innerHTML = `
        <div style="margin-top:16px;padding:12px;background:#f0f5ff;border:1px solid #adc6ff;border-radius:4px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <label style="font-weight:600;color:#0050b1">🔐 签名配置</label>
                <button class="btn-default btn-sm" onclick="editApiIdentity(${apiData.apiIdentityId}, '${escapeHtml(apiData.url)}', '${(apiData.httpMethod || 'GET').toUpperCase()}')">编辑签名</button>
            </div>
            ${signEnabled
                ? `<div style="font-size:12px;color:#389e0d">✅ 签名已启用 | 参数: ${escapeHtml(signParams || '无')} | Header: ${escapeHtml(signHeaderName || 'X-Sign')} | 排序: ${signSort ? '是' : '否'}</div>`
                : `<div style="font-size:12px;color:#999">未启用签名</div>`
            }
        </div>
    `;
}

// ========== 测试用户管理 ==========
let curTuSvcId = null;
let curEditTuId = null;

async function loadTestUsers() {
    const svcId = document.getElementById('tuSvcSelect').value;
    curTuSvcId = svcId;

    const tb = document.getElementById('tuList');

    if (!svcId) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">请选择服务</td></tr>';
        return;
    }

    const users = await api('GET', `/test-users?serviceId=${svcId}`);

    if (!users || !users.length) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">暂无测试用户</td></tr>';
        return;
    }

    tb.innerHTML = users.map(u => `
        <tr>
            <td>${u.id}</td>
            <td>${u.name}</td>
            <td style="font-size:12px;color:#666">${u.description || '-'}</td>
            <td style="font-size:12px;color:#999">${new Date(u.created).toLocaleString()}</td>
            <td>
                <button class="btn-default btn-sm" onclick="editTestUser(${u.id})">编辑</button>
                <button class="btn-danger btn-sm" onclick="deleteTestUser(${u.id})">删除</button>
            </td>
        </tr>
    `).join('');
}

function showCreateTestUser() {
    if (!curTuSvcId) {
        toast('请先选择服务', false);
        return;
    }

    curEditTuId = null;
    document.getElementById('tuModalTitle').textContent = '新建测试用户';
    document.getElementById('tuName').value = '';
    document.getElementById('tuDesc').value = '';
    document.getElementById('tuHeadersList').innerHTML = '';
    document.getElementById('tuParamsList').innerHTML = '';
    document.getElementById('tuModal').style.display = 'flex';
}

async function editTestUser(id) {
    curEditTuId = id;
    const user = await api('GET', `/test-users/${id}`);

    document.getElementById('tuModalTitle').textContent = '编辑测试用户';
    document.getElementById('tuName').value = user.name;
    document.getElementById('tuDesc').value = user.description || '';

    // 渲染 headers
    const headersList = document.getElementById('tuHeadersList');
    headersList.innerHTML = '';
    if (user.headers) {
        const headers = JSON.parse(user.headers);
        Object.keys(headers).forEach(key => {
            addTuHeader(key, headers[key]);
        });
    }

    // 渲染参数
    const paramsList = document.getElementById('tuParamsList');
    paramsList.innerHTML = '';
    if (user.params) {
        const params = JSON.parse(user.params);
        Object.keys(params).forEach(key => {
            addTuParam(key, params[key]);
        });
    }

    document.getElementById('tuModal').style.display = 'flex';
}

function addTuHeader(key = '', value = '') {
    const listEl = document.getElementById('tuHeadersList');
    const html = `
        <div class="kv-item">
            <input type="text" placeholder="Header 名称" value="${key}" class="tu-header-key">
            <input type="text" placeholder="Header 值" value="${value}" class="tu-header-value">
            <button class="btn-danger btn-sm" onclick="this.parentElement.remove()">删除</button>
        </div>
    `;
    listEl.insertAdjacentHTML('beforeend', html);
}

function addTuParam(key = '', value = '') {
    const listEl = document.getElementById('tuParamsList');
    const html = `
        <div class="kv-item">
            <input type="text" placeholder="参数名" value="${key}" class="tu-param-key">
            <input type="text" placeholder="参数值" value="${value}" class="tu-param-value">
            <button class="btn-danger btn-sm" onclick="this.parentElement.remove()">删除</button>
        </div>
    `;
    listEl.insertAdjacentHTML('beforeend', html);
}

async function saveTu() {
    const name = document.getElementById('tuName').value.trim();
    if (!name) {
        toast('请输入用户名称', false);
        return;
    }

    // 收集 headers
    const headers = {};
    document.querySelectorAll('.tu-header-key').forEach((input, i) => {
        const key = input.value.trim();
        const value = document.querySelectorAll('.tu-header-value')[i].value.trim();
        if (key && value) {
            headers[key] = value;
        }
    });

    // 收集参数
    const params = {};
    document.querySelectorAll('.tu-param-key').forEach((input, i) => {
        const key = input.value.trim();
        const value = document.querySelectorAll('.tu-param-value')[i].value.trim();
        if (key && value) {
            params[key] = value;
        }
    });

    const data = {
        serviceId: parseInt(curTuSvcId),
        name: name,
        description: document.getElementById('tuDesc').value.trim(),
        headers: JSON.stringify(headers),
        params: JSON.stringify(params)
    };

    if (curEditTuId) {
        await api('PUT', `/test-users/${curEditTuId}`, data);
        toast('更新成功', true);
    } else {
        await api('POST', '/test-users', data);
        toast('创建成功', true);
    }

    closeTuModal();
    loadTestUsers();
}

async function deleteTestUser(id) {
    if (!confirm('确认删除？')) return;
    await api('DELETE', `/test-users/${id}`);
    toast('已删除', true);
    loadTestUsers();
}

function closeTuModal() {
    document.getElementById('tuModal').style.display = 'none';
}

async function loadTestUiVariableScripts() {
    const serviceId = curTuSvcId || (globalService && globalService.id) || (currentTestService && currentTestService.id);
    try {
        const query = serviceId ? `?scriptType=variable&serviceId=${serviceId}` : '?scriptType=variable';
        const scripts = await api('GET', `/sign-algorithms${query}`) || [];
        testUiVariableScripts = (scripts || []).filter(item => item && item.status === 'compiled');
    } catch (e) {
        testUiVariableScripts = [];
    }
}

function isTuScriptValue(value) {
    return value && typeof value === 'object' && !Array.isArray(value) && value.type === 'script' && value.scriptId;
}

function isTuVarPlaceholder(value) {
    return typeof value === 'string' && /^\$\{[^}]+\}$/.test(value.trim());
}

function getTuVarNameFromPlaceholder(value) {
    return isTuVarPlaceholder(value) ? value.trim().slice(2, -1) : '';
}

function toTuVarPlaceholder(varName) {
    return varName ? '${' + varName + '}' : '';
}

function getTuScriptOptions(selectedId = '') {
    const normalized = String(selectedId || '');
    let html = '<option value="">选择变量脚本</option>';
    (testUiVariableScripts || []).forEach(item => {
        const value = String(item.id);
        html += `<option value="${value}" ${normalized === value ? 'selected' : ''}>${escapeHtml(item.name || ('脚本 #' + value))}</option>`;
    });
    if (normalized && !(testUiVariableScripts || []).some(item => String(item.id) === normalized)) {
        html += `<option value="${escapeHtml(normalized)}" selected>脚本 #${escapeHtml(normalized)}（未找到或未编译）</option>`;
    }
    return html;
}

function onQuickValueTypeChange(select) {
    const row = select.closest('.quick-config-row');
    if (!row) return;
    const type = select.value;
    const valueInput = row.querySelector('.quick-value-input');
    const varSelect = row.querySelector('.quick-var-name');
    const scriptSelect = row.querySelector('.quick-script-id');
    if (valueInput) valueInput.style.display = type === 'value' ? '' : 'none';
    if (varSelect) varSelect.style.display = type === 'variable' ? '' : 'none';
    if (scriptSelect) scriptSelect.style.display = type === 'script' ? '' : 'none';
}

function getTuKnownVarOptions(selectedName = '') {
    const known = new Set();
    try {
        if (globalTestUser && globalTestUser.headers) Object.keys(JSON.parse(globalTestUser.headers) || {}).forEach(k => known.add(k));
        if (globalTestUser && globalTestUser.params) Object.keys(JSON.parse(globalTestUser.params) || {}).forEach(k => known.add(k));
    } catch (e) {}
    const normalized = String(selectedName || '');
    let html = '<option value="">选择变量</option>';
    Array.from(known).sort().forEach(name => {
        html += `<option value="${escapeHtml(name)}" ${normalized === name ? 'selected' : ''}>${escapeHtml(name)}</option>`;
    });
    if (normalized && !known.has(normalized)) {
        html += `<option value="${escapeHtml(normalized)}" selected>${escapeHtml(normalized)}</option>`;
    }
    return html;
}

function parseTuValueConfig(value) {
    if (isTuScriptValue(value)) {
        return { valueType: 'script', value: '', scriptId: value.scriptId || '', output: value.output || '', varName: '' };
    }
    if (isTuVarPlaceholder(String(value || ''))) {
        return { valueType: 'variable', value: '', scriptId: '', output: '', varName: getTuVarNameFromPlaceholder(String(value)) };
    }
    return { valueType: 'value', value: value == null ? '' : String(value), scriptId: '', output: '', varName: '' };
}

function addTuConfigRow(listEl, keyClass, valueClass, key = '', value = '', keyPlaceholder = '名称', valuePlaceholder = '值') {
    const config = parseTuValueConfig(value);
    const row = document.createElement('div');
    row.className = 'kv-item tu-config-row';
    row.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:nowrap;margin-bottom:6px';
    row.innerHTML = `
        <input type="text" placeholder="${escapeHtml(keyPlaceholder)}" value="${escapeHtml(key)}" class="${keyClass}"
               style="width:180px;flex-shrink:0">
        <select class="tu-value-type" onchange="onTuValueTypeChange(this)" style="width:92px;flex-shrink:0">
            <option value="value" ${config.valueType === 'value' ? 'selected' : ''}>固定值</option>
            <option value="variable" ${config.valueType === 'variable' ? 'selected' : ''}>变量</option>
            <option value="script" ${config.valueType === 'script' ? 'selected' : ''}>计算脚本</option>
        </select>
        <input type="text" placeholder="${escapeHtml(valuePlaceholder)}" value="${escapeHtml(config.value)}" class="${valueClass} tu-value-input"
               style="flex:1;min-width:160px;${config.valueType === 'value' ? '' : 'display:none'}">
        <select class="tu-var-name" style="flex:1;min-width:160px;${config.valueType === 'variable' ? '' : 'display:none'}">
            ${getTuKnownVarOptions(config.varName)}
        </select>
        <select class="tu-script-id" style="flex:1;min-width:180px;${config.valueType === 'script' ? '' : 'display:none'}">
            ${getTuScriptOptions(config.scriptId)}
        </select>
        <button class="btn-danger btn-sm" onclick="this.parentElement.remove()">删除</button>
    `;
    listEl.appendChild(row);
}

function onTuValueTypeChange(select) {
    const row = select.closest('.tu-config-row');
    if (!row) return;
    const type = select.value;
    row.querySelector('.tu-value-input').style.display = type === 'value' ? '' : 'none';
    row.querySelector('.tu-var-name').style.display = type === 'variable' ? '' : 'none';
    row.querySelector('.tu-script-id').style.display = type === 'script' ? '' : 'none';
}

function collectTuConfigRows(listSelector, keySelector) {
    const result = {};
    document.querySelectorAll(listSelector + ' .tu-config-row').forEach(row => {
        const key = row.querySelector(keySelector).value.trim();
        if (!key) return;
        const valueType = row.querySelector('.tu-value-type')?.value || 'value';
        if (valueType === 'script') {
            const scriptId = parseInt(row.querySelector('.tu-script-id')?.value) || 0;
            if (!scriptId) return;
            result[key] = {
                type: 'script',
                scriptId
            };
        } else if (valueType === 'variable') {
            const varName = row.querySelector('.tu-var-name')?.value.trim() || '';
            if (!varName) return;
            result[key] = toTuVarPlaceholder(varName);
        } else {
            const value = row.querySelector('.tu-value-input')?.value.trim() || '';
            if (value) result[key] = value;
        }
    });
    return result;
}

function formatTuDisplayValue(value) {
    if (isTuScriptValue(value)) return `脚本#${value.scriptId}`;
    return escapeHtml(value);
}

async function showCreateTestUser() {
    if (!curTuSvcId) {
        toast('请先选择服务', false);
        return;
    }
    await loadTestUiVariableScripts();
    curEditTuId = null;
    document.getElementById('tuModalTitle').textContent = '新建测试用户';
    document.getElementById('tuName').value = '';
    document.getElementById('tuDesc').value = '';
    document.getElementById('tuHeadersList').innerHTML = '';
    document.getElementById('tuParamsList').innerHTML = '';
    document.getElementById('tuModal').style.display = 'flex';
}

async function editTestUser(id) {
    await loadTestUiVariableScripts();
    curEditTuId = id;
    const user = await api('GET', `/test-users/${id}`);
    document.getElementById('tuModalTitle').textContent = '编辑测试用户';
    document.getElementById('tuName').value = user.name;
    document.getElementById('tuDesc').value = user.description || '';

    const headersList = document.getElementById('tuHeadersList');
    headersList.innerHTML = '';
    if (user.headers) {
        const headers = JSON.parse(user.headers);
        Object.keys(headers).forEach(key => addTuHeader(key, headers[key]));
    }

    const paramsList = document.getElementById('tuParamsList');
    paramsList.innerHTML = '';
    if (user.params) {
        const params = JSON.parse(user.params);
        Object.keys(params).forEach(key => addTuParam(key, params[key]));
    }
    document.getElementById('tuModal').style.display = 'flex';
}

function addTuHeader(key = '', value = '') {
    addTuConfigRow(document.getElementById('tuHeadersList'), 'tu-header-key', 'tu-header-value', key, value, 'Header 名称', 'Header 值');
}

function addTuParam(key = '', value = '') {
    addTuConfigRow(document.getElementById('tuParamsList'), 'tu-param-key', 'tu-param-value', key, value, '参数名', '参数值');
}

async function saveTu() {
    const name = document.getElementById('tuName').value.trim();
    if (!name) {
        toast('请输入用户名称', false);
        return;
    }

    const data = {
        serviceId: parseInt(curTuSvcId),
        name: name,
        description: document.getElementById('tuDesc').value.trim(),
        headers: JSON.stringify(collectTuConfigRows('#tuHeadersList', '.tu-header-key')),
        params: JSON.stringify(collectTuConfigRows('#tuParamsList', '.tu-param-key'))
    };

    if (curEditTuId) {
        await api('PUT', `/test-users/${curEditTuId}`, data);
        toast('更新成功', true);
    } else {
        await api('POST', '/test-users', data);
        toast('创建成功', true);
    }

    closeTuModal();
    loadTestUsers();
    if (typeof loadGlobalTestUserSelect === 'function') loadGlobalTestUserSelect();
}

function updateGlobalTestUserDisplay() {
    const infoEl = document.getElementById('globalTestUserInfo');
    const nameEl = document.getElementById('globalTestUserName');
    const headersEl = document.getElementById('globalTestUserHeaders');
    const paramsEl = document.getElementById('globalTestUserParams');
    if (!infoEl) return;

    if (!globalTestUser) {
        infoEl.style.display = 'none';
        return;
    }

    nameEl.textContent = globalTestUser.name;
    let headersHtml = '';
    if (globalTestUser.headers) {
        const headers = JSON.parse(globalTestUser.headers);
        const items = Object.entries(headers).map(([k, v]) => `<span style="margin-right:12px"><b>${escapeHtml(k)}:</b> ${formatTuDisplayValue(v)}</span>`).join('');
        headersHtml = `<div style="margin-bottom:6px"><b>Headers:</b> ${items}</div>`;
    }
    let paramsHtml = '';
    if (globalTestUser.params) {
        const params = JSON.parse(globalTestUser.params);
        const items = Object.entries(params).map(([k, v]) => `<span style="margin-right:12px"><b>${escapeHtml(k)}:</b> ${formatTuDisplayValue(v)}</span>`).join('');
        paramsHtml = `<div><b>通用参数:</b> ${items}</div>`;
    }
    headersEl.innerHTML = headersHtml;
    paramsEl.innerHTML = paramsHtml;
    infoEl.style.display = 'block';
}

function fillTestUserParams() {
    if (!globalTestUser) return;
    if (globalTestUser.headers) {
        const headers = JSON.parse(globalTestUser.headers);
        Object.keys(headers).forEach(key => {
            const input = document.querySelector(`[data-param-type="header"][data-param-name="${key}"]`);
            if (input && !isTuScriptValue(headers[key])) input.value = headers[key];
        });
    }
    if (globalTestUser.params) {
        const params = JSON.parse(globalTestUser.params);
        Object.keys(params).forEach(key => {
            const inputs = document.querySelectorAll(`[data-param-name="${key}"]`);
            inputs.forEach(input => {
                if (!input.value && !isTuScriptValue(params[key])) input.value = params[key];
            });
        });
    }
}

function addCustomParamRow(name = '', value = '', type = 'query') {
    customParamCounter++;
    const list = document.getElementById('customParamList');
    const config = parseTuValueConfig(value);
    const row = document.createElement('div');
    row.className = 'custom-param-row';
    row.innerHTML = `
        <select class="custom-param-type">
            <option value="query" ${type === 'query' ? 'selected' : ''}>Query</option>
            <option value="header" ${type === 'header' ? 'selected' : ''}>Header</option>
            <option value="body" ${type === 'body' ? 'selected' : ''}>Body</option>
            <option value="path" ${type === 'path' ? 'selected' : ''}>Path</option>
        </select>
        <input type="text" class="custom-param-name" placeholder="参数名" value="${escapeHtml(name)}">
        <select class="custom-value-type" onchange="onCustomValueTypeChange(this)">
            <option value="value" ${config.valueType === 'value' ? 'selected' : ''}>固定值</option>
            <option value="variable" ${config.valueType === 'variable' ? 'selected' : ''}>变量</option>
            <option value="script" ${config.valueType === 'script' ? 'selected' : ''}>计算脚本</option>
        </select>
        <input type="text" class="custom-param-value" placeholder="值" value="${escapeHtml(config.value)}" style="${config.valueType === 'value' ? '' : 'display:none'}">
        <select class="custom-var-name" style="${config.valueType === 'variable' ? '' : 'display:none'}">
            ${getTuKnownVarOptions(config.varName)}
        </select>
        <select class="custom-script-id" style="${config.valueType === 'script' ? '' : 'display:none'}">
            ${getTuScriptOptions(config.scriptId)}
        </select>
        <button class="btn-danger btn-sm" onclick="this.parentElement.remove()">删除</button>
    `;
    list.appendChild(row);
}

function onCustomValueTypeChange(select) {
    const row = select.closest('.custom-param-row');
    if (!row) return;
    const type = select.value;
    row.querySelector('.custom-param-value').style.display = type === 'value' ? '' : 'none';
    row.querySelector('.custom-var-name').style.display = type === 'variable' ? '' : 'none';
    row.querySelector('.custom-script-id').style.display = type === 'script' ? '' : 'none';
}

function populateTestUserForm(user = {}) {
    document.getElementById('tuName').value = user.name || '';
    document.getElementById('tuDesc').value = user.description || '';

    const headersList = document.getElementById('tuHeadersList');
    headersList.innerHTML = '';
    if (user.headers) {
        const headers = JSON.parse(user.headers);
        Object.keys(headers).forEach(key => addTuHeader(key, headers[key]));
    }

    const paramsList = document.getElementById('tuParamsList');
    paramsList.innerHTML = '';
    if (user.params) {
        const params = JSON.parse(user.params);
        Object.keys(params).forEach(key => addTuParam(key, params[key]));
    }
}

async function loadTestUsers() {
    const svcId = document.getElementById('tuSvcSelect').value;
    curTuSvcId = svcId;

    const tb = document.getElementById('tuList');

    if (!svcId) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">请选择服务</td></tr>';
        return;
    }

    const users = await api('GET', `/test-users?serviceId=${svcId}`);

    if (!users || !users.length) {
        tb.innerHTML = '<tr><td colspan="5" class="empty">暂无测试用户</td></tr>';
        return;
    }

    tb.innerHTML = users.map(u => `
        <tr>
            <td>${u.id}</td>
            <td>${escapeHtml(u.name || '')}</td>
            <td style="font-size:12px;color:#666">${escapeHtml(u.description || '-')}</td>
            <td style="font-size:12px;color:#999">${new Date(u.created).toLocaleString()}</td>
            <td>
                <button class="btn-default btn-sm" onclick="editTestUser(${u.id})">编辑</button>
                <button class="btn-default btn-sm" onclick="cloneTestUser(${u.id})">克隆</button>
                <button class="btn-danger btn-sm" onclick="deleteTestUser(${u.id})">删除</button>
            </td>
        </tr>
    `).join('');
}

async function showCreateTestUser() {
    if (!curTuSvcId) {
        toast('请先选择服务', false);
        return;
    }
    await loadTestUiVariableScripts();
    curEditTuId = null;
    document.getElementById('tuModalTitle').textContent = '新建测试用户';
    populateTestUserForm();
    document.getElementById('tuModal').style.display = 'flex';
}

async function editTestUser(id) {
    await loadTestUiVariableScripts();
    curEditTuId = id;
    const user = await api('GET', `/test-users/${id}`);
    document.getElementById('tuModalTitle').textContent = '编辑测试用户';
    populateTestUserForm(user);
    document.getElementById('tuModal').style.display = 'flex';
}

async function cloneTestUser(id) {
    if (!curTuSvcId) {
        toast('请先选择服务', false);
        return;
    }
    await loadTestUiVariableScripts();
    const user = await api('GET', `/test-users/${id}`);
    curEditTuId = null;
    document.getElementById('tuModalTitle').textContent = '克隆测试用户';
    populateTestUserForm({
        ...user,
        name: `${user.name || ''}-copy`
    });
    document.getElementById('tuModal').style.display = 'flex';
}
