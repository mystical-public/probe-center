// ========== Agent trace ==========
let activeAgentRuleId = '';
let agentTraceConsoleLoading = false;
let agentTraceConsoleItems = [];
let agentTraceConsoleSearchTerm = '';
let agentTraceIncludePattern = '';
let agentTraceExcludePattern = '';
let agentSequenceHiddenLaneKeys = new Set();
let agentSequenceHiddenLaneUndoStack = [];
let agentSequenceMinGapPx = 18;
const AGENT_TRACE_CONSOLE_WEIGHTS_KEY = 'probe.agentTraceConsole.columnWeights';
const AGENT_TRACE_CONSOLE_COLUMNS = ['time', 'type', 'trace', 'name', 'status', 'duration', 'detail'];
const AGENT_TRACE_CONSOLE_LABELS = {
    time: 'Time',
    type: 'Type',
    trace: 'Trace ID',
    name: 'Node',
    status: 'Status',
    duration: 'Cost',
    detail: 'Detail'
};
const AGENT_TRACE_CONSOLE_DEFAULT_WEIGHTS = {
    time: 8,
    type: 7,
    trace: 13,
    name: 25,
    status: 5,
    duration: 5,
    detail: 37
};

async function loadAgentTracePage() {
    await Promise.all([
        loadAgentInstances(),
        loadAgentRules(),
        loadAgentEvents()
    ]);
}

function getAgentServiceFilter() {
    return (document.getElementById('agentServiceFilter')?.value || '').trim();
}

function agentServiceQuery(extra = {}) {
    const params = new URLSearchParams();
    const serviceName = getAgentServiceFilter();
    if (serviceName) params.set('serviceName', serviceName);
    Object.entries(extra).forEach(([key, value]) => {
        if (value !== undefined && value !== null && String(value).trim() !== '') {
            params.set(key, value);
        }
    });
    const text = params.toString();
    return text ? `?${text}` : '';
}

async function loadAgentInstances() {
    const body = document.getElementById('agentInstanceBody');
    if (!body) return;
    const items = await api('GET', `/agent/instances${agentServiceQuery()}`) || [];
    if (!items.length) {
        body.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#999;padding:20px">No instances</td></tr>';
        return;
    }
    body.innerHTML = items.map(item => `
        <tr>
            <td>${escapeHtml(item.serviceName || '')}</td>
            <td style="font-family:Consolas,monospace;font-size:11px">${escapeHtml(item.instanceId || '')}</td>
            <td>${escapeHtml(item.environment || '-')}</td>
            <td>${item.lastSeenAt ? new Date(item.lastSeenAt).toLocaleString() : '-'}</td>
            <td><button class="btn-danger btn-sm" onclick="deleteAgentInstance(${item.id})">Delete</button></td>
        </tr>
    `).join('');
}

async function deleteAgentInstance(id) {
    if (!confirm('Delete this agent instance?')) return;
    await api('DELETE', `/agent/instances/${id}`);
    await loadAgentInstances();
    toast('Instance deleted', true);
}

async function clearAgentInstances() {
    const serviceName = getAgentServiceFilter();
    const message = serviceName
        ? `Clear all agent instances for ${serviceName}?`
        : 'Clear all agent instances?';
    if (!confirm(message)) return;
    await api('DELETE', `/agent/instances${agentServiceQuery()}`);
    await loadAgentInstances();
    toast('Instances cleared', true);
}

async function loadAgentRules() {
    const body = document.getElementById('agentRuleBody');
    if (!body) return;
    const items = await api('GET', `/agent/rules${agentServiceQuery()}`) || [];
    if (!items.length) {
        body.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#999;padding:20px">No rules</td></tr>';
        return;
    }
    const now = Date.now();
    body.innerHTML = items.map(item => {
        const expired = item.expiresAt && item.expiresAt < now;
        const active = item.enabled && !expired;
        const status = active
            ? '<span class="tag" style="background:#52c41a;color:#fff">Enabled</span>'
            : '<span class="tag" style="background:#999;color:#fff">Disabled</span>';
        const matchText = item.matchName
            ? `${agentLocationLabel(item.matchLocation)}.${item.matchName} = ${item.matchValue || 'exists'}`
            : `user=${item.userId || '*'} / device=${item.deviceId || '*'}`;
        return `
            <tr>
                <td>
                    <div style="font-family:Consolas,monospace;font-size:11px">${escapeHtml(item.ruleId || '')}</div>
                    <div style="color:#999;font-size:11px">${escapeHtml(item.description || '')}</div>
                </td>
                <td>${escapeHtml(item.serviceName || '')}</td>
                <td style="font-size:12px">
                    <div>path: <code>${escapeHtml(item.pathPattern || '/**')}</code></div>
                    <div>match: <code>${escapeHtml(matchText)}</code></div>
                    ${item.instanceId ? `<div>instance: <code>${escapeHtml(item.instanceId)}</code></div>` : ''}
                </td>
                <td>${status}<div style="font-size:11px;color:#999">${item.expiresAt ? new Date(item.expiresAt).toLocaleString() : 'No expiry'}</div></td>
                <td>
                    <button class="btn-default btn-sm" onclick="toggleAgentRule(${item.id}, ${!item.enabled})">${item.enabled ? 'Disable' : 'Enable'}</button>
                    <button class="btn-danger btn-sm" onclick="deleteAgentRule(${item.id})">Delete</button>
                </td>
            </tr>
        `;
    }).join('');
}

async function loadAgentEvents() {
    const body = document.getElementById('agentEventBody');
    if (!body) return;
    const items = await api('GET', `/agent/events${agentServiceQuery({ limit: 1000 })}`) || [];
    const groups = groupAgentEventsByRule(items);
    if (!groups.length) {
        body.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#999;padding:20px">No trace logs</td></tr>';
        updateAgentTraceConsoleMeta(0, 0);
        updateAgentSequenceMeta(0, 0);
        return;
    }
    body.innerHTML = groups.map(group => {
        const item = group.latest;
        const activeClass = group.ruleId === activeAgentRuleId ? ' class="agent-trace-row-active"' : '';
        return `
            <tr${activeClass}>
                <td>
                    <div style="font-family:Consolas,monospace;font-size:11px">${escapeHtml(group.ruleId)}</div>
                    <div style="color:#999;font-size:11px">${escapeHtml(group.description)}</div>
                </td>
                <td>${escapeHtml(item.serviceName || '')}</td>
                <td>
                    <span class="agent-hit-count">${group.count}</span>
                    <span style="font-size:12px;color:#666">requests</span>
                </td>
                <td>${group.traceCount}</td>
                <td><code>${escapeHtml((item.method || '') + ' ' + (item.path || ''))}</code></td>
                <td style="font-size:12px">${escapeHtml(agentEventMatchText(item))}</td>
                <td>${item.created ? new Date(item.created).toLocaleString() : '-'}</td>
                <td>
                    <button class="btn-default btn-sm" onclick="openAgentRuleTrace('${escapeAttr(group.ruleId)}')">View</button>
                    <button class="btn-default btn-sm" onclick="openAgentSequenceModal('${escapeAttr(group.ruleId)}')">Sequence</button>
                    <button class="btn-danger btn-sm" onclick="deleteAgentRuleEvents('${escapeAttr(group.ruleId)}')">Delete</button>
                </td>
            </tr>
        `;
    }).join('');
    const activeGroup = groups.find(group => group.ruleId === activeAgentRuleId);
    updateAgentTraceConsoleMeta(activeGroup ? activeGroup.count : 0, activeGroup ? activeGroup.traceCount : 0);
}

function groupAgentEventsByRule(items) {
    const map = new Map();
    items.forEach(item => {
        const ruleId = item.ruleId || '(no-rule)';
        if (!map.has(ruleId)) map.set(ruleId, []);
        map.get(ruleId).push(item);
    });
    return Array.from(map.entries()).map(([ruleId, events]) => {
        events.sort((a, b) => new Date(b.created || 0) - new Date(a.created || 0));
        const traceIds = new Set(events.map(item => item.traceId || `event-${item.id}`));
        const latest = events[0];
        return {
            ruleId,
            events,
            latest,
            count: events.length,
            traceCount: traceIds.size,
            description: buildAgentRuleGroupDescription(events)
        };
    }).sort((a, b) => new Date(b.latest.created || 0) - new Date(a.latest.created || 0));
}

function buildAgentRuleGroupDescription(events) {
    const paths = Array.from(new Set(events.map(item => item.path).filter(Boolean))).slice(0, 3);
    return paths.length ? paths.join(', ') : '';
}

function openAgentRuleModal() {
    const modal = document.getElementById('agentRuleModal');
    if (!modal) return;
    document.getElementById('agentRuleServiceName').value = getAgentServiceFilter();
    document.getElementById('agentRuleInstanceId').value = '';
    document.getElementById('agentRuleMatchLocation').value = 'query';
    document.getElementById('agentRuleMatchName').value = '';
    document.getElementById('agentRuleMatchValue').value = '';
    document.getElementById('agentRulePathPattern').value = '/**';
    document.getElementById('agentRuleMinutes').value = '30';
    document.getElementById('agentRuleDescription').value = '';
    modal.style.display = 'flex';
}

function closeAgentRuleModal() {
    const modal = document.getElementById('agentRuleModal');
    if (modal) modal.style.display = 'none';
}

async function saveAgentRule() {
    const serviceName = document.getElementById('agentRuleServiceName').value.trim();
    if (!serviceName) {
        toast('Please fill serviceName', false);
        return;
    }
    const matchName = document.getElementById('agentRuleMatchName').value.trim();
    if (!matchName) {
        toast('Please fill matchName', false);
        return;
    }
    const minutes = parseInt(document.getElementById('agentRuleMinutes').value, 10) || 30;
    const payload = {
        serviceName,
        instanceId: document.getElementById('agentRuleInstanceId').value.trim(),
        matchLocation: document.getElementById('agentRuleMatchLocation').value,
        matchName,
        matchValue: document.getElementById('agentRuleMatchValue').value.trim(),
        pathPattern: document.getElementById('agentRulePathPattern').value.trim() || '/**',
        ttlMinutes: minutes,
        description: document.getElementById('agentRuleDescription').value.trim()
    };
    await api('POST', '/agent/rules', payload);
    closeAgentRuleModal();
    loadAgentRules();
    toast('Rule created', true);
}

async function toggleAgentRule(id, enabled) {
    await api('PATCH', `/agent/rules/${id}/enabled`, { enabled });
    await loadAgentRules();
    toast(enabled ? 'Rule enabled' : 'Rule disabled', true);
}

async function deleteAgentRule(id) {
    if (!confirm('Delete this trace rule?')) return;
    await api('DELETE', `/agent/rules/${id}`);
    loadAgentRules();
    toast('Rule deleted', true);
}

async function openAgentRuleTrace(ruleId) {
    activeAgentRuleId = ruleId;
    agentTraceConsoleItems = [];
    resetAgentTraceFilters();
    const modal = document.getElementById('agentTraceConsoleModal');
    const title = document.getElementById('agentTraceConsoleTitle');
    const body = document.getElementById('agentTraceConsoleBody');
    if (modal) modal.style.display = 'flex';
    if (title) title.textContent = ruleId || '-';
    if (body) body.innerHTML = '<div class="agent-trace-console-empty">Loading rule trace events...</div>';
    syncAgentTraceFilterInputs();
    await loadAgentEvents();
    await refreshAgentTraceConsole();
}

async function refreshAgentTraceConsole() {
    if (!activeAgentRuleId || agentTraceConsoleLoading) return;
    agentTraceConsoleLoading = true;
    try {
        agentTraceConsoleItems = await loadAgentTraceRuleItems(activeAgentRuleId);
        renderAgentTraceConsole();
        renderAgentSequenceDiagram();
        updateAgentTraceConsoleMeta(agentTraceConsoleItems.length, countAgentTraces(agentTraceConsoleItems));
        updateAgentSequenceMeta(agentTraceConsoleItems.length, countAgentTraces(agentTraceConsoleItems));
        await loadAgentEvents();
    } finally {
        agentTraceConsoleLoading = false;
    }
}

async function openAgentEvent(id) {
    const item = await api('GET', `/agent/events/${id}`);
    openAgentRuleTrace(item.ruleId || '(no-rule)');
}

function closeAgentEventModal() {
    const modal = document.getElementById('agentEventModal');
    if (modal) modal.style.display = 'none';
}

function closeAgentTraceConsole() {
    const modal = document.getElementById('agentTraceConsoleModal');
    const sequenceModal = document.getElementById('agentSequenceModal');
    const body = document.getElementById('agentTraceConsoleBody');
    if (modal) modal.style.display = 'none';
    if (body) body.innerHTML = '';
    if (!sequenceModal || sequenceModal.style.display === 'none') {
        activeAgentRuleId = '';
        agentTraceConsoleItems = [];
        resetAgentTraceFilters();
        syncAgentTraceFilterInputs();
        loadAgentEvents();
        return;
    }
    loadAgentEvents();
}

async function deleteAgentRuleEvents(ruleId) {
    if (!confirm(`Delete all trace logs for rule ${ruleId}?`)) return;
    await api('DELETE', `/agent/events${agentServiceQuery({ ruleId })}`);
    if (activeAgentRuleId === ruleId) {
        closeAgentTraceConsole();
        closeAgentSequenceModal();
    }
    await loadAgentEvents();
    toast('Trace logs deleted', true);
}

async function clearAgentEvents() {
    const serviceName = getAgentServiceFilter();
    const message = serviceName
        ? `Clear all trace logs for service ${serviceName}?`
        : 'Clear all trace logs?';
    if (!confirm(message)) return;
    await api('DELETE', `/agent/events${agentServiceQuery()}`);
    closeAgentTraceConsole();
    closeAgentSequenceModal();
    await loadAgentEvents();
    toast('Trace logs cleared', true);
}

function updateAgentTraceConsoleMeta(count, traceCount) {
    const countEl = document.getElementById('agentTraceConsoleCount');
    const statusEl = document.getElementById('agentTraceConsoleStatus');
    if (countEl && activeAgentRuleId) countEl.textContent = `${count || 0} requests · ${traceCount || 0} traces`;
    if (statusEl && activeAgentRuleId) statusEl.textContent = `updated · ${new Date().toLocaleTimeString()}`;
}

function updateAgentSequenceMeta(count, traceCount) {
    const countEl = document.getElementById('agentSequenceCount');
    const statusEl = document.getElementById('agentSequenceStatus');
    if (countEl && activeAgentRuleId) countEl.textContent = `${count || 0} requests · ${traceCount || 0} traces`;
    if (statusEl && activeAgentRuleId) statusEl.textContent = `updated · ${new Date().toLocaleTimeString()}`;
}

function resetAgentTraceFilters() {
    agentTraceConsoleSearchTerm = '';
    agentTraceIncludePattern = '';
    agentTraceExcludePattern = '';
}

function syncAgentTraceFilterInputs() {
    [
        ['agentTraceConsoleSearch', agentTraceConsoleSearchTerm],
        ['agentTraceIncludePattern', agentTraceIncludePattern],
        ['agentTraceExcludePattern', agentTraceExcludePattern],
        ['agentSequenceSearch', agentTraceConsoleSearchTerm],
        ['agentSequenceIncludePattern', agentTraceIncludePattern],
        ['agentSequenceExcludePattern', agentTraceExcludePattern]
    ].forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element && element.value !== value) {
            element.value = value;
        }
    });
}

function onAgentTraceFilterChange(source) {
    const searchEl = source === 'sequence'
        ? document.getElementById('agentSequenceSearch')
        : document.getElementById('agentTraceConsoleSearch');
    const includeEl = source === 'sequence'
        ? document.getElementById('agentSequenceIncludePattern')
        : document.getElementById('agentTraceIncludePattern');
    const excludeEl = source === 'sequence'
        ? document.getElementById('agentSequenceExcludePattern')
        : document.getElementById('agentTraceExcludePattern');
    agentTraceConsoleSearchTerm = (searchEl?.value || '').trim();
    agentTraceIncludePattern = (includeEl?.value || '').trim();
    agentTraceExcludePattern = (excludeEl?.value || '').trim();
    syncAgentTraceFilterInputs();
    renderAgentTraceConsole();
    renderAgentSequenceDiagram();
}

function renderAgentTraceConsole() {
    const body = document.getElementById('agentTraceConsoleBody');
    const searchStats = document.getElementById('agentTraceConsoleSearchStats');
    if (!body) return;
    if (!agentTraceConsoleItems.length) {
        body.innerHTML = '<div class="agent-trace-console-empty">No trace logs</div>';
        if (searchStats) searchStats.textContent = '';
        return;
    }
    const term = agentTraceConsoleSearchTerm.toLowerCase();
    const filters = buildAgentTraceFilters();
    let matchCount = 0;
    const logLines = [];
    agentTraceConsoleItems.forEach((item, eventIndex) => {
        buildAgentTraceLogNodes(item, eventIndex).forEach(node => {
            const matched = agentNodeMatchesSearch(node, term);
            if (!agentNodeMatchesFilters(node, filters, term)) return;
            if (matched) matchCount++;
            logLines.push(renderAgentLogLine(node, term, matched));
        });
    });
    if (!logLines.length) {
        body.innerHTML = '<div class="agent-trace-console-empty">No method calls matched the current filters</div>';
        if (searchStats) searchStats.textContent = buildAgentFilterStatsText(0, filters, term, 0);
        return;
    }
    body.innerHTML = `
        <div class="agent-trace-console-summary">
            <div><span>Rule</span><strong>${highlightAgentText(activeAgentRuleId || '-', term)}</strong></div>
            <div><span>Requests</span><strong>${agentTraceConsoleItems.length}</strong></div>
            <div><span>Trace Nodes</span><strong>${logLines.length}</strong></div>
            <div><span>Services</span><strong>${highlightAgentText(joinUnique(agentTraceConsoleItems, 'serviceName'), term)}</strong></div>
            <div><span>Window</span><strong>${highlightAgentText(formatAgentTime(agentTraceConsoleItems[0].created) + ' - ' + formatAgentTime(agentTraceConsoleItems[agentTraceConsoleItems.length - 1].created), term)}</strong></div>
        </div>
        <div id="agentTraceLogTable" class="agent-trace-log-table" style="${agentTraceConsoleColumnStyle()}">
            <div class="agent-trace-log-header">
                ${AGENT_TRACE_CONSOLE_COLUMNS.map(key => renderAgentTraceConsoleColumnHeader(key, AGENT_TRACE_CONSOLE_LABELS[key])).join('')}
            </div>
            <div class="agent-trace-log-lines">${logLines.join('')}</div>
        </div>
    `;
    initAgentTraceConsoleColumnResize();
    if (searchStats) searchStats.textContent = buildAgentFilterStatsText(logLines.length, filters, term, matchCount);
}

function buildAgentTraceLogNodes(item, eventIndex) {
    const nodes = [];
    const requestText = `${item.method || '-'} ${item.path || '-'}${item.query ? '?' + item.query : ''}`;
    const startedNs = resolveAgentEventStartNs(item);
    const endedNs = resolveAgentEventEndNs(item);
    nodes.push({
        type: 'API_REQUEST',
        time: formatAgentNsOrTime(startedNs, item.created),
        name: requestText,
        status: 'in',
        duration: '',
        traceId: item.traceId || '-',
        detail: compactAgentLogValue({
            headers: parseAgentJSON(item.requestHeaders),
            params: parseAgentJSON(item.parameters),
            body: parseAgentJSON(item.requestBody) || item.requestBody || ''
        }),
        sortNs: startedNs,
        lane: 0,
        parentLane: null,
        matchText: buildAgentNodeMatchText(item.serviceName, requestText, 'API_REQUEST', item.traceId, item.method, item.path)
    });

    buildAgentSpanTree(parseAgentSpans(item.spans)).forEach((span, spanIndex) => {
        nodes.push(normalizeAgentSpanNode(span, item, eventIndex, spanIndex, requestText));
    });

    nodes.push({
        type: 'API_RESPONSE',
        time: formatAgentNsOrTime(endedNs, item.created),
        name: requestText,
        status: String(item.status || '-'),
        duration: `${item.durationMs || 0}ms`,
        traceId: item.traceId || '-',
        detail: compactAgentLogValue({
            headers: parseAgentJSON(item.responseHeaders),
            body: parseAgentJSON(item.responseBody) || item.responseBody || ''
        }),
        sortNs: endedNs,
        lane: 0,
        parentLane: null,
        matchText: buildAgentNodeMatchText(item.serviceName, requestText, 'API_RESPONSE', item.traceId, item.method, item.path, item.status)
    });
    return nodes;
}

function normalizeAgentSpanNode(span, item, eventIndex, spanIndex, requestText) {
    const spanType = String(span.type || span.kind || 'SERVER').toUpperCase();
    const name = span.name || span.handlerMethod || span.method || `span-${eventIndex + 1}-${spanIndex + 1}`;
    const detail = span.detail || span.message || span.sql || span.command || compactAgentLogValue({
        input: span.params || span.arguments || span.input,
        output: span.result || span.output,
        error: span.error
    });
    const depth = Math.max(0, Number(span.depth || 0));
    const sortNs = resolveAgentSpanStartNs(span, item);
    return {
        type: spanType,
        time: formatAgentNsOrTime(sortNs, span.startedAt || item.created),
        name,
        depth,
        parentSpanId: span.parentSpanId || '',
        spanId: span.spanId || '',
        status: span.status || (span.error ? 'error' : 'ok'),
        duration: formatAgentDuration(span.durationNanos, span.durationMs),
        traceId: item.traceId || '-',
        detail: compactAgentLogValue(detail),
        sortNs,
        lane: depth + 1,
        parentLane: span.parentSpanId ? depth : 0,
        matchText: buildAgentNodeMatchText(item.serviceName, name, spanType, item.traceId, requestText, detail, span.status, span.error)
    };
}

function renderAgentLogLine(node, term, matched) {
    const depth = Math.max(0, Math.min(12, Number(node.depth || 0)));
    const branch = depth > 0 ? '|- ' : '';
    return `
        <div class="agent-trace-log-line${matched ? ' is-match' : ''}" style="--agent-trace-color:${agentTraceColor(node.traceId)};--agent-trace-depth:${depth}">
            <span class="agent-log-time" title="${escapeHtml(node.time || '-')}">${highlightAgentText(node.time || '-', term)}</span>
            <span class="agent-log-type agent-log-type-${agentLogTypeClass(node.type)}" title="${escapeHtml(node.type || '-')}">${escapeHtml(node.type || '-')}</span>
            <span class="agent-log-trace" title="${escapeHtml(node.traceId || '-')}">${highlightAgentText(node.traceId || '-', term)}</span>
            <span class="agent-log-name" title="${escapeHtml(node.name || '-')}"><span class="agent-log-tree-prefix">${escapeHtml(branch)}</span>${highlightAgentText(node.name || '-', term)}</span>
            <span class="agent-log-status ${agentLogStatusClass(node.status)}" title="${escapeHtml(node.status || '-')}">${highlightAgentText(node.status || '-', term)}</span>
            <span class="agent-log-duration" title="${escapeHtml(node.duration || '-')}">${highlightAgentText(node.duration || '-', term)}</span>
            <span class="agent-log-detail" title="${escapeHtml(node.detail || '-')}">${highlightAgentText(node.detail || '-', term)}</span>
        </div>
    `;
}

function renderAgentTraceConsoleColumnHeader(key, label) {
    return `
        <div class="agent-trace-log-th" data-console-col="${escapeAttr(key)}">
            <span>${escapeHtml(label)}</span>
            <div class="agent-trace-log-size-actions">
                <button type="button" data-console-shrink="${escapeAttr(key)}" aria-label="Shrink ${escapeHtml(label)} column">-</button>
                <button type="button" data-console-expand="${escapeAttr(key)}" aria-label="Expand ${escapeHtml(label)} column">+</button>
            </div>
            <button type="button" class="agent-trace-log-resizer" data-console-resize="${escapeAttr(key)}" aria-label="Resize ${escapeHtml(label)} column"></button>
        </div>
    `;
}

function agentTraceConsoleColumnStyle() {
    const weights = getAgentTraceConsoleColumnWeights();
    return AGENT_TRACE_CONSOLE_COLUMNS
        .map(key => `--agent-log-${key}-size:minmax(${agentTraceConsoleMinWidth(key)}px, ${Math.max(1, weights[key])}fr)`)
        .join(';');
}

function getAgentTraceConsoleColumnWeights() {
    let saved = {};
    try {
        saved = JSON.parse(localStorage.getItem(AGENT_TRACE_CONSOLE_WEIGHTS_KEY) || '{}');
    } catch (e) {
        saved = {};
    }
    return AGENT_TRACE_CONSOLE_COLUMNS.reduce((acc, key) => {
        const weight = Number(saved[key]);
        acc[key] = weight > 0 ? weight : AGENT_TRACE_CONSOLE_DEFAULT_WEIGHTS[key];
        return acc;
    }, {});
}

function initAgentTraceConsoleColumnResize() {
    const table = document.getElementById('agentTraceLogTable');
    if (!table || table.dataset.resizableReady === 'true') return;
    table.dataset.resizableReady = 'true';
    table.querySelectorAll('[data-console-resize]').forEach(handle => {
        handle.addEventListener('mousedown', event => startAgentTraceConsoleColumnResize(event, table, handle.getAttribute('data-console-resize')));
    });
    table.querySelectorAll('[data-console-expand]').forEach(button => {
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            adjustAgentTraceConsoleColumn(table, button.getAttribute('data-console-expand'), 8);
        });
    });
    table.querySelectorAll('[data-console-shrink]').forEach(button => {
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            adjustAgentTraceConsoleColumn(table, button.getAttribute('data-console-shrink'), -8);
        });
    });
}

function startAgentTraceConsoleColumnResize(event, table, key) {
    event.preventDefault();
    event.stopPropagation();
    const weights = getAgentTraceConsoleColumnWeights();
    const totalWeight = sumAgentTraceConsoleWeights(weights);
    const tableWidth = Math.max(1, table.getBoundingClientRect().width);
    const startX = event.clientX;
    const startWeight = weights[key] || AGENT_TRACE_CONSOLE_DEFAULT_WEIGHTS[key] || 10;
    table.classList.add('is-resizing');
    const onMove = moveEvent => {
        const deltaWeight = ((moveEvent.clientX - startX) / tableWidth) * totalWeight;
        const next = normalizeAgentTraceConsoleWeights({
            ...weights,
            [key]: Math.max(1, startWeight + deltaWeight)
        });
        applyAgentTraceConsoleColumnWeights(table, next);
    };
    const onUp = () => {
        table.classList.remove('is-resizing');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        localStorage.setItem(AGENT_TRACE_CONSOLE_WEIGHTS_KEY, JSON.stringify(getAgentTraceConsoleCurrentWeights(table)));
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
}

function adjustAgentTraceConsoleColumn(table, key, delta) {
    const weights = getAgentTraceConsoleColumnWeights();
    const adjusted = normalizeAgentTraceConsoleWeights({
        ...weights,
        [key]: Math.max(1, (weights[key] || AGENT_TRACE_CONSOLE_DEFAULT_WEIGHTS[key] || 10) + delta)
    });
    applyAgentTraceConsoleColumnWeights(table, adjusted);
    localStorage.setItem(AGENT_TRACE_CONSOLE_WEIGHTS_KEY, JSON.stringify(adjusted));
}

function applyAgentTraceConsoleColumnWeights(table, weights) {
    AGENT_TRACE_CONSOLE_COLUMNS.forEach(key => {
        table.style.setProperty(`--agent-log-${key}-size`, `minmax(${agentTraceConsoleMinWidth(key)}px, ${Math.max(1, weights[key])}fr)`);
    });
}

function getAgentTraceConsoleCurrentWeights(table) {
    const weights = getAgentTraceConsoleColumnWeights();
    AGENT_TRACE_CONSOLE_COLUMNS.forEach(key => {
        const value = table.style.getPropertyValue(`--agent-log-${key}-size`);
        const match = value.match(/,\s*([0-9.]+)fr\)/);
        if (match) weights[key] = Number(match[1]);
    });
    return normalizeAgentTraceConsoleWeights(weights);
}

function normalizeAgentTraceConsoleWeights(weights) {
    const total = sumAgentTraceConsoleWeights(weights);
    const target = sumAgentTraceConsoleWeights(AGENT_TRACE_CONSOLE_DEFAULT_WEIGHTS);
    const ratio = total > 0 ? target / total : 1;
    return AGENT_TRACE_CONSOLE_COLUMNS.reduce((acc, key) => {
        acc[key] = Math.max(1, Number((Number(weights[key] || 1) * ratio).toFixed(3)));
        return acc;
    }, {});
}

function sumAgentTraceConsoleWeights(weights) {
    return AGENT_TRACE_CONSOLE_COLUMNS.reduce((sum, key) => sum + Number(weights[key] || 0), 0);
}

function agentTraceConsoleMinWidth(key) {
    const label = AGENT_TRACE_CONSOLE_LABELS[key] || key;
    const titleWidth = label.length * 8;
    const actionWidth = 42;
    const resizerWidth = 10;
    const horizontalPadding = 22;
    return Math.max(72, titleWidth + actionWidth + resizerWidth + horizontalPadding);
}

function agentTraceColor(traceId) {
    const text = String(traceId || '-');
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
        hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 78%, 48%)`;
}

async function loadAgentTraceRuleItems(ruleId) {
    const items = await api('GET', `/agent/events${agentServiceQuery({ ruleId, limit: 1000 })}`) || [];
    return items.sort((a, b) => resolveAgentEventStartMs(a) - resolveAgentEventStartMs(b));
}

async function openAgentSequenceModal(ruleId) {
    activeAgentRuleId = ruleId;
    agentTraceConsoleItems = [];
    resetAgentTraceFilters();
    resetAgentSequenceSettings();
    const modal = document.getElementById('agentSequenceModal');
    const title = document.getElementById('agentSequenceTitle');
    const body = document.getElementById('agentSequenceBody');
    if (modal) modal.style.display = 'flex';
    if (title) title.textContent = ruleId || '-';
    if (body) body.innerHTML = '<div class="agent-trace-console-empty">Loading sequence diagram...</div>';
    syncAgentTraceFilterInputs();
    await loadAgentEvents();
    await refreshAgentTraceConsole();
}

function closeAgentSequenceModal() {
    const modal = document.getElementById('agentSequenceModal');
    const body = document.getElementById('agentSequenceBody');
    const consoleModal = document.getElementById('agentTraceConsoleModal');
    if (modal) modal.style.display = 'none';
    if (body) body.innerHTML = '';
    if (!consoleModal || consoleModal.style.display === 'none') {
        activeAgentRuleId = '';
        agentTraceConsoleItems = [];
        resetAgentTraceFilters();
        syncAgentTraceFilterInputs();
        loadAgentEvents();
    }
}

function renderAgentSequenceDiagram() {
    const body = document.getElementById('agentSequenceBody');
    const stats = document.getElementById('agentSequenceSearchStats');
    if (!body) return;
    if (!agentTraceConsoleItems.length) {
        body.innerHTML = '<div class="agent-trace-console-empty">No trace logs</div>';
        if (stats) stats.textContent = '';
        return;
    }
    const term = agentTraceConsoleSearchTerm.toLowerCase();
    const filters = buildAgentTraceFilters();
    const traces = buildAgentSequenceTraces(agentTraceConsoleItems, filters, term);
    if (!traces.length) {
        body.innerHTML = '<div class="agent-trace-console-empty">No call chain matched the current filters</div>';
        if (stats) stats.textContent = buildAgentFilterStatsText(0, filters, term, 0);
        return;
    }
    const nodeCount = traces.reduce((sum, trace) => sum + trace.calls.length, 0);
    body.innerHTML = `
        ${renderAgentSequenceSettingsBar()}
        <div class="agent-trace-console-summary">
            <div><span>Rule</span><strong>${highlightAgentText(activeAgentRuleId || '-', term)}</strong></div>
            <div><span>Traces</span><strong>${traces.length}</strong></div>
            <div><span>Visible Nodes</span><strong>${nodeCount}</strong></div>
            <div><span>Services</span><strong>${highlightAgentText(joinUnique(agentTraceConsoleItems, 'serviceName'), term)}</strong></div>
        </div>
        <div class="agent-sequence-list">${traces.map(renderAgentSequenceTraceCard).join('')}</div>
    `;
    if (stats) stats.textContent = buildAgentFilterStatsText(nodeCount, filters, term, nodeCount);
}

function resetAgentSequenceSettings() {
    agentSequenceHiddenLaneKeys = new Set();
    agentSequenceHiddenLaneUndoStack = [];
    agentSequenceMinGapPx = 18;
}

function renderAgentSequenceSettingsBar() {
    return `
        <div class="agent-sequence-settings">
            <label>
                <span>Min gap</span>
                <input id="agentSequenceMinGap" type="number" min="0" max="96" step="2" value="${escapeHtml(agentSequenceMinGapPx)}" onchange="updateAgentSequenceMinGap(this.value)">
            </label>
            <button class="btn-default btn-sm" type="button" onclick="undoAgentSequenceHideLane()" ${agentSequenceHiddenLaneUndoStack.length ? '' : 'disabled'}>Undo</button>
            <button class="btn-default btn-sm" type="button" onclick="restoreAgentSequenceLanes()" ${agentSequenceHiddenLaneKeys.size ? '' : 'disabled'}>Restore</button>
            <span>${agentSequenceHiddenLaneKeys.size} hidden columns</span>
        </div>
    `;
}

function updateAgentSequenceMinGap(value) {
    const next = Math.max(0, Math.min(96, Number(value || 0)));
    agentSequenceMinGapPx = Number.isFinite(next) ? next : 18;
    renderAgentSequenceDiagram();
}

function hideAgentSequenceLane(laneKey) {
    const key = String(laneKey || '');
    if (!key || key === 'entry' || agentSequenceHiddenLaneKeys.has(key)) return;
    agentSequenceHiddenLaneKeys.add(key);
    agentSequenceHiddenLaneUndoStack.push(key);
    renderAgentSequenceDiagram();
}

function undoAgentSequenceHideLane() {
    const key = agentSequenceHiddenLaneUndoStack.pop();
    if (!key) return;
    agentSequenceHiddenLaneKeys.delete(key);
    renderAgentSequenceDiagram();
}

function restoreAgentSequenceLanes() {
    agentSequenceHiddenLaneKeys = new Set();
    agentSequenceHiddenLaneUndoStack = [];
    renderAgentSequenceDiagram();
}

function buildAgentSequenceTraces(items, filters, term) {
    return items.map((item, eventIndex) => buildAgentSequenceTrace(item, eventIndex, filters, term))
        .filter(trace => trace && trace.calls.length)
        .sort((a, b) => compareAgentSortNs(a.startedNs, b.startedNs) || String(a.traceId).localeCompare(String(b.traceId)));
}

function buildAgentSequenceTrace(item, eventIndex, filters, term) {
    const requestText = `${item.method || '-'} ${item.path || '-'}${item.query ? '?' + item.query : ''}`;
    const entryStartNs = resolveAgentEventStartNs(item);
    const entryEndNs = resolveAgentEventEndNs(item);
    const entryLane = {
        key: 'entry',
        label: `${item.serviceName || 'Entry'} ${requestText}`,
        compactLabel: requestText,
        shortLabel: 'ENTRY'
    };
    const allCalls = buildAgentSequenceCalls(item, eventIndex, requestText, entryLane);
    const visibleCalls = allCalls.filter(call => agentNodeMatchesFilters(call, filters, term));
    if (!visibleCalls.length && !agentNodeMatchesFilters(allCalls[0], filters, term)) return null;

    const visibleIds = new Set(visibleCalls.map(call => call.spanId).filter(Boolean));
    const requiredIds = new Set(visibleIds);
    allCalls.forEach(call => {
        if (!visibleIds.has(call.spanId)) return;
        let parentId = call.parentSpanId;
        while (parentId) {
            const parent = allCalls.find(candidate => candidate.spanId === parentId);
            if (!parent) break;
            requiredIds.add(parent.spanId);
            parentId = parent.parentSpanId;
        }
    });
    const requiredCalls = allCalls.filter(call => call.isEntry || requiredIds.has(call.spanId) || visibleIds.has(call.spanId));
    const calls = requiredCalls.filter(call => call.isEntry || !agentSequenceHiddenLaneKeys.has(call.laneKey));
    const laneMap = new Map([[entryLane.key, entryLane]]);
    calls.forEach(call => {
        if (!laneMap.has(call.laneKey)) {
            laneMap.set(call.laneKey, {
                key: call.laneKey,
                label: call.laneLabel,
                compactLabel: call.laneCompactLabel,
                shortLabel: call.laneShortLabel
            });
        }
    });
    const lanes = Array.from(laneMap.values());
    const laneIndex = new Map(lanes.map((lane, index) => [lane.key, index]));
    const spanLane = new Map(calls.map(call => [call.spanId, call.laneKey]));
    const allCallBySpanId = new Map(allCalls.map(call => [call.spanId, call]));
    const startedNs = minAgentNs(calls.map(call => call.startedNs)) || entryStartNs;
    const endedNs = maxAgentNs(calls.map(call => call.endedNs)) || entryEndNs;
    const durationNs = endedNs > startedNs ? endedNs - startedNs : 1000000n;
    const scale = adjustAgentSequenceScaleForMinGap(calls, resolveAgentSequenceScale(durationNs));
    const positionedCalls = calls.map((call, index) => {
        const top = 28 + Number((call.startedNs - startedNs) / scale);
        const height = Math.max(18, Number((call.endedNs - call.startedNs) / scale));
        const lane = laneIndex.get(call.laneKey) || 0;
        const parentLaneKey = resolveAgentSequenceVisibleParentLaneKey(call, spanLane, allCallBySpanId);
        const parentLane = laneIndex.get(parentLaneKey || 'entry') ?? 0;
        return {
            ...call,
            lane,
            parentLane,
            top,
            height,
            arrowTop: top + 8,
            order: index
        };
    });
    const bodyHeight = Math.max(180, Math.max(...positionedCalls.map(call => call.top + call.height + 30)));
    return {
        traceId: item.traceId || `event-${item.id}`,
        serviceName: item.serviceName || '-',
        requestText,
        created: item.created,
        startedNs,
        endedNs,
        durationNs,
        lanes,
        calls: positionedCalls,
        bodyHeight
    };
}

function resolveAgentSequenceVisibleParentLaneKey(call, spanLane, allCallBySpanId) {
    if (!call.parentSpanId) return 'entry';
    let parentId = call.parentSpanId;
    while (parentId) {
        const laneKey = spanLane.get(parentId);
        if (laneKey) return laneKey;
        const parent = allCallBySpanId.get(parentId);
        if (!parent) break;
        parentId = parent.parentSpanId;
    }
    return 'entry';
}

function buildAgentSequenceCalls(item, eventIndex, requestText, entryLane) {
    const entryStartNs = resolveAgentEventStartNs(item);
    const entryEndNs = resolveAgentEventEndNs(item);
    const calls = [{
        isEntry: true,
        spanId: `entry-${eventIndex}`,
        parentSpanId: '',
        laneKey: entryLane.key,
        laneLabel: entryLane.label,
        laneShortLabel: entryLane.shortLabel,
        name: requestText,
        type: 'API_REQUEST',
        status: String(item.status || '-'),
        duration: `${item.durationMs || 0}ms`,
        detail: '',
        traceId: item.traceId || '-',
        startedNs: entryStartNs,
        endedNs: entryEndNs,
        sortNs: entryStartNs,
        matchText: buildAgentNodeMatchText(item.serviceName, requestText, 'API_REQUEST', item.traceId, item.method, item.path, item.status)
    }];
    buildAgentSpanTree(parseAgentSpans(item.spans)).forEach((span, spanIndex) => {
        const node = normalizeAgentSpanNode(span, item, eventIndex, spanIndex, requestText);
        const durationNs = agentBigIntOrNull(span.durationNanos) || agentDurationMsToNs(span.durationMs);
        const startedNs = node.sortNs || resolveAgentSpanStartNs(span, item);
        const endedNs = agentBigIntOrNull(span.endedAtNanos) || (startedNs + durationNs);
        const laneInfo = resolveAgentSequenceLane(span, node);
        calls.push({
            ...node,
            laneKey: laneInfo.key,
            laneLabel: laneInfo.label,
            laneCompactLabel: laneInfo.compactLabel,
            laneShortLabel: laneInfo.shortLabel,
            methodLabel: laneInfo.methodLabel,
            startedNs,
            endedNs,
            sortNs: startedNs
        });
    });
    return calls.sort((a, b) => compareAgentSortNs(a.startedNs, b.startedNs) || String(a.spanId).localeCompare(String(b.spanId)));
}

function renderAgentSequenceTraceCard(trace) {
    const columns = Math.max(1, trace.lanes.length);
    const laneWidth = 230;
    return `
        <section class="agent-sequence-trace">
            <div class="agent-sequence-trace-head">
                <div>
                    <div class="agent-sequence-trace-title">${escapeHtml(trace.requestText)}</div>
                    <div class="agent-sequence-trace-meta">traceId=${escapeHtml(trace.traceId)} | service=${escapeHtml(trace.serviceName)} | cost=${escapeHtml(formatAgentDuration(trace.durationNs))}</div>
                </div>
                <div class="agent-sequence-trace-time">${escapeHtml(formatAgentNsOrTime(trace.startedNs, trace.created))}</div>
            </div>
            <div class="agent-sequence-grid" style="--agent-sequence-columns:${columns};--agent-sequence-lane-width:${laneWidth}px">
                <div class="agent-sequence-lane-head" style="grid-template-columns:repeat(${columns}, var(--agent-sequence-lane-width))">
                    ${trace.lanes.map(lane => `
                        <div class="agent-sequence-lane-label" title="${escapeHtml(lane.label)}">
                            ${lane.key === 'entry' ? '' : `<button type="button" class="agent-sequence-lane-hide" title="Hide column" onclick="hideAgentSequenceLane('${escapeAttr(lane.key)}')">x</button>`}
                            <strong>${escapeHtml(lane.shortLabel)}</strong>
                            <span>${escapeHtml(lane.compactLabel || lane.label)}</span>
                        </div>
                    `).join('')}
                </div>
                <div class="agent-sequence-canvas" style="height:${trace.bodyHeight}px;width:${columns * laneWidth}px">
                    ${trace.lanes.map((lane, index) => renderAgentSequenceLifeline(index, trace.bodyHeight)).join('')}
                    ${trace.calls.filter(call => !call.isEntry).map(call => renderAgentSequenceArrow(call)).join('')}
                    ${trace.calls.map(call => renderAgentSequenceActivation(call)).join('')}
                </div>
            </div>
        </section>
    `;
}

function renderAgentSequenceLifeline(index, height) {
    return `<div class="agent-sequence-lifeline" style="left:calc(${index} * var(--agent-sequence-lane-width) + var(--agent-sequence-lane-width) / 2);height:${height}px"></div>`;
}

function renderAgentSequenceArrow(call) {
    const from = Math.max(0, Number(call.parentLane || 0));
    const to = Math.max(0, Number(call.lane || 0));
    const label = escapeHtml(call.methodLabel || call.name || '');
    if (from === to) {
        return `
            <div class="agent-sequence-arrow is-self" style="top:${call.arrowTop}px;left:calc(${to} * var(--agent-sequence-lane-width) + var(--agent-sequence-lane-width) / 2 + 18px);width:74px" title="${escapeHtml(call.name || '')}">
                <span>${label}</span>
            </div>
        `;
    }
    const leftLane = Math.min(from, to);
    const widthLanes = Math.abs(to - from);
    const direction = from < to ? 'is-forward' : 'is-backward';
    return `
        <div class="agent-sequence-arrow ${direction}" style="top:${call.arrowTop}px;left:calc(${leftLane} * var(--agent-sequence-lane-width) + var(--agent-sequence-lane-width) / 2);width:calc(${widthLanes} * var(--agent-sequence-lane-width))" title="${escapeHtml(call.name || '')}">
            <span>${label}</span>
        </div>
    `;
}

function renderAgentSequenceActivation(call) {
    const statusClass = agentLogStatusClass(call.status);
    return `
        <div class="agent-sequence-activation ${statusClass}" style="top:${call.top}px;left:calc(${call.lane} * var(--agent-sequence-lane-width) + var(--agent-sequence-lane-width) / 2);height:${call.height}px" title="${escapeHtml(call.name || '')}">
            <div class="agent-sequence-activation-title">${escapeHtml(call.duration || '-')}</div>
            <div class="agent-sequence-activation-meta">${escapeHtml(call.status || '')}</div>
        </div>
    `;
}

function resolveAgentSequenceLane(span, node) {
    const handlerClass = String(span.handlerClass || '').trim();
    const handlerMethod = String(span.handlerMethod || '').trim();
    const spanType = String(node.type || span.type || 'SPAN').toUpperCase();
    if (handlerClass) {
        const method = handlerMethod || extractAgentMethodName(node.name);
        const fileName = lastAgentPathSegment(handlerClass);
        const label = `${spanType} ${handlerClass}`;
        const compactLabel = `${spanType} ${compactAgentJavaPath(handlerClass)}`;
        return {
            key: `${spanType}:${handlerClass}`,
            label,
            compactLabel,
            methodLabel: method || fileName,
            shortLabel: `${spanType} ${fileName}`
        };
    }
    const fallback = String(node.name || node.type || 'unknown').trim();
    const fileName = extractAgentFileName(fallback);
    const label = `${spanType} ${fileName}`;
    return {
        key: `${spanType}:${fileName}`,
        label,
        compactLabel: label,
        methodLabel: extractAgentMethodName(fallback) || fallback,
        shortLabel: label.length > 34 ? label.slice(0, 31) + '...' : label
    };
}

function extractAgentMethodName(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const parenIndex = text.indexOf('(');
    const clean = parenIndex >= 0 ? text.slice(0, parenIndex) : text;
    return lastAgentPathSegment(clean);
}

function lastAgentPathSegment(value) {
    const parts = String(value || '').split(/[.$/\\]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : String(value || '');
}

function compactAgentJavaPath(value) {
    const text = String(value || '').trim();
    const parts = text.split('.').filter(Boolean);
    if (parts.length <= 4) return text;
    const method = parts[parts.length - 1];
    const className = parts[parts.length - 2];
    const packageParts = parts.slice(0, -2);
    const compactPackage = packageParts.map((part, index) => {
        const keepFull = index >= packageParts.length - 2 || part.length <= 3;
        return keepFull ? part : part.charAt(0);
    });
    return [...compactPackage, className, method].join('.');
}

function extractAgentFileName(value) {
    const text = String(value || '').trim();
    if (!text) return 'unknown';
    const clean = text.replace(/\(.*$/, '');
    const parts = clean.split(/[.$/\\]+/).filter(Boolean);
    if (parts.length >= 2) return parts[parts.length - 2];
    return parts[0] || clean;
}

function agentDurationMsToNs(value) {
    const ms = Number(value || 0);
    return BigInt(Math.max(0, Number.isFinite(ms) ? Math.round(ms) : 0)) * 1000000n;
}

function minAgentNs(values) {
    return values.reduce((min, value) => {
        const ns = agentBigIntOrNull(value);
        if (ns === null) return min;
        return min === null || ns < min ? ns : min;
    }, null);
}

function maxAgentNs(values) {
    return values.reduce((max, value) => {
        const ns = agentBigIntOrNull(value);
        if (ns === null) return max;
        return max === null || ns > max ? ns : max;
    }, null);
}

function resolveAgentSequenceScale(durationNs) {
    const targetHeight = 420n;
    const minScale = 250000n;
    const scale = durationNs / targetHeight;
    return scale > minScale ? scale : minScale;
}

function adjustAgentSequenceScaleForMinGap(calls, scale) {
    if (!agentSequenceMinGapPx || agentSequenceMinGapPx <= 0) return scale;
    let next = scale;
    const byLane = new Map();
    calls.forEach(call => {
        const key = call.laneKey || 'entry';
        if (!byLane.has(key)) byLane.set(key, []);
        byLane.get(key).push(call.startedNs);
    });
    byLane.forEach(values => {
        const sorted = values
            .map(value => agentBigIntOrNull(value))
            .filter(value => value !== null)
            .sort((a, b) => compareAgentSortNs(a, b));
        for (let i = 1; i < sorted.length; i++) {
            const delta = sorted[i] - sorted[i - 1];
            if (delta <= 0n) continue;
            const maxScale = delta / BigInt(agentSequenceMinGapPx);
            if (maxScale > 0n && maxScale < next) next = maxScale;
        }
    });
    return next > 0n ? next : 1n;
}

function buildAgentTraceFilters() {
    return {
        include: buildAgentPatternMatcher(agentTraceIncludePattern),
        exclude: buildAgentPatternMatcher(agentTraceExcludePattern)
    };
}

function buildAgentPatternMatcher(rawText) {
    const parts = String(rawText || '')
        .split(/[\n,]+/)
        .map(item => item.trim())
        .filter(Boolean);
    if (!parts.length) return null;
    const matchers = parts.map(buildAgentSinglePatternMatcher).filter(Boolean);
    if (!matchers.length) return null;
    return value => matchers.some(matcher => matcher(value));
}

function buildAgentSinglePatternMatcher(pattern) {
    if (!pattern) return null;
    const directRegex = pattern.match(/^\/(.+)\/([gimsuy]*)$/);
    if (directRegex) {
        try {
            const flags = directRegex[2].includes('i') ? directRegex[2] : `${directRegex[2]}i`;
            const regex = new RegExp(directRegex[1], flags.replace(/g/g, ''));
            return value => regex.test(String(value || ''));
        } catch (e) {
            return null;
        }
    }
    if (pattern.toLowerCase().startsWith('re:')) {
        try {
            const regex = new RegExp(pattern.slice(3), 'i');
            return value => regex.test(String(value || ''));
        } catch (e) {
            return null;
        }
    }
    if (pattern.includes('*') || pattern.includes('?')) {
        const regexText = `^${escapeAgentRegex(pattern).replace(/\\\*/g, '.*').replace(/\\\?/g, '.')}$`;
        const regex = new RegExp(regexText, 'i');
        return value => regex.test(String(value || ''));
    }
    const needle = pattern.toLowerCase();
    return value => String(value || '').toLowerCase().includes(needle);
}

function escapeAgentRegex(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function agentNodeMatchesSearch(node, term) {
    return term ? String(node.matchText || '').toLowerCase().includes(term) : false;
}

function agentNodeMatchesFilters(node, filters, term) {
    const text = node.matchText || '';
    if (term && !String(text).toLowerCase().includes(term)) return false;
    if (filters.include && !filters.include(text)) return false;
    if (filters.exclude && filters.exclude(text)) return false;
    return true;
}

function buildAgentFilterStatsText(count, filters, term, matchedCount = count) {
    const tags = [];
    if (term) tags.push(`search=${matchedCount}`);
    if (filters.include) tags.push('include');
    if (filters.exclude) tags.push('exclude');
    return tags.length ? `${count} visible nodes · ${tags.join(' · ')}` : `${count} visible nodes`;
}

function buildAgentNodeMatchText(...parts) {
    return parts.filter(Boolean).map(item => typeof item === 'string' ? item : JSON.stringify(item)).join(' ');
}

function resolveAgentEventStartMs(item) {
    const startedAt = Number(item?.startedAt || 0);
    if (startedAt > 0) return startedAt;
    const created = new Date(item?.created || 0).getTime();
    return Number.isFinite(created) ? created : 0;
}

function resolveAgentEventStartNs(item) {
    return BigInt(Math.max(0, resolveAgentEventStartMs(item))) * 1000000n;
}

function resolveAgentEventEndNs(item) {
    const startNs = resolveAgentEventStartNs(item);
    const durationNs = BigInt(Math.max(0, Number(item?.durationMs || 0))) * 1000000n;
    return startNs + durationNs;
}

function resolveAgentSpanStartNs(span, item) {
    const exact = agentBigIntOrNull(span.startedAtNanos || span.startTimeNanos);
    if (exact !== null) return exact;
    const startedAt = Number(span.startedAt || 0);
    if (startedAt > 0) return BigInt(startedAt) * 1000000n;
    return resolveAgentEventStartNs(item);
}

function formatAgentNsOrTime(ns, fallback) {
    return formatAgentNanoTime(ns) || formatAgentTime(fallback);
}

function compareAgentSortNs(a, b) {
    const left = agentBigIntOrNull(a);
    const right = agentBigIntOrNull(b);
    if (left !== null && right !== null) {
        if (left < right) return -1;
        if (left > right) return 1;
        return 0;
    }
    return 0;
}

function compareAgentNodeOrder(a, b) {
    return compareAgentSortNs(a.sortNs, b.sortNs) || String(a.__order || '').localeCompare(String(b.__order || ''));
}

function formatAgentDelta(baseNs, currentNs) {
    const start = agentBigIntOrNull(baseNs);
    const current = agentBigIntOrNull(currentNs);
    if (start === null || current === null || current < start) return '+0ms';
    const deltaNs = current - start;
    const wholeMs = deltaNs / 1000000n;
    const fraction = (deltaNs % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
    return fraction ? `+${wholeMs}.${fraction}ms` : `+${wholeMs}ms`;
}

function parseAgentSpans(text) {
    const spans = parseAgentJSON(text);
    return Array.isArray(spans) ? spans : [];
}

function buildAgentSpanTree(spans) {
    const normalized = spans
        .filter(span => span && typeof span === 'object')
        .map((span, index) => ({ ...span, __index: index, __children: [] }));
    const byId = new Map();
    normalized.forEach(span => {
        if (span.spanId) byId.set(String(span.spanId), span);
    });
    const roots = [];
    normalized.forEach(span => {
        const parent = span.parentSpanId ? byId.get(String(span.parentSpanId)) : null;
        if (parent && parent !== span) {
            parent.__children.push(span);
        } else {
            roots.push(span);
        }
    });
    const sortNodes = nodes => nodes.sort((a, b) => compareAgentSpanStart(a, b) || a.__index - b.__index);
    const result = [];
    const visit = (span, fallbackDepth) => {
        const depth = Number.isFinite(Number(span.depth)) ? Number(span.depth) : fallbackDepth;
        result.push({ ...span, depth });
        sortNodes(span.__children).forEach(child => visit(child, depth + 1));
    };
    sortNodes(roots).forEach(span => visit(span, 0));
    return result;
}

function compareAgentSpanStart(a, b) {
    const an = agentBigIntOrNull(a.startedAtNanos || a.startTimeNanos);
    const bn = agentBigIntOrNull(b.startedAtNanos || b.startTimeNanos);
    if (an !== null && bn !== null) {
        if (an < bn) return -1;
        if (an > bn) return 1;
        return 0;
    }
    return Number(a.startedAt || 0) - Number(b.startedAt || 0);
}

function compactAgentLogValue(value) {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'string') {
        const parsed = parseAgentJSON(value);
        if (parsed !== value) return compactAgentLogValue(parsed);
        return value.replace(/\s+/g, ' ').trim();
    }
    return JSON.stringify(value);
}

function formatAgentNanoTime(value) {
    const ns = agentBigIntOrNull(value);
    if (ns === null) return '';
    const ms = ns / 1000000n;
    const fraction = (ns % 1000000000n).toString().padStart(9, '0');
    const date = new Date(Number(ms));
    if (Number.isNaN(date.getTime())) return String(value);
    const pad = number => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${fraction}`;
}

function formatAgentDuration(durationNanos, durationMs) {
    const ns = agentBigIntOrNull(durationNanos);
    if (ns !== null) {
        const wholeMs = ns / 1000000n;
        const msFraction = (ns % 1000000n).toString().padStart(6, '0');
        return `${wholeMs}.${msFraction}ms`;
    }
    return durationMs != null ? `${durationMs}ms` : '';
}

function agentBigIntOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    try {
        return BigInt(String(value));
    } catch (e) {
        return null;
    }
}

function agentLogTypeClass(type) {
    const normalized = String(type || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return normalized || 'default';
}

function agentLogStatusClass(status) {
    const text = String(status || '').toLowerCase();
    const code = Number(status);
    if (text.indexOf('error') >= 0 || text.indexOf('fail') >= 0 || code >= 400) return 'agent-log-status-error';
    if (text === 'in' || text === 'start') return 'agent-log-status-in';
    return 'agent-log-status-ok';
}

function renderAgentEventCard(item, index, term, matched) {
    return `
        <section class="agent-trace-event-card${matched ? ' is-match' : ''}">
            <div class="agent-trace-event-head">
                <div>
                    <div class="agent-trace-event-index">#${String(index + 1).padStart(3, '0')} · event ${escapeHtml(item.id || '-')}</div>
                    <div class="agent-trace-event-request">${highlightAgentText(`${item.method || '-'} ${item.path || '-'}${item.query ? '?' + item.query : ''}`, term)}</div>
                </div>
                <div class="agent-trace-event-meta">
                    <span>${highlightAgentText(formatAgentTime(item.created), term)}</span>
                    <span class="${agentStatusClass(item.status)}">${escapeHtml(item.status || '-')}</span>
                    <span>${escapeHtml(item.durationMs || 0)}ms</span>
                </div>
            </div>
            <div class="agent-trace-event-grid">
                ${renderAgentKv('Trace', item.traceId, term)}
                ${renderAgentKv('Service', item.serviceName, term)}
                ${renderAgentKv('Instance', item.instanceId, term)}
                ${renderAgentKv('Env', item.environment, term)}
                ${renderAgentKv('User', item.userId, term)}
                ${renderAgentKv('Device', item.deviceId, term)}
            </div>
            ${renderAgentBlock('Request Headers', parseAgentJSON(item.requestHeaders), term)}
            ${renderAgentBlock('Request Params', parseAgentJSON(item.parameters), term)}
            ${renderAgentBlock('Request Body', item.requestBody, term)}
            ${renderAgentBlock('Response Headers', parseAgentJSON(item.responseHeaders), term)}
            ${renderAgentBlock('Response Body', item.responseBody, term)}
            ${renderAgentBlock('Spans', parseAgentJSON(item.spans), term)}
        </section>
    `;
}

function renderAgentKv(label, value, term) {
    return `
        <div class="agent-trace-kv">
            <span>${escapeHtml(label)}</span>
            <strong>${highlightAgentText(value || '-', term)}</strong>
        </div>
    `;
}

function renderAgentBlock(title, value, term) {
    const text = formatAgentValue(value);
    if (!text) return '';
    return `
        <details class="agent-trace-block" open>
            <summary>${escapeHtml(title)}</summary>
            <pre>${highlightAgentText(text, term)}</pre>
        </details>
    `;
}

function formatAgentValue(value) {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'string') {
        const parsed = parseAgentJSON(value);
        if (parsed !== value) return formatAgentValue(parsed);
        return value.trim();
    }
    return JSON.stringify(value, null, 2);
}

function highlightAgentText(value, term) {
    const text = String(value || '');
    if (!term) return escapeHtml(text);
    const lowerText = text.toLowerCase();
    const lowerTerm = term.toLowerCase();
    let cursor = 0;
    let html = '';
    while (true) {
        const index = lowerText.indexOf(lowerTerm, cursor);
        if (index === -1) break;
        html += escapeHtml(text.slice(cursor, index));
        html += `<mark>${escapeHtml(text.slice(index, index + term.length))}</mark>`;
        cursor = index + term.length;
    }
    html += escapeHtml(text.slice(cursor));
    return html;
}

function buildAgentSearchText(item) {
    return [
        item.id,
        item.traceId,
        item.ruleId,
        item.serviceName,
        item.instanceId,
        item.environment,
        item.userId,
        item.deviceId,
        item.method,
        item.path,
        item.query,
        item.status,
        item.durationMs,
        item.requestHeaders,
        item.parameters,
        item.requestBody,
        item.responseHeaders,
        item.responseBody,
        item.spans,
        item.created
    ].filter(value => value !== undefined && value !== null).join('\n');
}

function agentStatusClass(status) {
    const code = Number(status);
    if (code >= 200 && code < 300) return 'agent-status-ok';
    if (code >= 400) return 'agent-status-error';
    return 'agent-status-neutral';
}

function countAgentTraces(items) {
    return new Set(items.map(item => item.traceId || `event-${item.id}`)).size;
}

function joinUnique(items, key) {
    const values = Array.from(new Set(items.map(item => item[key]).filter(Boolean)));
    return values.length ? values.join(',') : '-';
}

function formatAgentTime(value) {
    return value ? new Date(value).toLocaleString() : '-';
}

function agentEventMatchText(item) {
    const userDevice = `${item.userId || '-'} / ${item.deviceId || '-'}`;
    return userDevice === '- / -' ? `rule=${item.ruleId || '-'}` : userDevice;
}

function parseAgentJSON(text) {
    try {
        return JSON.parse(text || 'null');
    } catch (e) {
        return text || '';
    }
}

function agentLocationLabel(value) {
    const map = { header: 'header', query: 'query', body: 'body' };
    return map[value] || 'query';
}

function escapeAttr(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
