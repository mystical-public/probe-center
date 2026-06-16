// 测试用例管理相关变量
let curTcApiId = null;
let curTcSvcId = null;
let curEditTcId = null;

// 测试链相关变量
let curChainId = null;
let curChainSvcId = null;

// 压测相关变量
let curLtSvcId = null;

// ========== 测试用例管理 ==========
async function onTcSvcChange() {
    const svcId = document.getElementById('tcSvcSelect').value;
    curTcSvcId = svcId;

    if (!svcId) {
        document.getElementById('tcApiSelect').innerHTML = '<option value="">选择 API</option>';
        return;
    }

    // 获取该服务的所有版本的 API
    const versions = await api('GET', `/services/${svcId}/versions`);
    if (!versions || !versions.length) {
        toast('该服务还没有 API 版本', false);
        return;
    }

    // 获取最新版本的 API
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
    document.getElementById('tcHeaders').value = '';
    document.getElementById('tcQuery').value = '';
    document.getElementById('tcPath').value = '';
    document.getElementById('tcBody').value = '';
    document.getElementById('tcAssertions').value = '';
    document.getElementById('tcModal').style.display = 'flex';
}

async function editTestCase(id) {
    curEditTcId = id;
    const tc = await api('GET', `/test-cases/${id}`);

    document.getElementById('tcModalTitle').textContent = '编辑测试用例';
    document.getElementById('tcName').value = tc.name;
    document.getElementById('tcDesc').value = tc.description || '';
    document.getElementById('tcHeaders').value = tc.headers || '';
    document.getElementById('tcQuery').value = tc.queryParams || '';
    document.getElementById('tcPath').value = tc.pathParams || '';
    document.getElementById('tcBody').value = tc.body || '';
    document.getElementById('tcAssertions').value = tc.assertions || '';
    document.getElementById('tcModal').style.display = 'flex';
}

async function saveTc() {
    const data = {
        serviceId: parseInt(curTcSvcId),
        apiId: parseInt(curTcApiId),
        name: document.getElementById('tcName').value.trim(),
        description: document.getElementById('tcDesc').value.trim(),
        headers: document.getElementById('tcHeaders').value.trim(),
        queryParams: document.getElementById('tcQuery').value.trim(),
        pathParams: document.getElementById('tcPath').value.trim(),
        body: document.getElementById('tcBody').value.trim(),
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

    // 加载该服务的所有测试用例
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

    // 加载该服务的所有测试用例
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