// ========== 测试流编排器 ==========

let flowNodes = [];
let flowEdges = [];
let flowVarPool = {};
let flowApis = [];
let flowTestUsers = [];
let flowServices = [];
let flowApisByServiceId = {};
let flowTestUsersByServiceId = {};
let flowVariableScripts = [];
let flowDbConnections = [];
let flowFolders = [];
let selectedFlowFolderId = null;
let flowServiceId = null;
let nextNodeSeq = 1;
let editingNodeKey = null;
let canvasZoom = 1;
let branchFromKey = null;
let executedNodeKeys = new Set();
let flowAborted = false;
let editingEdgeKey = null;
let flowResultBtnHideTimer = null;
let flowCanvasPanSuppressClick = false;
let flowJsonViewerRegistry = {};
let flowJsonViewerRegistrySeq = 1;
let flowJsonViewerState = {
    title: 'JSON 预览',
    data: null,
    viewType: 'json'
};
const FLOW_GLOBAL_CODE_ASSERTION_STORAGE_KEY = 'flowGlobalCodeAssertion';
const FLOW_FOLDER_EXPANDED_STORAGE_KEY = 'flowFolderExpanded';
const NODE_DETAIL_PANEL_WIDTH_STORAGE_KEY = 'nodeDetailPanelWidth';
const NODE_DETAIL_PANEL_MIN_WIDTH = 300;
const NODE_DETAIL_PANEL_MAX_WIDTH = 720;
const FLOW_RESULT_BUTTON_AUTO_HIDE_MS = 2600;
const FLOW_GLOBAL_USER_ALIAS = '';
const FLOW_DEFAULT_LINE_COLOR = '#1677ff';
const FLOW_ALIAS_COLOR_PALETTE = ['#1677ff', '#13c2c2', '#52c41a', '#fa8c16', '#eb2f96', '#2f54eb', '#a0d911', '#d46b08'];
const FLOW_SERVICE_COLOR_PALETTE = ['#16a34a', '#1677ff', '#dc2626', '#7c3aed', '#0891b2', '#ea580c', '#be123c', '#4f46e5', '#0f766e', '#ca8a04'];
const FLOW_CANVAS_MIN_NODE_X = 0;
const FLOW_CANVAS_MIN_NODE_Y = 0;

function readFlowPositionCoordinate(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function normalizeFlowNodePosition(position, fallbackX = 200, fallbackY = 200) {
    return {
        x: Math.max(FLOW_CANVAS_MIN_NODE_X, readFlowPositionCoordinate(position && position.x, fallbackX)),
        y: Math.max(FLOW_CANVAS_MIN_NODE_Y, readFlowPositionCoordinate(position && position.y, fallbackY))
    };
}

function compactFlowUrl(url, head = 34, tail = 24) {
    const text = String(url || '');
    if (text.length <= head + tail + 5) return text;
    return text.slice(0, head) + '***' + text.slice(-tail);
}

function compactFlowPathUrl(url, maxLength = 34) {
    const text = String(url || '');
    if (text.length <= maxLength) return text;

    const queryIndex = text.indexOf('?');
    const path = queryIndex >= 0 ? text.slice(0, queryIndex) : text;
    const query = queryIndex >= 0 ? text.slice(queryIndex) : '';
    const leadingSlash = path.startsWith('/');
    const segments = path.split('/').filter(Boolean);
    if (segments.length <= 2) return compactFlowUrl(text, Math.max(8, maxLength - 14), 10);

    const compactSegment = (segment) => {
        if (!segment) return segment;
        if (segment.length <= 2) return segment;
        if (/^v\d+$/i.test(segment)) return segment;
        return segment.slice(0, Math.min(2, segment.length)) + '*';
    };

    for (let keepTail = Math.min(segments.length - 1, 3); keepTail >= 1; keepTail--) {
        const head = segments.slice(0, segments.length - keepTail).map(compactSegment);
        const tail = segments.slice(-keepTail);
        let candidate = (leadingSlash ? '/' : '') + [...head, '...', ...tail].join('/');
        if (query) candidate += compactFlowUrl(query, 4, 6);
        if (candidate.length <= maxLength) return candidate;
    }

    const candidate = (leadingSlash ? '/' : '') + segments.map(compactSegment).join('/');
    return candidate.length <= maxLength ? candidate : compactFlowUrl(candidate, Math.max(8, maxLength - 14), 10);
}

function getNodeApiUrl(node) {
    const apiInfo = node && node.config && node.config.apiId ? getFlowApisForNode(node).find(a => a.id == node.config.apiId) : null;
    return (node && node.config && node.config.apiUrl) || (apiInfo ? apiInfo.url : '');
}

function flowHttpMethods(methods) {
    const seen = new Set();
    const result = [];
    String(methods || '').split(/[,;\/|\s]+/).forEach((item) => {
        const method = item.trim().toUpperCase();
        if (!method) return;
        if (method === 'ALL') {
            ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'].forEach((expanded) => {
                if (!seen.has(expanded)) {
                    seen.add(expanded);
                    result.push(expanded);
                }
            });
            return;
        }
        if (!seen.has(method)) {
            seen.add(method);
            result.push(method);
        }
    });
    return result;
}

function flowFirstHttpMethod(methods, fallback = 'GET') {
    const items = flowHttpMethods(methods);
    return items.length ? items[0] : fallback;
}

function getNodeHttpMethod(node) {
    const apiInfo = node && node.config && node.config.apiId ? getFlowApisForNode(node).find(a => a.id == node.config.apiId) : null;
    return flowFirstHttpMethod((node && node.config && node.config.httpMethod) || (apiInfo ? apiInfo.httpMethod : '') || 'GET');
}

function normalizeFlowServiceId(value) {
    const id = parseInt(value, 10);
    return id > 0 ? id : 0;
}

function getFlowNodeServiceId(node) {
    return normalizeFlowServiceId(node && node.config ? node.config.serviceId : 0) || normalizeFlowServiceId(flowServiceId);
}

function isMainFlowServiceNode(node) {
    return getFlowNodeServiceId(node) === normalizeFlowServiceId(flowServiceId);
}

function getFlowServiceName(serviceId) {
    const id = normalizeFlowServiceId(serviceId);
    const service = (flowServices || []).find((item) => item.id == id) ||
        ((typeof allServices !== 'undefined' ? allServices : []) || []).find((item) => item.id == id);
    return service ? (service.name || `项目${id}`) : (id ? `项目${id}` : '主项目');
}

function getFlowServiceColor(serviceId) {
    const mainId = normalizeFlowServiceId(flowServiceId);
    const id = normalizeFlowServiceId(serviceId) || mainId;
    if (!id || id === mainId) return FLOW_SERVICE_COLOR_PALETTE[0];
    const secondaryColors = FLOW_SERVICE_COLOR_PALETTE.slice(1);
    const index = Math.abs((id * 2654435761) | 0) % secondaryColors.length;
    return secondaryColors[index];
}

function flowHexToRgb(hexColor) {
    const color = String(hexColor || '').replace('#', '');
    if (color.length !== 6) return null;
    const value = parseInt(color, 16);
    if (!Number.isFinite(value)) return null;
    return {
        r: (value >> 16) & 255,
        g: (value >> 8) & 255,
        b: value & 255
    };
}

function flowMixHexColor(hexColor, targetHexColor = '#ffffff', weight = 0.86) {
    const source = flowHexToRgb(hexColor);
    const target = flowHexToRgb(targetHexColor);
    if (!source || !target) return '#ffffff';
    const mix = (a, b) => Math.round(a * (1 - weight) + b * weight);
    return '#' + [mix(source.r, target.r), mix(source.g, target.g), mix(source.b, target.b)]
        .map(value => value.toString(16).padStart(2, '0'))
        .join('');
}

function getFlowServiceColorVars(serviceId) {
    const color = getFlowServiceColor(serviceId);
    return {
        color,
        fill: flowMixHexColor(color, '#ffffff', 0.9),
        soft: flowMixHexColor(color, '#ffffff', 0.82)
    };
}

function getFlowApisForService(serviceId) {
    const id = String(normalizeFlowServiceId(serviceId) || normalizeFlowServiceId(flowServiceId));
    return flowApisByServiceId[id] || (id === String(normalizeFlowServiceId(flowServiceId)) ? flowApis : []);
}

function getFlowApisForNode(node) {
    return getFlowApisForService(getFlowNodeServiceId(node));
}

function getFlowTestUsersForService(serviceId) {
    const id = String(normalizeFlowServiceId(serviceId) || normalizeFlowServiceId(flowServiceId));
    return flowTestUsersByServiceId[id] || (id === String(normalizeFlowServiceId(flowServiceId)) ? flowTestUsers : []);
}

function getFlowTestUsersForNode(node) {
    return getFlowTestUsersForService(getFlowNodeServiceId(node));
}

function ensureFlowNameEditor() {
    if (document.getElementById('flowNameInput')) return;
    const serviceSelect = document.getElementById('flowServiceSelect');
    if (!serviceSelect || !serviceSelect.parentNode) return;
    const wrapper = document.createElement('label');
    wrapper.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;color:#666';
    wrapper.innerHTML = `
        <span>测试流:</span>
        <input id="flowNameInput" type="text" placeholder="未命名测试流"
            style="width:180px;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
    `;
    serviceSelect.parentNode.insertBefore(wrapper, serviceSelect.nextSibling);
    document.getElementById('flowNameInput').addEventListener('input', (event) => {
        currentFlowName = event.target.value.trim();
    });
}

function isDbFlowNode(node) {
    return node && (node.type === 'mysql' || node.type === 'redis');
}

function getDbNodeConfig(node) {
    try {
        const cfg = JSON.parse(node && node.config ? (node.config.paramValues || '{}') : '{}');
        return cfg && typeof cfg === 'object' ? normalizeRedisNodeConfig(cfg) : {};
    } catch (e) {
        return {};
    }
}

function normalizeRedisNodeConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return {};
    if (!('command' in cfg) && !('redisOperation' in cfg) && !('redisCollectionType' in cfg)) return cfg;
    const next = { ...cfg };
    const normalized = deriveRedisOperationState(next);
    next.redisCollectionType = normalized.collectionType;
    next.redisOperation = normalized.operation;
    next.redisInputs = normalized.inputs;
    if (!next.command) next.command = normalized.command;
    if (!Array.isArray(next.args)) next.args = normalized.args;
    return next;
}

function getRedisOperationCatalog() {
    return {
        auto: [
            { value: 'readAuto', label: '自动读取', mode: 'read', command: 'AUTO', fields: [] },
            { value: 'deleteKey', label: '删除整个 Key', mode: 'write', command: 'DEL', fields: [] }
        ],
        string: [
            { value: 'read', label: '读取值', mode: 'read', command: 'GET', fields: [] },
            { value: 'write', label: '写入值', mode: 'write', command: 'SET', fields: [{ name: 'value', label: '值', type: 'textarea', rows: 3, placeholder: '输入字符串值' }] },
            { value: 'deleteKey', label: '删除整个 Key', mode: 'write', command: 'DEL', fields: [] }
        ],
        hash: [
            { value: 'readAll', label: '读取全部字段', mode: 'read', command: 'HGETALL', fields: [] },
            { value: 'readField', label: '读取单个字段', mode: 'read', command: 'HGET', fields: [{ name: 'field', label: '字段名', type: 'text', placeholder: '例如 name' }] },
            { value: 'writeField', label: '写入字段', mode: 'write', command: 'HSET', fields: [{ name: 'field', label: '字段名', type: 'text', placeholder: '例如 name' }, { name: 'value', label: '字段值', type: 'textarea', rows: 3, placeholder: '输入字段值' }] },
            { value: 'deleteFields', label: '删除字段', mode: 'write', command: 'HDEL', fields: [{ name: 'members', label: '字段列表', type: 'textarea', rows: 4, placeholder: '每行一个字段名' }] }
        ],
        list: [
            { value: 'readAll', label: '读取范围', mode: 'read', command: 'LRANGE', fields: [{ name: 'start', label: '开始下标', type: 'number', placeholder: '0' }, { name: 'end', label: '结束下标', type: 'number', placeholder: '-1' }] },
            { value: 'pushRight', label: '尾部追加', mode: 'write', command: 'RPUSH', fields: [{ name: 'members', label: '元素列表', type: 'textarea', rows: 4, placeholder: '每行一个元素值' }] },
            { value: 'pushLeft', label: '头部插入', mode: 'write', command: 'LPUSH', fields: [{ name: 'members', label: '元素列表', type: 'textarea', rows: 4, placeholder: '每行一个元素值' }] },
            { value: 'deleteKey', label: '删除整个 Key', mode: 'write', command: 'DEL', fields: [] }
        ],
        set: [
            { value: 'readAll', label: '读取全部成员', mode: 'read', command: 'SMEMBERS', fields: [] },
            { value: 'addMembers', label: '添加成员', mode: 'write', command: 'SADD', fields: [{ name: 'members', label: '成员列表', type: 'textarea', rows: 4, placeholder: '每行一个成员值' }] },
            { value: 'removeMembers', label: '删除成员', mode: 'write', command: 'SREM', fields: [{ name: 'members', label: '成员列表', type: 'textarea', rows: 4, placeholder: '每行一个成员值' }] },
            { value: 'deleteKey', label: '删除整个 Key', mode: 'write', command: 'DEL', fields: [] }
        ],
        zset: [
            { value: 'readAll', label: '读取范围', mode: 'read', command: 'ZRANGE', fields: [{ name: 'start', label: '开始下标', type: 'number', placeholder: '0' }, { name: 'end', label: '结束下标', type: 'number', placeholder: '-1' }, { name: 'withScores', label: '附带分数', type: 'checkbox' }] },
            { value: 'addMembers', label: '添加成员', mode: 'write', command: 'ZADD', fields: [{ name: 'entries', label: '成员与分数', type: 'textarea', rows: 4, placeholder: '每行一个，格式：member score' }] },
            { value: 'removeMembers', label: '删除成员', mode: 'write', command: 'ZREM', fields: [{ name: 'members', label: '成员列表', type: 'textarea', rows: 4, placeholder: '每行一个成员值' }] },
            { value: 'deleteKey', label: '删除整个 Key', mode: 'write', command: 'DEL', fields: [] }
        ],
        stream: [
            { value: 'readRange', label: '读取范围', mode: 'read', command: 'XRANGE', fields: [{ name: 'start', label: '开始 ID', type: 'text', placeholder: '-' }, { name: 'end', label: '结束 ID', type: 'text', placeholder: '+' }, { name: 'count', label: '条数', type: 'number', placeholder: '100' }] },
            { value: 'deleteKey', label: '删除整个 Key', mode: 'write', command: 'DEL', fields: [] }
        ]
    };
}

function getRedisCollectionTypeOptions() {
    return [
        { value: 'auto', label: '自动识别' },
        { value: 'string', label: '字符串 string' },
        { value: 'hash', label: '哈希 hash' },
        { value: 'list', label: '列表 list' },
        { value: 'set', label: '集合 set' },
        { value: 'zset', label: '有序集合 zset' },
        { value: 'stream', label: '流 stream' }
    ];
}

function getRedisOperationMeta(collectionType, operation) {
    const catalog = getRedisOperationCatalog();
    const list = catalog[collectionType] || catalog.auto;
    return list.find(item => item.value === operation) || list[0];
}

function deriveRedisOperationState(cfg) {
    const collectionType = normalizeRedisCollectionTypeValue(cfg.redisCollectionType || '');
    const operation = normalizeRedisOperationValue(collectionType, cfg.redisOperation || '');
    if (cfg.redisCollectionType && cfg.redisOperation) {
        return {
            collectionType,
            operation,
            inputs: cfg.redisInputs && typeof cfg.redisInputs === 'object' ? cfg.redisInputs : {},
            command: cfg.command || getRedisOperationMeta(collectionType, operation).command,
            args: Array.isArray(cfg.args) ? cfg.args : []
        };
    }
    return deriveRedisOperationStateFromLegacy(cfg.command || 'AUTO', Array.isArray(cfg.args) ? cfg.args : []);
}

function deriveRedisOperationStateFromLegacy(command, args) {
    const cmd = String(command || 'AUTO').trim().toUpperCase();
    const listArgs = Array.isArray(args) ? args.map(item => item == null ? '' : String(item)) : [];
    switch (cmd) {
        case 'AUTO':
        case 'GET':
            return { collectionType: 'auto', operation: 'readAuto', inputs: {}, command: 'AUTO', args: [] };
        case 'SET':
            return { collectionType: 'string', operation: 'write', inputs: { value: listArgs[0] || '' }, command: 'SET', args: listArgs };
        case 'HGETALL':
            return { collectionType: 'hash', operation: 'readAll', inputs: {}, command: 'HGETALL', args: [] };
        case 'HGET':
            return { collectionType: 'hash', operation: 'readField', inputs: { field: listArgs[0] || '' }, command: 'HGET', args: listArgs };
        case 'HSET':
            return { collectionType: 'hash', operation: 'writeField', inputs: { field: listArgs[0] || '', value: listArgs[1] || '' }, command: 'HSET', args: listArgs };
        case 'HDEL':
            return { collectionType: 'hash', operation: 'deleteFields', inputs: { members: listArgs.join('\n') }, command: 'HDEL', args: listArgs };
        case 'LRANGE':
            return { collectionType: 'list', operation: 'readAll', inputs: { start: listArgs[0] || '0', end: listArgs[1] || '-1' }, command: 'LRANGE', args: listArgs };
        case 'RPUSH':
            return { collectionType: 'list', operation: 'pushRight', inputs: { members: listArgs.join('\n') }, command: 'RPUSH', args: listArgs };
        case 'LPUSH':
            return { collectionType: 'list', operation: 'pushLeft', inputs: { members: listArgs.join('\n') }, command: 'LPUSH', args: listArgs };
        case 'SMEMBERS':
            return { collectionType: 'set', operation: 'readAll', inputs: {}, command: 'SMEMBERS', args: [] };
        case 'SADD':
            return { collectionType: 'set', operation: 'addMembers', inputs: { members: listArgs.join('\n') }, command: 'SADD', args: listArgs };
        case 'SREM':
            return { collectionType: 'set', operation: 'removeMembers', inputs: { members: listArgs.join('\n') }, command: 'SREM', args: listArgs };
        case 'ZRANGE':
            return { collectionType: 'zset', operation: 'readAll', inputs: { start: listArgs[0] || '0', end: listArgs[1] || '-1', withScores: listArgs.includes('WITHSCORES') }, command: 'ZRANGE', args: listArgs };
        case 'ZADD':
            return { collectionType: 'zset', operation: 'addMembers', inputs: { entries: joinRedisZSetEntriesForEdit(listArgs) }, command: 'ZADD', args: listArgs };
        case 'ZREM':
            return { collectionType: 'zset', operation: 'removeMembers', inputs: { members: listArgs.join('\n') }, command: 'ZREM', args: listArgs };
        case 'XRANGE':
            return { collectionType: 'stream', operation: 'readRange', inputs: { start: listArgs[0] || '-', end: listArgs[1] || '+', count: normalizeRedisCountForEdit(listArgs) }, command: 'XRANGE', args: listArgs };
        case 'DEL':
            return { collectionType: 'auto', operation: 'deleteKey', inputs: {}, command: 'DEL', args: [] };
        default:
            return { collectionType: 'auto', operation: 'readAuto', inputs: {}, command: 'AUTO', args: [] };
    }
}

function normalizeRedisCollectionTypeValue(value) {
    const text = String(value || '').trim().toLowerCase();
    return ['auto', 'string', 'hash', 'list', 'set', 'zset', 'stream'].includes(text) ? text : 'auto';
}

function normalizeRedisOperationValue(collectionType, value) {
    const meta = getRedisOperationMeta(collectionType, value);
    return meta.value;
}

function splitRedisTextareaValues(value) {
    return String(value || '')
        .split(/\r?\n+/)
        .map(item => item.trim())
        .filter(Boolean);
}

function joinRedisZSetEntriesForEdit(args) {
    const result = [];
    for (let i = 0; i < args.length; i += 2) {
        const score = args[i];
        const member = args[i + 1];
        if (member == null || score == null) continue;
        result.push(`${member} ${score}`);
    }
    return result.join('\n');
}

function normalizeRedisCountForEdit(args) {
    const index = args.findIndex(item => String(item).toUpperCase() === 'COUNT');
    if (index >= 0 && args[index + 1] != null) return String(args[index + 1]);
    return '100';
}

function normalizeFlowJoinPolicyValue(value) {
    const text = String(value || '').trim();
    return ['anyParent', 'allParents', 'allSuccess'].includes(text) ? text : 'anyParent';
}

function normalizeFlowExecutionModeValue(value) {
    const text = String(value || '').trim();
    return ['oncePerPath', 'oncePerFlow'].includes(text) ? text : 'oncePerPath';
}

function normalizeFlowEdgeWeightValue(value) {
    const weight = parseInt(value, 10);
    return Number.isFinite(weight) && weight >= 0 ? weight : 100;
}

function getNodeJoinPolicy(node) {
    return normalizeFlowJoinPolicyValue(node && node.config ? node.config.joinPolicy : '');
}

function getNodeExecutionMode(node) {
    return normalizeFlowExecutionModeValue(node && node.config ? node.config.executionMode : '');
}

function ensureFlowDbToolbar() {
    if (document.getElementById('flowDbManageBtn')) return;
    const serviceSelect = document.getElementById('flowServiceSelect');
    if (!serviceSelect || !serviceSelect.parentNode) return;
    const button = document.createElement('button');
    button.id = 'flowDbManageBtn';
    button.type = 'button';
    button.className = 'btn-default btn-sm';
    button.textContent = 'DB连接';
    button.onclick = openFlowDbConnectionModal;
    serviceSelect.parentNode.insertBefore(button, serviceSelect.nextSibling);
}

function syncFlowNameInput() {
    const input = document.getElementById('flowNameInput');
    if (input) input.value = currentFlowName || '';
}

function getFlowNameInputValue() {
    const input = document.getElementById('flowNameInput');
    return input ? input.value.trim() : '';
}

function bindFlowCanvasBlankClose() {
    const wrapper = document.getElementById('flowCanvasWrapper');
    if (!wrapper || wrapper.dataset.blankCloseBound === '1') return;
    wrapper.dataset.blankCloseBound = '1';
    wrapper.addEventListener('click', (event) => {
        if (flowCanvasPanSuppressClick) return;
        if (event.target.closest('.flow-node') || event.target.closest('#flowEmptyHint')) return;
        clearNodeDetailPanel();
    });
}

function isFlowCanvasPanBlockedTarget(target) {
    if (!target || !target.closest) return true;
    return target.closest('.flow-node') ||
        target.closest('#flowEmptyHint') ||
        target.closest('button,input,select,textarea,a,label');
}

function bindFlowCanvasPan() {
    const wrapper = document.getElementById('flowCanvasWrapper');
    if (!wrapper || wrapper.dataset.panBound === '1') return;
    wrapper.dataset.panBound = '1';

    let isPanning = false;
    let hasMoved = false;
    let startX = 0;
    let startY = 0;
    let startScrollLeft = 0;
    let startScrollTop = 0;

    function stopPanning() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', stopPanning);
        if (!isPanning) return;

        if (hasMoved) {
            flowCanvasPanSuppressClick = true;
            setTimeout(() => {
                flowCanvasPanSuppressClick = false;
            }, 0);
        }

        isPanning = false;
        wrapper.classList.remove('is-panning');
        document.body.classList.remove('flow-canvas-panning');
    }

    function onMouseMove(event) {
        if (!isPanning) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
            hasMoved = true;
        }
        wrapper.scrollLeft = startScrollLeft - dx;
        wrapper.scrollTop = startScrollTop - dy;
    }

    wrapper.addEventListener('mousedown', (event) => {
        if (event.button !== 0 || branchFromKey || isFlowCanvasPanBlockedTarget(event.target)) return;

        isPanning = true;
        hasMoved = false;
        startX = event.clientX;
        startY = event.clientY;
        startScrollLeft = wrapper.scrollLeft;
        startScrollTop = wrapper.scrollTop;
        wrapper.classList.add('is-panning');
        document.body.classList.add('flow-canvas-panning');
        event.preventDefault();
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', stopPanning);
    });
}

function clampNodeDetailPanelWidth(width) {
    return Math.max(NODE_DETAIL_PANEL_MIN_WIDTH, Math.min(NODE_DETAIL_PANEL_MAX_WIDTH, width));
}

function applyNodeDetailPanelWidth(width) {
    const panel = document.getElementById('nodeDetailPanel');
    if (!panel) return;
    panel.style.width = clampNodeDetailPanelWidth(width) + 'px';
}

function initNodeDetailPanelResize() {
    const panel = document.getElementById('nodeDetailPanel');
    const handle = document.getElementById('nodeDetailResizeHandle');
    if (!panel || !handle || handle.dataset.resizeBound === '1') return;

    const storedWidth = parseInt(localStorage.getItem(NODE_DETAIL_PANEL_WIDTH_STORAGE_KEY), 10);
    if (storedWidth) applyNodeDetailPanelWidth(storedWidth);

    handle.dataset.resizeBound = '1';
    handle.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startWidth = panel.getBoundingClientRect().width;
        document.body.classList.add('node-detail-resizing');

        const onMouseMove = (moveEvent) => {
            const nextWidth = clampNodeDetailPanelWidth(startWidth - (moveEvent.clientX - startX));
            panel.style.width = nextWidth + 'px';
        };
        const onMouseUp = () => {
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            document.body.classList.remove('node-detail-resizing');
            localStorage.setItem(NODE_DETAIL_PANEL_WIDTH_STORAGE_KEY, String(Math.round(panel.getBoundingClientRect().width)));
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    });
}

function getGlobalCodeAssertionEnabled() {
    const stored = localStorage.getItem(FLOW_GLOBAL_CODE_ASSERTION_STORAGE_KEY);
    return stored === null ? true : stored !== '0';
}

function syncGlobalAssertionToggle() {
    const checkbox = document.getElementById('flowGlobalCodeAssertion');
    if (checkbox) checkbox.checked = getGlobalCodeAssertionEnabled();
}

function onGlobalAssertionToggle(checkbox) {
    const enabled = !!(checkbox && checkbox.checked);
    localStorage.setItem(FLOW_GLOBAL_CODE_ASSERTION_STORAGE_KEY, enabled ? '1' : '0');
}

function getGlobalAssertions() {
    if (!getGlobalCodeAssertionEnabled()) return [];
    return [{
        type: 'fieldEquals',
        source: 'response',
        field: 'code',
        expect: '0'
    }];
}

function parseAssertionsJSON(assertionsJSON) {
    if (!assertionsJSON) return [];
    try {
        const parsed = JSON.parse(assertionsJSON);
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
}

function getMergedAssertionsJSON(assertionsJSON) {
    const merged = [];
    const seen = new Set();

    [...getGlobalAssertions(), ...parseAssertionsJSON(assertionsJSON)].forEach((item) => {
        if (!item || typeof item !== 'object') return;
        const normalized = {
            type: item.type || '',
            source: item.source || 'response',
            field: item.field || '',
            expect: item.expect
        };
        const key = JSON.stringify(normalized);
        if (seen.has(key)) return;
        seen.add(key);
        merged.push(normalized);
    });

    return merged.length > 0 ? JSON.stringify(merged) : '';
}

function isUserVarSource(source) {
    return typeof source === 'string' && source.startsWith('用户');
}

function normalizeFlowUserAlias(alias) {
    return String(alias || '').trim();
}

function isValidFlowUserAlias(alias) {
    return !alias || /^[A-Za-z][A-Za-z0-9_]*$/.test(alias);
}

function normalizeFlowVarGroupName(name) {
    return String(name || '').trim();
}

function isValidFlowVarGroupName(name) {
    return !name || /^[A-Za-z0-9_\-\u4e00-\u9fa5]+$/.test(name);
}

function getNodeVariableGroup(node) {
    if (!node || !node.config) return '';
    return normalizeFlowVarGroupName(node.config.varGroup || node.config.userAlias || '');
}

function getKnownFlowVarGroups() {
    const groups = new Set();
    (flowNodes || []).forEach((node) => {
        const group = getNodeVariableGroup(node);
        if (group) groups.add(group);
    });
    Object.values(flowVarPool || {}).forEach((info) => {
        const group = normalizeFlowVarGroupName(info && (info.varGroup || info.scopeAlias) ? (info.varGroup || info.scopeAlias) : '');
        if (group) groups.add(group);
    });
    return groups;
}

function isExplicitScopedFlowVarName(name, currentScope = '') {
    const text = String(name || '').trim();
    if (!text || !text.includes('.')) return false;
    const normalizedScope = normalizeFlowVarGroupName(currentScope);
    if (normalizedScope && (text === normalizedScope || text.startsWith(normalizedScope + '.'))) return true;
    const firstSegment = text.split('.')[0];
    return getKnownFlowVarGroups().has(firstSegment);
}

function buildScopedFlowVarName(varName, scopeName) {
    const name = String(varName || '').trim();
    const normalizedAlias = normalizeFlowVarGroupName(scopeName);
    if (name.startsWith('global.')) return name.slice('global.'.length);
    if (!normalizedAlias || !name) return name;
    if (name === normalizedAlias || name.startsWith(normalizedAlias + '.')) return name;
    if (isExplicitScopedFlowVarName(name, normalizedAlias)) return name;
    return normalizedAlias + '.' + name;
}

function resolveFlowVarName(varName, scopeName = '') {
    const name = String(varName || '').trim();
    if (!name) return '';
    const normalizedScope = normalizeFlowVarGroupName(scopeName);
    if (name.startsWith('global.')) {
        const globalName = name.slice('global.'.length);
        return Object.prototype.hasOwnProperty.call(flowVarPool || {}, globalName) ? globalName : globalName;
    }
    if (normalizedScope && !isExplicitScopedFlowVarName(name, normalizedScope)) {
        const scopedName = `${normalizedScope}.${name}`;
        if (Object.prototype.hasOwnProperty.call(flowVarPool || {}, scopedName)) {
            return scopedName;
        }
    }
    if (Object.prototype.hasOwnProperty.call(flowVarPool || {}, name)) {
        return name;
    }
    return !name.includes('.') && normalizedScope ? `${normalizedScope}.${name}` : name;
}

function getFlowVarInfo(varName, scopeName = '') {
    const resolvedName = resolveFlowVarName(varName, scopeName);
    return resolvedName ? flowVarPool[resolvedName] : undefined;
}

function getFlowVarDisplayName(varName, scopeName = '') {
    const name = String(varName || '').trim();
    const normalizedScope = normalizeFlowVarGroupName(scopeName);
    if (!name || !normalizedScope) return name;
    const prefix = `${normalizedScope}.`;
    return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

function writeFlowVar(varName, value, source, sourceNodeKey, options = {}) {
    if (typeof options === 'boolean') options = { overwriteUserVar: options };
    const scopeName = normalizeFlowVarGroupName(options.scopeName || options.varGroup || options.alias || '');
    const targetName = buildScopedFlowVarName(varName, scopeName);
    if (!targetName) return false;
    const overwriteUserVar = options.overwriteUserVar === true;
    const existing = flowVarPool[targetName];
    if (existing && isUserVarSource(existing.source) && !overwriteUserVar) {
        return false;
    }
    const nextVar = {
        value: normalizeComputedParamValue(value),
        source,
        sourceNodeKey,
        scopeAlias: scopeName,
        varGroup: scopeName
    };
    if (existing && (existing.source !== source || existing.value !== value)) {
        nextVar.overwrittenFrom = existing.source;
        nextVar.overwrittenValue = existing.value;
    }
    flowVarPool[targetName] = nextVar;
    return true;
}

function setFlowSnapshotValue(target, path, value) {
    const parts = String(path || '').split('.').filter(Boolean);
    if (!parts.length) return;
    let cursor = target;
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (i === parts.length - 1) {
            cursor[part] = value;
            return;
        }
        if (!cursor[part] || typeof cursor[part] !== 'object' || Array.isArray(cursor[part])) {
            cursor[part] = {};
        }
        cursor = cursor[part];
    }
}

function getFlowAliasColor(alias) {
    const normalized = normalizeFlowUserAlias(alias);
    if (!normalized) return FLOW_DEFAULT_LINE_COLOR;
    let hash = 0;
    for (let i = 0; i < normalized.length; i++) {
        hash = ((hash << 5) - hash) + normalized.charCodeAt(i);
        hash |= 0;
    }
    return FLOW_ALIAS_COLOR_PALETTE[Math.abs(hash) % FLOW_ALIAS_COLOR_PALETTE.length];
}

// ========== 节点数据结构 ==========
// {
//   nodeKey: string, type: 'root'|'api'|'mysql'|'redis',
//   config: { apiId, paramValues, assertions, varExtract, varMapping,
//             autoVarOutput, description, testUserId, condition },
//   position: {x,y}, status, result
// }
// ========== 边数据结构 ==========
// { fromKey, toKey, edgeType: 'child'|'branch', weight: number }

// ========== 初始化 ==========
async function initFlow() {
    ensureFlowNameEditor();
    syncFlowNameInput();
    bindFlowCanvasBlankClose();
    bindFlowCanvasPan();
    initNodeDetailPanelResize();
    syncGlobalAssertionToggle();
    const services = await api('GET', '/services');
    flowServices = services || [];
    const sel = document.getElementById('flowServiceSelect');
    sel.innerHTML = '<option value="">选择服务</option>' +
        (services || []).map(s => `<option value="${s.id}">${s.name}</option>`).join('');

    // 优先用全局选中的服务，其次 localStorage
    const svcId = (globalService && globalService.id) ||
        localStorage.getItem('globalServiceId') ||
        localStorage.getItem('flowServiceId');
    if (svcId) {
        sel.value = String(svcId);
        if (sel.value) {
            flowServiceId = sel.value;
            localStorage.setItem('flowServiceId', flowServiceId);
            // 即使加载接口失败，也加载已保存的测试流列表
            try {
                await loadFlowApis();
            } catch (e) {}
            await loadFlowDbConnections();
            await loadFlowList();
        }
    }
}

async function onFlowServiceSelectChange() {
    const sel = document.getElementById('flowServiceSelect');
    flowServiceId = sel.value;
    if (!flowServiceId) {
        flowFolders = [];
        selectedFlowFolderId = null;
        const listEl = document.getElementById('flowListBody');
        if (listEl) listEl.innerHTML = '<div style="color:#999;font-size:12px;padding:8px">选择服务后加载</div>';
        return;
    }
    selectedFlowFolderId = null;
    localStorage.setItem('flowServiceId', flowServiceId);
    try {
        await loadFlowApis();
    } catch (e) {}
    await loadFlowDbConnections();
    await loadFlowList();
}

async function loadFlowApis() {
    flowServiceId = document.getElementById('flowServiceSelect').value;
    if (!flowServiceId) return;

    localStorage.setItem('flowServiceId', flowServiceId);

    const versions = await api('GET', `/services/${flowServiceId}/versions`);
    if (!versions || !versions.length) {
        toast('该服务还没有API版本，请先同步', false);
        return;
    }

    flowApis = await api('GET', `/versions/${versions[0].id}/apis/flat`) || [];
    flowApisByServiceId[String(flowServiceId)] = flowApis;
    flowTestUsers = await api('GET', `/test-users?serviceId=${flowServiceId}`) || [];
    flowTestUsersByServiceId[String(flowServiceId)] = flowTestUsers;
    await loadFlowVariableScripts();
    await loadFlowDbConnections();

    loadFlowList();
}

async function ensureFlowServiceApis(serviceId) {
    const id = normalizeFlowServiceId(serviceId) || normalizeFlowServiceId(flowServiceId);
    if (!id) return [];
    const key = String(id);
    if (flowApisByServiceId[key]) return flowApisByServiceId[key];
    const versions = await api('GET', `/services/${id}/versions`);
    if (!versions || !versions.length) {
        flowApisByServiceId[key] = [];
        return [];
    }
    const apis = await api('GET', `/versions/${versions[0].id}/apis/flat`) || [];
    flowApisByServiceId[key] = apis;
    if (key === String(normalizeFlowServiceId(flowServiceId))) flowApis = apis;
    return apis;
}

async function ensureFlowServiceTestUsers(serviceId) {
    const id = normalizeFlowServiceId(serviceId) || normalizeFlowServiceId(flowServiceId);
    if (!id) return [];
    const key = String(id);
    if (flowTestUsersByServiceId[key]) return flowTestUsersByServiceId[key];
    const users = await api('GET', `/test-users?serviceId=${id}`) || [];
    flowTestUsersByServiceId[key] = users;
    if (key === String(normalizeFlowServiceId(flowServiceId))) flowTestUsers = users;
    return users;
}

function useFlowServiceContext(serviceId) {
    const id = normalizeFlowServiceId(serviceId) || normalizeFlowServiceId(flowServiceId);
    flowApis = getFlowApisForService(id);
    flowTestUsers = getFlowTestUsersForService(id);
}

async function loadFlowDbConnections() {
    if (!flowServiceId) {
        flowDbConnections = [];
        return;
    }
    const environment = getFlowCurrentEnvironmentName();
    try {
        const query = environment
            ? `/db-connections?serviceId=${flowServiceId}&environment=${encodeURIComponent(environment)}`
            : `/db-connections?serviceId=${flowServiceId}`;
        flowDbConnections = await api('GET', query) || [];
    } catch (e) {
        flowDbConnections = [];
    }
}

function getFlowCurrentEnvironmentName() {
    return typeof getCurrentEnvironmentName === 'function' ? String(getCurrentEnvironmentName() || '').trim() : '';
}

function getFlowDbConnectionDisplayName(conn) {
    if (!conn) return '';
    return `${conn.name || ''} (${conn.host || ''}:${conn.port || ''})`;
}

function resolveFlowDbConnection(nodeType, cfg) {
    if (!cfg || !nodeType) return null;
    const targetType = String(nodeType || '').toLowerCase();
    const targetName = String(cfg.dbConnectionName || '').trim();
    if (targetName) {
        const matched = flowDbConnections.find((item) => item.dbType === targetType && String(item.name || '').trim() === targetName);
        if (matched) return matched;
    }
    const legacyId = parseInt(cfg.dbConnectionId, 10) || 0;
    if (legacyId > 0) {
        return flowDbConnections.find((item) => item.id == legacyId && item.dbType === targetType) || null;
    }
    return null;
}

function ensureFlowDbConnectionModal() {
    if (document.getElementById('flowDbConnectionModal')) return;
    const div = document.createElement('div');
    div.id = 'flowDbConnectionModal';
    div.className = 'modal';
    div.style.cssText = 'display:none;z-index:2100';
    div.innerHTML = `
        <div class="modal-content" style="max-width:760px">
            <div class="modal-header">
                <span class="modal-title">DB 连接配置</span>
                <span class="modal-close" onclick="closeFlowDbConnectionModal()">&times;</span>
            </div>
            <div class="modal-body">
                <div style="display:grid;grid-template-columns:1.1fr .7fr 1fr .5fr 1fr 1fr;gap:8px;margin-bottom:10px">
                    <input id="flowDbName" placeholder="名称" style="padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px">
                    <select id="flowDbType" style="padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px">
                        <option value="mysql">MySQL</option>
                        <option value="redis">Redis</option>
                    </select>
                    <input id="flowDbHost" placeholder="Host" value="127.0.0.1" style="padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px">
                    <input id="flowDbPort" placeholder="Port" value="3306" style="padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px">
                    <input id="flowDbDatabase" placeholder="Database/DB" style="padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px">
                    <input id="flowDbUsername" placeholder="Username" style="padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px">
                </div>
                <div style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
                    <input id="flowDbPassword" type="password" placeholder="Password" style="flex:1;padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px">
                    <label style="display:flex;gap:6px;align-items:center;font-size:12px;color:#334155">
                        <input id="flowDbReadonly" type="checkbox" checked> 只读
                    </label>
                    <button class="btn-primary btn-sm" onclick="saveFlowDbConnection()">保存连接</button>
                </div>
                <div id="flowDbConnectionList"></div>
            </div>
        </div>
    `;
    document.body.appendChild(div);
    document.getElementById('flowDbType').addEventListener('change', (event) => {
        document.getElementById('flowDbPort').value = event.target.value === 'redis' ? '6379' : '3306';
    });
}

async function openFlowDbConnectionModal() {
    if (!flowServiceId) {
        toast('请先选择服务', false);
        return;
    }
    ensureFlowDbConnectionModal();
    await loadFlowDbConnections();
    renderFlowDbConnectionList();
    document.getElementById('flowDbConnectionModal').style.display = 'flex';
}

function closeFlowDbConnectionModal() {
    const modal = document.getElementById('flowDbConnectionModal');
    if (modal) modal.style.display = 'none';
}

function renderFlowDbConnectionList() {
    const el = document.getElementById('flowDbConnectionList');
    if (!el) return;
    if (!flowDbConnections.length) {
        el.innerHTML = '<div style="color:#999;font-size:12px;padding:12px;border:1px dashed #d9d9d9;border-radius:4px">暂无 DB 连接</div>';
        return;
    }
    el.innerHTML = flowDbConnections.map(conn => `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid #e5e7eb;border-radius:4px;margin-bottom:6px;background:#fff">
            <strong style="min-width:120px">${escapeHtml(conn.name || '')}</strong>
            <span style="font-size:12px;color:#475569">${escapeHtml((conn.dbType || '').toUpperCase())} ${escapeHtml(conn.host || '')}:${escapeHtml(conn.port || '')}/${escapeHtml(conn.database || '')}</span>
            <span style="margin-left:auto;font-size:12px;color:${conn.readonly ? '#15803d' : '#b45309'}">${conn.readonly ? '只读' : '可写'}</span>
            <button class="btn-danger btn-sm" onclick="deleteFlowDbConnection(${conn.id})">删除</button>
        </div>
    `).join('');
}

async function saveFlowDbConnection() {
    const dbType = document.getElementById('flowDbType').value;
    const payload = {
        serviceId: parseInt(flowServiceId, 10),
        name: document.getElementById('flowDbName').value.trim(),
        dbType,
        host: document.getElementById('flowDbHost').value.trim(),
        port: parseInt(document.getElementById('flowDbPort').value, 10) || (dbType === 'redis' ? 6379 : 3306),
        database: document.getElementById('flowDbDatabase').value.trim(),
        username: document.getElementById('flowDbUsername').value.trim(),
        password: document.getElementById('flowDbPassword').value,
        readonly: !!document.getElementById('flowDbReadonly').checked
    };
    if (!payload.name || !payload.host) {
        toast('请填写连接名称和 host', false);
        return;
    }
    await api('POST', '/db-connections', payload);
    document.getElementById('flowDbName').value = '';
    document.getElementById('flowDbPassword').value = '';
    await loadFlowDbConnections();
    renderFlowDbConnectionList();
    toast('DB 连接已保存', true);
}

async function deleteFlowDbConnection(id) {
    if (!confirm('确认删除这个 DB 连接？')) return;
    await api('DELETE', `/db-connections/${id}`);
    await loadFlowDbConnections();
    renderFlowDbConnectionList();
}

// ========== 根节点管理 ==========

async function loadFlowVariableScripts() {
    try {
        const query = flowServiceId ? `?scriptType=variable&serviceId=${flowServiceId}` : '?scriptType=variable';
        const scripts = await api('GET', `/sign-algorithms${query}`) || [];
        flowVariableScripts = (scripts || []).filter(item => item && item.status === 'compiled');
    } catch (e) {
        flowVariableScripts = [];
    }
}

function addRootNode() {
    if (!flowServiceId) {
        toast('请先选择服务', false);
        return;
    }

    const node = {
        nodeKey: 'n' + (nextNodeSeq++),
        type: 'root',
        config: {
            testUserId: 0,
            userName: '',
            varGroup: '',
            condition: createDefaultFlowCondition()
        },
        position: {
            x: 200,
            y: 50
        },
        status: 'pending',
        result: null
    };

    flowNodes.push(node);
    document.getElementById('flowEmptyHint').style.display = 'none';
    renderFlow();
}

// ========== 子节点/分支管理 ==========

function addChildNode(parentKey) {
    const parent = findNode(parentKey);
    if (!parent) return;
    openFlowNodeTypeModal(parentKey);
}

function ensureFlowNodeTypeModal() {
    if (document.getElementById('flowNodeTypeModal')) return;
    const div = document.createElement('div');
    div.id = 'flowNodeTypeModal';
    div.className = 'modal';
    div.style.cssText = 'display:none;z-index:2100';
    div.innerHTML = `
        <div class="modal-content" style="max-width:520px">
            <div class="modal-header">
                <span class="modal-title">选择子节点类型</span>
                <span class="modal-close" onclick="closeFlowNodeTypeModal()">&times;</span>
            </div>
            <div class="modal-body">
                <input type="hidden" id="flowNodeTypeParentKey">
                <div class="form-group" style="margin-bottom:14px">
                    <label>节点类型</label>
                    <select id="flowNodeTypeSelect" onchange="updateFlowNodeTypeHint()" style="width:100%;padding:7px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                        <option value="api">API 接口节点</option>
                        <option value="mysql">MySQL 数据库节点</option>
                        <option value="redis">Redis 数据节点</option>
                    </select>
                </div>
                <div id="flowNodeTypeHint" style="padding:10px 12px;border:1px solid #dbeafe;background:#eff6ff;border-radius:4px;font-size:12px;color:#334155;line-height:1.6"></div>
            </div>
            <div class="modal-footer">
                <button class="btn-primary" type="button" onclick="confirmFlowNodeType()">创建节点</button>
                <button class="btn-default" type="button" onclick="closeFlowNodeTypeModal()">取消</button>
            </div>
        </div>
    `;
    document.body.appendChild(div);
}

function openFlowNodeTypeModal(parentKey) {
    ensureFlowNodeTypeModal();
    document.getElementById('flowNodeTypeParentKey').value = parentKey;
    document.getElementById('flowNodeTypeSelect').value = 'api';
    updateFlowNodeTypeHint();
    document.getElementById('flowNodeTypeModal').style.display = 'flex';
}

function closeFlowNodeTypeModal() {
    const modal = document.getElementById('flowNodeTypeModal');
    if (modal) modal.style.display = 'none';
}

function updateFlowNodeTypeHint() {
    const select = document.getElementById('flowNodeTypeSelect');
    const hint = document.getElementById('flowNodeTypeHint');
    if (!select || !hint) return;
    const type = select.value;
    const dbCount = flowDbConnections.filter((item) => item.dbType === type).length;
    if (type === 'mysql') {
        hint.innerHTML = `
            <strong>MySQL 节点</strong><br>
            执行 SQL 查询或更新，结果会记录在节点详情中，可用 rows[0].字段、rowCount、affectedRows 做断言和变量提取。<br>
            当前服务可用 MySQL 连接：${dbCount} 个。
        `;
    } else if (type === 'redis') {
        hint.innerHTML = `
            <strong>Redis 节点</strong><br>
            Redis 节点按“集合类型 -> 固定操作”配置。读操作会自动探测 key 类型并适配读取命令；写操作会校验类型并显示真实类型。结果会记录在节点详情中，可用 result 字段做断言和变量提取。<br>
            当前服务可用 Redis 连接：${dbCount} 个。
        `;
    } else {
        hint.innerHTML = `
            <strong>API 接口节点</strong><br>
            选择服务中的接口，配置请求参数、断言、变量提取、签名和测试用户覆盖。
        `;
    }
}

function confirmFlowNodeType() {
    const parentKey = document.getElementById('flowNodeTypeParentKey')?.value || '';
    const nodeType = document.getElementById('flowNodeTypeSelect')?.value || 'api';
    if (!findNode(parentKey)) {
        closeFlowNodeTypeModal();
        return;
    }
    const node = createFlowChildNode(parentKey, nodeType);
    flowNodes.push(node);
    flowEdges.push({
        fromKey: parentKey,
        toKey: node.nodeKey,
        edgeType: 'child',
        condition: createDefaultEdgeCondition(),
        weight: 100
    });
    closeFlowNodeTypeModal();
    renderFlow();
    openNodeEdit(node.nodeKey);
}

function createFlowChildNode(parentKey, nodeType) {
    if (nodeType === 'mysql') return createDbNode(parentKey, 'mysql');
    if (nodeType === 'redis') return createDbNode(parentKey, 'redis');
    return createApiNode(parentKey);
}

function createApiNode(parentKey) {
    const parent = findNode(parentKey);
    return {
        nodeKey: 'n' + (nextNodeSeq++),
        type: 'api',
        config: {
            serviceId: getFlowNodeServiceId(parent),
            apiId: null,
            apiUrl: '',
            httpMethod: '',
            paramValues: '{}',
            assertions: '[{"type":"statusCode","expect":200}]',
            testUserId: 0,
            userAlias: '',
            varGroup: '',
            varExtract: '',
            autoVarOutput: false,
            varMapping: '',
            varCompute: '',
            description: '',
            condition: createDefaultFlowCondition(),
            joinPolicy: 'anyParent',
            executionMode: 'oncePerPath'
        },
        position: calculateChildPosition(parent),
        status: 'pending',
        result: null
    };
}

function createDbNode(parentKey, dbType) {
    const parent = findNode(parentKey);
    const firstConn = flowDbConnections.find(item => item.dbType === dbType) || flowDbConnections[0] || null;
    return {
        nodeKey: 'n' + (nextNodeSeq++),
        type: dbType,
        config: {
            serviceId: getFlowNodeServiceId(parent),
            paramValues: JSON.stringify({
                dbConnectionId: firstConn ? firstConn.id : 0,
                sql: dbType === 'mysql' ? 'select 1 as ok' : '',
                params: [],
                redisCollectionType: dbType === 'redis' ? 'auto' : undefined,
                redisOperation: dbType === 'redis' ? 'readAuto' : undefined,
                redisInputs: dbType === 'redis' ? {} : undefined,
                command: dbType === 'redis' ? 'AUTO' : '',
                key: '',
                args: [],
                timeoutMs: 5000
            }, null, 2),
            assertions: dbType === 'mysql' ? '[{"type":"fieldExists","source":"db","field":"rows[0].ok"}]' : '',
            varExtract: '',
            autoVarOutput: false,
            varMapping: '',
            varCompute: '',
            testUserId: 0,
            userAlias: '',
            varGroup: '',
            description: dbType === 'mysql' ? 'MySQL 节点' : 'Redis 节点',
            condition: createDefaultFlowCondition(),
            joinPolicy: 'anyParent',
            executionMode: 'oncePerPath'
        },
        position: calculateChildPosition(parent),
        status: 'pending',
        result: null
    };
}

function removeNode(nodeKey) {
    const node = findNode(nodeKey);
    if (!node) return;
    if (!confirm(node.type === 'root' ? '确认删除该根节点及其连线？' : '确认删除该节点及其连线？')) return;
    flowNodes = flowNodes.filter(n => n.nodeKey !== nodeKey);
    flowEdges = flowEdges.filter(e => e.fromKey !== nodeKey && e.toKey !== nodeKey);
    renderFlow();
}

function getDescendantKeys(nodeKey) {
    const keys = [];
    const childEdges = flowEdges.filter(e => e.fromKey === nodeKey && e.edgeType === 'child');
    for (const edge of childEdges) {
        keys.push(edge.toKey);
        keys.push(...getDescendantKeys(edge.toKey));
    }
    return keys;
}

function calculateChildPosition(parent) {
    if (!parent) return {
        x: 200,
        y: 200
    };
    const siblingCount = getChildren(parent.nodeKey).length;
    return {
        x: parent.position.x + (siblingCount * 280 % 800),
        y: parent.position.y + 180 + Math.floor(siblingCount * 280 / 80) * 60
    };
}

// ========== 分支连线 ==========

function startBranch(fromKey) {
    cancelBranch();
    branchFromKey = fromKey;
    toast('🔗 请点击目标节点完成分支连线（按 Esc 取消）', true);
    document.body.classList.add('branch-mode');
    document.addEventListener('keydown', onBranchEsc);
    renderFlow();
}

function completeBranch(toKey) {
    if (!branchFromKey) return;
    const fromNode = findNode(branchFromKey);
    const toNode = findNode(toKey);

    if (!fromNode || !toNode) {
        cancelBranch();
        return;
    }

    if (branchFromKey === toKey) {
        toast('不能连向自身', false);
        cancelBranch();
        return;
    }

    if (toNode.type === 'root') {
        toast('不能把连线指向根节点', false);
        cancelBranch();
        return;
    }

    const exists = flowEdges.some(e => e.fromKey === branchFromKey && e.toKey === toKey);
    if (exists) {
        toast('该分支已存在', false);
        cancelBranch();
        return;
    }

    if (canReachNode(toKey, branchFromKey)) {
        toast('该连线会形成循环依赖，已阻止', false);
        cancelBranch();
        return;
    }

    flowEdges.push({
        fromKey: branchFromKey,
        toKey: toKey,
        edgeType: 'branch',
        condition: createDefaultEdgeCondition(),
        weight: 100
    });
    toast(`✅ 分支已创建: ${branchFromKey} → ${toKey}`, true);
    cancelBranch();
    renderFlow();
}

function cancelBranch() {
    branchFromKey = null;
    document.body.classList.remove('branch-mode');
    document.removeEventListener('keydown', onBranchEsc);
    renderFlow();
}

function onBranchEsc(e) {
    if (e.key === 'Escape') {
        cancelBranch();
        toast('已取消分支连线', true);
    }
}

function removeBranch(fromKey, toKey) {
    flowEdges = flowEdges.filter(e => !(e.fromKey === fromKey && e.toKey === toKey && e.edgeType === 'branch'));
    renderFlow();
}

// ========== 查找节点 ==========

function findNode(nodeKey) {
    return flowNodes.find(n => n.nodeKey === nodeKey) || null;
}

function findRootNode(node) {
    const roots = collectAncestorRoots(node ? node.nodeKey : '');
    return roots.find(root => root.config && root.config.testUserId) || roots[0] || (node && node.type === 'root' ? node : null);
}

function getNodeUserAlias(node) {
    return normalizeFlowUserAlias(node && node.config ? node.config.userAlias : '');
}

function getNodeExecutionUserContext(node) {
    if (!node) {
        return {
            testUserId: 0,
            userName: '',
            userAlias: FLOW_GLOBAL_USER_ALIAS,
            scoped: false
        };
    }
    if (node.type === 'root') {
        return {
            testUserId: node.config.testUserId || 0,
            userName: node.config.userName || '',
            userAlias: FLOW_GLOBAL_USER_ALIAS,
            scoped: false
        };
    }

    const nodeUserId = node.config.testUserId || 0;
    const nodeAlias = getNodeUserAlias(node);
    if (nodeUserId > 0) {
        const user = getFlowTestUsersForNode(node).find((item) => item.id == nodeUserId);
        return {
            testUserId: nodeUserId,
            userName: user ? user.name : (node.config.userName || ''),
            userAlias: nodeAlias,
            scoped: !!nodeAlias
        };
    }

    const root = findRootNode(node);
    return {
        testUserId: root && root.config ? (root.config.testUserId || 0) : 0,
        userName: root && root.config ? (root.config.userName || '') : '',
        userAlias: FLOW_GLOBAL_USER_ALIAS,
        scoped: false
    };
}

function getNodeScopedVarAlias(node) {
    return getNodeVariableGroup(node);
}

function getIncomingEdges(nodeKey) {
    return flowEdges.filter(e => e.toKey === nodeKey);
}

function getOutgoingEdges(nodeKey) {
    return flowEdges.filter(e => e.fromKey === nodeKey);
}

function findEdge(fromKey, toKey, edgeType = '') {
    return flowEdges.find((edge) =>
        edge.fromKey === fromKey &&
        edge.toKey === toKey &&
        (!edgeType || edge.edgeType === edgeType)
    ) || null;
}

function collectAncestorRoots(nodeKey, visited = new Set()) {
    if (!nodeKey || visited.has(nodeKey)) return [];
    visited.add(nodeKey);
    const node = findNode(nodeKey);
    if (!node) return [];
    if (node.type === 'root') return [node];

    const roots = [];
    getIncomingEdges(nodeKey).forEach((edge) => {
        collectAncestorRoots(edge.fromKey, visited).forEach((root) => {
            if (!roots.some(item => item.nodeKey === root.nodeKey)) {
                roots.push(root);
            }
        });
    });
    return roots;
}

function canReachNode(fromKey, targetKey, visited = new Set()) {
    if (fromKey === targetKey) return true;
    if (visited.has(fromKey)) return false;
    visited.add(fromKey);
    return getOutgoingEdges(fromKey).some((edge) => canReachNode(edge.toKey, targetKey, visited));
}

function getChildren(nodeKey) {
    return flowEdges.filter(e => e.fromKey === nodeKey && e.edgeType === 'child')
        .map(e => findNode(e.toKey)).filter(Boolean);
}

function getBranches(nodeKey) {
    return flowEdges.filter(e => e.fromKey === nodeKey && e.edgeType === 'branch');
}

// ========== 渲染画布 ==========

function renderFlow() {
    const canvas = document.getElementById('flowCanvas');
    canvas.innerHTML = '';
    flowNodes.forEach(node => {
        node.position = normalizeFlowNodePosition(node.position);
        const el = createNodeElement(node);
        el.style.left = node.position.x + 'px';
        el.style.top = node.position.y + 'px';
        canvas.appendChild(el);
    });
    renderConnections();
    updateVarPoolUI();

    document.getElementById('flowEmptyHint').style.display = flowNodes.length === 0 ? 'block' : 'none';
}

function createNodeElement(node) {
    const el = document.createElement('div');
    const isBranchMode = branchFromKey !== null;
    const isBranchTarget = isBranchMode && branchFromKey !== node.nodeKey && node.type !== 'root';
    const nk = node.nodeKey;
    const circleText = getFlowNodeCircleText(node);
    const detailTitle = getFlowNodeDetailTitle(node);
    const isRoot = node.type === 'root';
    const isCrossService = !isRoot && !isMainFlowServiceNode(node);
    const nodeServiceId = getFlowNodeServiceId(node);
    const serviceName = getFlowServiceName(getFlowNodeServiceId(node));
    const serviceColors = getFlowServiceColorVars(nodeServiceId);
    const conditionBadge = getNodeConditionBadge(node);
    const executionBadge = (node.executionCount || 0) > 1 ?
        `<span class="flow-node-condition-flag" title="本轮已执行 ${node.executionCount} 次">x${node.executionCount}</span>` :
        '';

    el.className = 'flow-node ' + (isRoot ? 'flow-node-root' : 'flow-node-api') + (isCrossService ? ' flow-node-cross-service' : ' flow-node-main-service') + (isBranchTarget ? ' branch-target' : '');
    el.innerHTML = `
        <div class="flow-node-visual" title="${escapeHtml(detailTitle)}">
            <div class="flow-node-core flow-node-core-${node.status}">
                <span class="flow-node-core-text">${escapeHtml(circleText)}</span>
                ${conditionBadge ? `<span class="flow-node-condition-flag">${escapeHtml(conditionBadge)}</span>` : ''}
                ${executionBadge}
            </div>
            <div class="flow-node-service-label" title="${escapeHtml(serviceName)}">${escapeHtml(isCrossService ? serviceName : '主项目')}</div>
        </div>
        <div class="flow-node-actions">
            <button class="btn-default btn-sm" onclick="event.stopPropagation();openNodeEdit('${nk}')" title="配置">配</button>
            <button class="btn-success btn-sm" onclick="event.stopPropagation();addChildNode('${nk}')" title="添加子节点">+</button>
            <button class="btn-warning btn-sm" onclick="event.stopPropagation();startBranch('${nk}')" title="新建分支">⤳</button>
            <button class="btn-danger btn-sm" onclick="event.stopPropagation();removeNode('${nk}')" title="删除">×</button>
        </div>
        ${isBranchTarget ? `<div class="branch-drop-hint" onclick="event.stopPropagation();completeBranch('${nk}')">挂载分支</div>` : ''}
    `;

    el.dataset.nodeKey = node.nodeKey;
    el.style.setProperty('--flow-service-color', serviceColors.color);
    el.style.setProperty('--flow-service-fill', serviceColors.fill);
    el.style.setProperty('--flow-service-soft', serviceColors.soft);
    el.style.position = 'absolute';

    el.style.cursor = 'pointer';
    makeDraggable(el, node);

    return el;
}

function getFlowNodeDisplayText(node) {
    if (!node) return '';
    if (node.type === 'root') {
        return node.config.userName || '未选用户';
    }
    if (isDbFlowNode(node)) {
        const cfg = getDbNodeConfig(node);
        if (node.type === 'mysql') return 'SQL:' + compactFlowPathUrl(cfg.sql || '未配SQL', 18);
        return 'Redis:' + compactFlowPathUrl((cfg.command || 'CMD') + ' ' + (cfg.key || ''), 18);
    }
    const base = getFlowNodePathTail(getNodeApiUrl(node) || '');
    const alias = getNodeUserAlias(node);
    const servicePrefix = !isMainFlowServiceNode(node) ? `${getFlowServiceName(getFlowNodeServiceId(node))}:` : '';
    return alias ? `${servicePrefix}${alias}:${base}` : `${servicePrefix}${base}`;
}

function getFlowNodePathTail(url) {
    const text = String(url || '').trim();
    if (!text) return '未配接口';
    const clean = text.split('?')[0];
    const parts = clean.split('/').filter(Boolean);
    const tail = parts.length ? parts[parts.length - 1] : clean;
    return tail || '/';
}

function getFlowNodeCircleText(node) {
    if (!node) return '';
    return getFlowNodeDisplayText(node);
}

function getFlowNodeDetailTitle(node) {
    if (!node) return '';
    if (node.type === 'root') {
        return node.config.userName ? `用户: ${node.config.userName}` : '未选择用户';
    }
    if (isDbFlowNode(node)) {
        const cfg = getDbNodeConfig(node);
        const conn = flowDbConnections.find(item => item.id == cfg.dbConnectionId);
        if (node.type === 'mysql') return `MySQL ${conn ? conn.name : '未选择连接'} | ${cfg.sql || '未配置 SQL'}`;
        return `Redis ${conn ? conn.name : '未选择连接'} | ${cfg.command || 'COMMAND'} ${cfg.key || ''}`;
    }
    const method = getNodeHttpMethod(node).toUpperCase();
    const url = getNodeApiUrl(node) || '未配置接口';
    const alias = getNodeUserAlias(node);
    const serviceName = getFlowServiceName(getFlowNodeServiceId(node));
    const prefix = isMainFlowServiceNode(node) ? '' : `[${serviceName}] `;
    return alias ? `${prefix}[${alias}] ${method} ${url}` : `${prefix}${method} ${url}`;
}

// ========== 连线渲染 ==========

function parseExecutionAssertions(result) {
    if (!result) return [];
    if (Array.isArray(result.assertions)) return result.assertions;
    if (Array.isArray(result.assertResult)) return result.assertResult;
    if (typeof result.assertResult === 'string' && result.assertResult) {
        try {
            const parsed = JSON.parse(result.assertResult);
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }
    return [];
}

function normalizeExecutionResult(result) {
    if (!result) return null;
    if (typeof result === 'string') {
        try {
            return normalizeExecutionResult(JSON.parse(result));
        } catch (e) {
            return {
                raw: result
            };
        }
    }

    const source = result.execution || result;
    const normalized = {
        ...source
    };
    normalized.statusCode = normalized.statusCode || normalized.status_code || null;
    normalized.requestData = normalized.requestData || normalized.request_data || null;
    normalized.responseData = normalized.responseData || normalized.response_data || null;
    normalized.errorMsg = normalized.errorMsg || normalized.error_msg || normalized.error || null;
    normalized.skippedReason = normalized.skippedReason || normalized.skipped_reason || null;
    normalized.varExtracted = normalized.varExtracted || normalized.var_extracted || null;
    normalized.assertions = parseExecutionAssertions(normalized);
    return normalized;
}

function renderConnections() {
    const svg = document.getElementById('flowSvg');
    svg.innerHTML = '';
    svg.style.zIndex = '3';
    svg.style.overflow = 'visible';
    svg.style.pointerEvents = 'none';

    flowEdges.forEach(edge => {
        const fromNode = findNode(edge.fromKey);
        const toNode = findNode(edge.toKey);
        if (!fromNode || !toNode) return;
        drawConnectionLine(svg, edge, fromNode, toNode);
    });

    if (branchFromKey) {
        drawTempBranchLine(svg);
    }
}

function getFlowEdgeAlias(edge, fromNode, toNode) {
    return getNodeUserAlias(toNode) || getNodeUserAlias(fromNode) || FLOW_GLOBAL_USER_ALIAS;
}

function withFlowEdgeOpacity(hexColor, alpha) {
    const color = String(hexColor || '').replace('#', '');
    if (color.length !== 6) return hexColor;
    const value = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    return '#' + color + value.toString(16).padStart(2, '0');
}

function getFlowEdgeVisualPalette(edge, edgeState, fromNode, toNode) {
    const alias = getFlowEdgeAlias(edge, fromNode, toNode);
    const baseColor = getFlowAliasColor(alias);
    if (edgeState.code === 'disabled') {
        return {
            lineColor: '#cbd5e1',
            fillColor: '#94a3b8',
            strokeColor: '#64748b',
            labelColor: '#94a3b8'
        };
    }
    if (edgeState.code === 'blocked') {
        return {
            lineColor: '#fca5a5',
            fillColor: '#ef4444',
            strokeColor: '#dc2626',
            labelColor: '#dc2626'
        };
    }
    return {
        lineColor: edgeState.code === 'pending' ? withFlowEdgeOpacity(baseColor, 0.42) : withFlowEdgeOpacity(baseColor, 0.72),
        fillColor: edgeState.code === 'pending' ? '#ffffff' : baseColor,
        strokeColor: baseColor,
        labelColor: baseColor
    };
}

function drawConnectionLine(svg, edge, fromNode, toNode) {
    const fromAnchor = getFlowNodeAnchor(fromNode.nodeKey);
    const toAnchor = getFlowNodeAnchor(toNode.nodeKey);
    if (!fromAnchor || !toAnchor) return;

    const startX = fromAnchor.bottom.x;
    const startY = fromAnchor.bottom.y;
    const endX = toAnchor.top.x;
    const endY = toAnchor.top.y;

    const midY = startY + (endY - startY) * 0.5;

    const pathData = `M${startX},${startY} C${startX},${midY} ${endX},${midY} ${endX},${endY}`;
    const edgeState = getFlowEdgeState(edge);
    const visual = getFlowEdgeVisualPalette(edge, edgeState, fromNode, toNode);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathData);
    path.setAttribute('stroke', visual.lineColor || edgeState.lineColor || '#cbd5e1');
    path.setAttribute('stroke-width', edge.edgeType === 'branch' ? '2' : '2');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke-dasharray', edge.edgeType === 'branch' ? '6,4' : 'none');
    path.setAttribute('opacity', edgeState.lineOpacity || '1');
    path.style.pointerEvents = 'none';

    svg.appendChild(path);

    const arrowMeta = getBezierMidArrowMeta(startX, startY, midY, endX, endY);
    renderEdgeArrow(svg, edge, { ...edgeState, ...visual }, arrowMeta);

    // 变量流向标签
    if (toNode.config.varMapping) {
        try {
            const mapping = JSON.parse(toNode.config.varMapping || '{}');
            if (Object.keys(mapping).length > 0) {
                const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                text.setAttribute('x', (startX + endX) / 2 - 20);
                text.setAttribute('y', midY - 5);
                text.setAttribute('fill', visual.labelColor || '#1890ff');
                text.setAttribute('font-size', '10');
                text.textContent = `↓ ${Object.keys(mapping).length}个变量`;
                svg.appendChild(text);
            }
        } catch (e) {}
    }

    // 分支标签
    if (edge.edgeType === 'branch') {
        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('x', (startX + endX) / 2 - 15);
        label.setAttribute('y', midY + 12);
        label.setAttribute('fill', visual.labelColor || '#9254de');
        label.setAttribute('font-size', '9');
        const edgeAlias = getFlowEdgeAlias(edge, fromNode, toNode);
        label.textContent = edgeAlias ? `分支 ${edgeAlias}` : '分支';
        label.style.pointerEvents = 'none';
        svg.appendChild(label);
    }
}

function drawTempBranchLine(svg) {
    const fromNode = findNode(branchFromKey);
    if (!fromNode) return;

    const anchor = getFlowNodeAnchor(fromNode.nodeKey);
    if (!anchor) return;

    const startX = anchor.bottom.x;
    const startY = anchor.bottom.y;

    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', startX);
    line.setAttribute('y1', startY);
    line.setAttribute('x2', startX + 150);
    line.setAttribute('y2', startY + 80);
    line.setAttribute('stroke', getFlowAliasColor(getNodeUserAlias(fromNode)));
    line.setAttribute('stroke-width', '2');
    line.setAttribute('stroke-dasharray', '6,4');
    line.setAttribute('opacity', '0.6');
    svg.appendChild(line);
}

function getBezierMidArrowMeta(startX, startY, midY, endX, endY) {
    const p0 = {
        x: startX,
        y: startY
    };
    const p1 = {
        x: startX,
        y: midY
    };
    const p2 = {
        x: endX,
        y: midY
    };
    const p3 = {
        x: endX,
        y: endY
    };
    const samples = [];
    let totalLength = 0;
    let prev = p0;

    for (let i = 0; i <= 48; i++) {
        const t = i / 48;
        const point = cubicBezierPoint(p0, p1, p2, p3, t);
        const length = i === 0 ? 0 : Math.hypot(point.x - prev.x, point.y - prev.y);
        totalLength += length;
        samples.push({
            t,
            point,
            totalLength
        });
        prev = point;
    }

    const halfLength = totalLength / 2;
    let t = 0.5;
    for (let i = 1; i < samples.length; i++) {
        if (samples[i].totalLength < halfLength) continue;
        const before = samples[i - 1];
        const after = samples[i];
        const span = after.totalLength - before.totalLength || 1;
        t = before.t + (after.t - before.t) * ((halfLength - before.totalLength) / span);
        break;
    }

    const point = cubicBezierPoint(p0, p1, p2, p3, t);
    const tangent = cubicBezierTangent(p0, p1, p2, p3, t);
    return {
        point,
        angle: Math.atan2(tangent.y, tangent.x) * 180 / Math.PI
    };
}

function cubicBezierPoint(p0, p1, p2, p3, t) {
    const mt = 1 - t;
    return {
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y
    };
}

function cubicBezierTangent(p0, p1, p2, p3, t) {
    const mt = 1 - t;
    return {
        x: 3 * mt * mt * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
        y: 3 * mt * mt * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y)
    };
}

function hasFlowExecutionHistory() {
    return flowNodes.some((node) => !!node.result || (node.status && node.status !== 'pending'));
}

function getFlowEdgeState(edge) {
    const condition = normalizeFlowEdgeCondition(edge ? edge.condition : null);
    if (!condition.enabled) {
        return {
            code: 'disabled',
            color: '#94a3b8',
            fillColor: '#94a3b8',
            strokeColor: '#64748b',
            lineColor: '#cbd5e1',
            lineOpacity: '0.95',
            label: '关闭',
            reason: '连线已关闭'
        };
    }
    if (!hasFlowExecutionHistory()) {
        return {
            code: 'pending',
            color: '#94a3b8',
            fillColor: '#ffffff',
            strokeColor: '#64748b',
            lineColor: '#cbd5e1',
            lineOpacity: '1',
            label: '待执行',
            reason: condition.field ? '尚未执行，连线条件还未判定' : '尚未执行'
        };
    }
    const targetNode = edge ? findNode(edge.toKey) : null;
    const result = evaluateCondition(condition, getNodeVariableGroup(targetNode));
    if (result.pass) {
        return {
            code: 'allowed',
            color: '#16a34a',
            fillColor: '#22c55e',
            strokeColor: '#16a34a',
            lineColor: '#86efac',
            lineOpacity: '1',
            label: '允许',
            reason: result.reason || '条件允许执行'
        };
    }
    return {
        code: 'blocked',
        color: '#dc2626',
        fillColor: '#ef4444',
        strokeColor: '#dc2626',
        lineColor: '#fca5a5',
        lineOpacity: '1',
        label: '禁止',
        reason: result.reason || '条件不允许执行'
    };
}

function renderEdgeArrow(svg, edge, edgeState, arrowMeta) {
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('transform', `translate(${arrowMeta.point.x},${arrowMeta.point.y})`);
    group.style.pointerEvents = 'auto';
    group.setAttribute('data-edge-key', buildFlowEdgeKey(edge.fromKey, edge.toKey, edge.edgeType));

    const arrowGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    arrowGroup.setAttribute('transform', `rotate(${arrowMeta.angle})`);
    arrowGroup.style.cursor = 'pointer';

    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    arrow.setAttribute('points', '-11,-9 12,0 -11,9');
    arrow.setAttribute('fill', edgeState.fillColor || edgeState.color);
    arrow.setAttribute('stroke', edgeState.strokeColor || edgeState.color);
    arrow.setAttribute('stroke-width', '2.2');
    arrow.setAttribute('stroke-linejoin', 'round');
    arrow.style.pointerEvents = 'none';
    arrowGroup.appendChild(arrow);

    const hitArea = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    hitArea.setAttribute('cx', '0');
    hitArea.setAttribute('cy', '0');
    hitArea.setAttribute('r', '22');
    hitArea.setAttribute('fill', 'transparent');
    hitArea.style.pointerEvents = 'all';
    arrowGroup.appendChild(hitArea);
    group.appendChild(arrowGroup);

    const editButton = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    editButton.setAttribute('transform', 'translate(0,-28)');
    editButton.style.display = 'none';
    editButton.style.cursor = 'pointer';

    const editButtonBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    editButtonBg.setAttribute('x', '-14');
    editButtonBg.setAttribute('y', '-10');
    editButtonBg.setAttribute('width', '28');
    editButtonBg.setAttribute('height', '20');
    editButtonBg.setAttribute('rx', '6');
    editButtonBg.setAttribute('fill', '#0f172a');
    editButtonBg.setAttribute('stroke', '#334155');
    editButtonBg.setAttribute('stroke-width', '1');
    editButton.style.pointerEvents = 'all';
    editButton.appendChild(editButtonBg);

    const editButtonText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    editButtonText.setAttribute('x', '0');
    editButtonText.setAttribute('y', '4');
    editButtonText.setAttribute('fill', '#ffffff');
    editButtonText.setAttribute('font-size', '10');
    editButtonText.setAttribute('font-weight', '700');
    editButtonText.setAttribute('text-anchor', 'middle');
    editButtonText.style.pointerEvents = 'none';
    editButtonText.textContent = '编';
    editButton.appendChild(editButtonText);
    group.appendChild(editButton);

    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `${edgeState.label} | ${edgeState.reason} | 点击箭头切换启用，悬浮可编辑条件`;
    group.appendChild(title);

    group.addEventListener('mouseenter', () => {
        editButton.style.display = 'block';
    });

    group.addEventListener('mouseleave', () => {
        editButton.style.display = 'none';
    });

    arrowGroup.addEventListener('click', async (event) => {
        event.stopPropagation();
        await toggleEdgeEnabled(edge.fromKey, edge.toKey, edge.edgeType);
    });

    editButton.addEventListener('click', (event) => {
        event.stopPropagation();
        openEdgeConditionEditor(edge.fromKey, edge.toKey, edge.edgeType);
    });

    svg.appendChild(group);
}

function getFlowNodeAnchor(nodeKey) {
    const canvas = document.getElementById('flowCanvas');
    const svg = document.getElementById('flowSvg');
    const nodeEl = canvas ? canvas.querySelector(`.flow-node[data-node-key="${nodeKey}"]`) : null;
    const coreEl = nodeEl ? nodeEl.querySelector('.flow-node-core') : null;
    if (!canvas || !coreEl || !svg) return null;

    // SVG 和 flowCanvas 是兄弟元素，都在 wrapper 里。SVG 坐标系基于自身 viewport，
    // 而节点位置是相对 flowCanvas（带 padding）的。这里以 SVG 自身为坐标基准，
    // 这样无论 wrapper 有多少 padding，连线都能精准对到 core 圆心。
    const svgRect = svg.getBoundingClientRect();
    const coreRect = coreEl.getBoundingClientRect();
    const scale = canvasZoom || 1;
    const left = (coreRect.left - svgRect.left) / scale;
    const top = (coreRect.top - svgRect.top) / scale;
    const width = coreRect.width / scale;
    const height = coreRect.height / scale;
    const centerX = left + width / 2;

    return {
        top: {
            x: centerX,
            y: top
        },
        bottom: {
            x: centerX,
            y: top + height
        }
    };
}

// ========== 拖拽 ==========

function makeDraggable(el, node) {
    let isDragging = false,
        isClick = true,
        startX, startY, origX, origY;

    function onMouseMove(e) {
        if (!isDragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
            isClick = false;
        }
        if (!isClick) {
            node.position = normalizeFlowNodePosition({
                x: origX + dx / canvasZoom,
                y: origY + dy / canvasZoom
            }, origX, origY);
            el.style.left = node.position.x + 'px';
            el.style.top = node.position.y + 'px';
            renderConnections();
        }
    }

    function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        if (isDragging) {
            if (isClick) {
                showNodeDetail(node.nodeKey);
            }
            isDragging = false;
            el.style.zIndex = '';
        }
    }

    el.addEventListener('mousedown', (e) => {
        if (e.target.tagName === 'BUTTON' || e.target.closest('.branch-drop-hint')) return;
        isDragging = true;
        isClick = true;
        startX = e.clientX;
        startY = e.clientY;
        origX = node.position.x;
        origY = node.position.y;
        el.style.zIndex = '100';
        e.preventDefault();
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    });
}

// ========== 缩放 ==========

function zoomIn() {
    canvasZoom = Math.min(canvasZoom + 0.15, 2);
    applyZoom();
}

function zoomOut() {
    canvasZoom = Math.max(canvasZoom - 0.15, 0.4);
    applyZoom();
}

function resetZoom() {
    canvasZoom = 1;
    applyZoom();
}

function applyZoom() {
    document.getElementById('flowCanvas').style.transform = `scale(${canvasZoom})`;
}

// ========== 节点详情弹窗（展示完整测试数据）==========

function legacyShowNodeDetail(nodeKey) {
    const node = findNode(nodeKey);
    if (!node) return;

    if (!node.result) {
        openNodeEdit(nodeKey);
        return;
    }

    const r = node.result;
    const apiInfo = node.config.apiId ? getFlowApisForNode(node).find(a => a.id == node.config.apiId) : null;

    let html = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid #f0f0f0">
            <div>
                <strong>${escapeHtml(apiInfo ? `${apiInfo.httpMethod} ${apiInfo.url}` : node.config.apiUrl || '未知接口')}</strong>
                <span style="margin-left:8px;padding:1px 6px;border-radius:3px;font-size:11px;color:#fff;background:${node.status==='success'?'#52c41a':node.status==='failed'?'#ff4d4f':'#faad14'}">${node.status}</span>
            </div>
            <div style="font-size:12px;color:#999">节点 ${node.nodeKey} | 第 ${r.executionIndex || node.executionCount || 1} 次 | 耗时 ${r.duration || 0}ms | HTTP ${r.statusCode || '-'}</div>
        </div>

        <div class="detail-section">
            <h4>📤 请求信息</h4>
            ${r.requestData ? `<pre class="detail-pre">${formatJson(r.requestData)}</pre>` : '<p style="color:#999">无请求数据</p>'}
        </div>

        <div class="detail-section">
            <h4>📥 响应信息</h4>
            ${r.responseData ? `<pre class="detail-pre">${formatJson(r.responseData)}</pre>` : '<p style="color:#999">无响应数据</p>'}
        </div>
    `;

    // 断言结果
    if (r.assertions && r.assertions.length > 0) {
        html += `<div class="detail-section"><h4>✅ 断言结果</h4>`;
        r.assertions.forEach(a => {
            const icon = a.passed ? '✅' : '❌';
            const color = a.passed ? '#52c41a' : '#ff4d4f';
            html += `<div style="padding:4px 8px;margin-bottom:4px;background:${a.passed?'#f6ffed':'#fff2f0'};border-radius:4px;font-size:12px;border-left:3px solid ${color}">
                ${icon} ${escapeHtml(a.type)}${a.field ? `.${a.field}` : ''} = ${escapeHtml(String(a.expect))} 
                <span style="color:${color};margin-left:6px">${a.passed ? '通过' : '失败: ' + escapeHtml(a.actual || '')}</span>
            </div>`;
        });
        html += '</div>';
    }

    // 提取的变量
    if (r.varExtracted && Object.keys(r.varExtracted).length > 0) {
        html += `<div class="detail-section"><h4>📦 产出变量</h4>`;
        Object.entries(r.varExtracted).forEach(([k, v]) => {
            html += `<div style="padding:4px 8px;margin-bottom:4px;background:#e6f7ff;border-radius:4px;font-size:12px">
                <strong style="color:#0050b1">${k}</strong> = <span style="color:#666;word-break:break-all">${escapeHtml(typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>
            </div>`;
        });
        html += '</div>';
    }

    // 错误信息
    if (r.errorMsg) {
        html += `<div class="detail-section"><h4 style="color:#ff4d4f">❌ 错误信息</h4>
            <pre style="background:#fff2f0;padding:10px;border-radius:4px;font-size:12px;color:#ff4d4f;white-space:pre-wrap">${escapeHtml(r.errorMsg)}</pre></div>`;
    }

    const modal = document.getElementById('nodeDetailModal');
    if (!modal) {
        const div = document.createElement('div');
        div.id = 'nodeDetailModal';
        div.className = 'modal';
        div.style.cssText = 'display:none;z-index:2100';
        div.innerHTML = `
            <div class="modal-content" style="max-width:900px;max-height:85vh">
                <div class="modal-header">
                    <span class="modal-title" id="nodeDetailTitle">节点详情</span>
                    <span class="modal-close" onclick="document.getElementById('nodeDetailModal').style.display='none'">&times;</span>
                </div>
                <div class="modal-body" id="nodeDetailBody" style="max-height:70vh;overflow-y:auto"></div>
                <div class="modal-footer">
                    <button class="btn-default" onclick="document.getElementById('nodeDetailModal').style.display='none'">关闭</button>
                </div>
            </div>`;
        document.body.appendChild(div);
    }

    document.getElementById('nodeDetailTitle').textContent =
        `节点 #${nodeId} 详情 — ${apiInfo ? `${apiInfo.httpMethod} ${apiInfo.url}` : '未知接口'}`;
    document.getElementById('nodeDetailBody').innerHTML = html;
    document.getElementById('nodeDetailModal').style.display = 'flex';
}

function formatJson(str) {
    try {
        const obj = typeof str === 'string' ? JSON.parse(str) : str;
        return JSON.stringify(obj, null, 2);
    } catch (e) {
        return escapeHtml(str);
    }
}

// ========== 节点编辑弹窗 ==========

async function openNodeEdit(nodeKey) {
    editingNodeKey = nodeKey;
    const node = findNode(nodeKey);
    if (!node) return;
    if (node.type === 'root') {
        await ensureFlowServiceTestUsers(flowServiceId);
        useFlowServiceContext(flowServiceId);
    } else if (node.type === 'api') {
        const nodeServiceId = getFlowNodeServiceId(node);
        await ensureFlowServiceApis(nodeServiceId);
        await ensureFlowServiceTestUsers(nodeServiceId);
        useFlowServiceContext(nodeServiceId);
    }

    const body = document.getElementById('nodeModalBody');
    document.getElementById('nodeModalTitle').textContent = node.type === 'root' ? '配置用户根节点' : (isDbFlowNode(node) ? `配置 ${node.type.toUpperCase()} 节点` : '配置 API 节点');

    if (node.type === 'root') {
        body.innerHTML = `
            <div class="form-group" style="margin-bottom:16px">
                <label>选择测试用户</label>
                <select id="editTestUserSelect" onchange="onFlowTestUserChange()">
                    <option value="0">不使用测试用户</option>
                    ${flowTestUsers.map(u => `<option value="${u.id}" ${node.config.testUserId == u.id ? 'selected' : ''}>${u.name}</option>`).join('')}
                </select>
            </div>
            <div class="form-group" style="margin-bottom:16px">
                <label>变量分组（可选）</label>
                <input type="text" id="editVarGroup" placeholder="例如 buyer / reviewer / order"
                    value="${escapeHtml(node.config.varGroup || '')}"
                    style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                <small style="color:#999;margin-top:6px;display:block">根节点导入的用户变量会写入该分组；同组节点里可直接使用裸变量名。</small>
            </div>
            <div id="editUserInfo" style="display:none;margin-top:12px;padding:12px;background:#f6ffed;border:1px solid #b7eb8f;border-radius:4px;font-size:12px">
                <div style="font-weight:bold;color:#389e0d;margin-bottom:8px">用户变量（将导入变量池）</div>
                <div id="editUserVarList"></div>
            </div>
            ${renderFlowConditionEditor(node.config.condition)}
        `;
    } else if (isDbFlowNode(node)) {
        await loadFlowDbConnections();
        body.innerHTML = renderDbNodeEditor(node);
        renderAssertionRows();
        renderVarExtractRows();
        renderVarMappingRows();
        updateAvailableVarsHint();
        updateMysqlParamStatus();
    } else {
        body.innerHTML = `
            <div class="form-group" style="margin-bottom:16px">
                <label>所属项目</label>
                <select id="editNodeServiceSelect" onchange="onFlowNodeServiceChange()" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                    ${(flowServices || []).map(s => `<option value="${s.id}" ${getFlowNodeServiceId(node) == s.id ? 'selected' : ''}>${escapeHtml(s.name || '')}${normalizeFlowServiceId(flowServiceId) == s.id ? '（主项目）' : ''}</option>`).join('')}
                </select>
                <small style="color:#999;margin-top:6px;display:block">跨项目调用会保存到节点上；主项目节点显示圆形，其他项目节点显示六边形。</small>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>选择接口</label>
                <div style="position:relative">
                    <input type="text" id="editApiSearch" placeholder="输入接口名、路径、方法进行模糊搜索"
                           onfocus="showFlowApiDropdown()" onblur="hideFlowApiDropdown()" oninput="filterFlowApiOptions()" onkeydown="handleFlowApiSearchKeydown(event)"
                           autocomplete="off"
                           style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                    <div id="flowApiDropdown" style="display:none;position:absolute;top:100%;left:0;right:0;max-height:240px;overflow-y:auto;background:#fff;border:1px solid #d9d9d9;border-radius:4px;margin-top:4px;box-shadow:0 6px 18px rgba(0,0,0,.12);z-index:2200"></div>
                </div>
                <select id="editApiSelect" onchange="onFlowApiChange()" style="display:none">
                    <option value="">-- 选择接口 --</option>
                </select>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>描述</label>
                <input type="text" id="editDesc" placeholder="节点描述" value="${escapeHtml(node.config.description || '')}" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>变量分组（可选）</label>
                <input type="text" id="editVarGroup" placeholder="例如 buyer / reviewer / order"
                    value="${escapeHtml(node.config.varGroup || '')}"
                    style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                <small style="color:#999;margin-top:6px;display:block">该节点输出变量会进入这个分组；同组里的变量引用可直接写 token，无需 buyer.token 这种前缀。</small>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>测试用户（可选，覆盖根节点）</label>
                <select id="editApiTestUserSelect" onchange="onFlowApiTestUserChange()">
                    <option value="0">跟随根节点</option>
                    ${flowTestUsers.map(u => `<option value="${u.id}" ${node.config.testUserId == u.id ? 'selected' : ''}>${u.name}</option>`).join('')}
                </select>
            </div>

            <div id="flowApiUserAliasGroup" class="form-group" style="margin-bottom:16px;display:none">
                <label>变量归属标识</label>
                <input type="text" id="editApiUserAlias" placeholder="例如 buyer / seller / reviewer"
                    value="${escapeHtml(node.config.userAlias || '')}"
                    oninput="updateFlowApiUserAliasHint()"
                    style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                <small id="flowApiUserAliasHint" style="color:#999;margin-top:6px;display:block">该用户的变量会写入归属标识.xxx。不同用户之间可以互相引用变量，例如 reviewer 节点可直接使用 buyer.token。</small>
            </div>

            <div id="varPoolHint" style="padding:10px;background:#fff7e6;border:1px solid #ffd591;border-radius:4px;font-size:12px;display:none;margin-bottom:16px">
                <strong style="color:#ad6800">💡 可用变量：</strong>
                <div id="availableVarsList" style="margin-top:4px"></div>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>请求参数</label>
                <div id="flowParamEditor" style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa">
                    <div style="display:flex;gap:8px;margin-bottom:8px">
                        <button type="button" class="btn-default btn-sm" onclick="addFlowParamRow('query')">+ Query</button>
                        <button type="button" class="btn-default btn-sm" onclick="addFlowParamRow('header')">+ Header</button>
                        <button type="button" class="btn-default btn-sm" onclick="addFlowParamRow('path')">+ Path</button>
                        <button type="button" class="btn-default btn-sm" onclick="addFlowParamRow('body')">+ Body</button>
                        <button type="button" class="btn-default btn-sm" onclick="addFlowParamRow('cookie')">+ Cookie</button>
                        <button type="button" class="btn-default btn-sm" onclick="toggleFlowParamJson()" style="margin-left:auto">JSON</button>
                    </div>
                    <div id="flowParamRows"></div>
                    <textarea id="editParamValues" rows="5" placeholder='{"query":{},"header":{},"body":{}}' style="display:none;width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-family:'Consolas','Monaco',monospace;font-size:12px;resize:vertical">${escapeHtml(node.config.paramValues)}</textarea>
                </div>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>断言</label>
                <div style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa">
                    <div style="display:flex;gap:8px;margin-bottom:8px">
                        <button type="button" class="btn-default btn-sm" onclick="addAssertionRow()">+ 添加断言</button>
                    </div>
                    <div id="assertionRows"></div>
                    <textarea id="editAssertions" rows="3" style="display:none">${escapeHtml(node.config.assertions || '[{"type":"statusCode","expect":200}]')}</textarea>
                </div>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>变量提取 (从响应中提取到变量池)</label>
                <div style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa">
                    <div style="display:flex;gap:8px;margin-bottom:8px;align-items:center;flex-wrap:wrap">
                        <button type="button" class="btn-default btn-sm" onclick="addVarExtractRow()">+ 添加提取</button>
                        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#0050b1;background:#e6f7ff;border:1px solid #91d5ff;border-radius:4px;padding:3px 8px">
                            <input type="checkbox" id="editAutoVarOutput" ${node.config.autoVarOutput === true ? 'checked' : ''}>
                            自动生成变量到变量池
                        </label>
                    </div>
                    <div id="varExtractRows"></div>
                    <textarea id="editVarExtract" rows="2" style="display:none">${escapeHtml(node.config.varExtract)}</textarea>
                </div>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>变量映射 (从变量池自动赋值到请求参数)</label>
                <div id="varMappingEditor" style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa"
                     ondragover="event.preventDefault();this.style.borderColor='#1890ff'" ondragleave="this.style.borderColor='#d9d9d9'"
                     ondrop="handleVarDrop(event);this.style.borderColor='#d9d9d9'">
                    <div style="display:flex;gap:8px;margin-bottom:8px">
                        <button type="button" class="btn-default btn-sm" onclick="addVarMappingRow()">+ 添加映射</button>
                        <span style="font-size:11px;color:#999;line-height:28px">💡 可从变量池拖拽变量到此处</span>
                    </div>
                    <div id="varMappingRows"></div>
                    <textarea id="editVarMapping" rows="2" style="display:none">${escapeHtml(node.config.varMapping)}</textarea>
                </div>
            </div>

            <div class="form-group" style="margin-bottom:16px">
                <label>实时计算变量</label>
                <div style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa">
                    <div style="display:flex;gap:8px;margin-bottom:8px">
                        <button type="button" class="btn-default btn-sm" onclick="addVarComputeRow()">+ 添加计算</button>
                        <span style="font-size:11px;color:#999;line-height:28px">支持请求前/响应后执行 Go 变量脚本</span>
                    </div>
                    <div id="varComputeRows"></div>
                    <textarea id="editVarCompute" rows="2" style="display:none">${escapeHtml(node.config.varCompute || '')}</textarea>
                </div>
            </div>

            ${renderFlowSchedulingEditor(node)}

            ${renderFlowConditionEditor(node.config.condition)}

            <div class="form-group" style="margin-bottom:16px;padding:12px;background:#f0f5ff;border:1px solid #adc6ff;border-radius:4px">
                <label style="font-weight:600;color:#0050b1;display:block;margin-bottom:8px">🔐 签名配置</label>
                <div id="flowSignStatus" style="font-size:12px;color:#666;margin-bottom:8px">加载中...</div>
                <div style="display:flex;gap:8px">
                    <button type="button" class="btn-default btn-sm" onclick="editCurrentApiIdentity()">前往编辑签名</button>
                </div>
                <small style="color:#999;margin-top:4px;display:block">签名配置在接口列表或快速测试中编辑，修改后全局生效</small>
            </div>
        `;
        updateAvailableVarsHint();
    }

    document.getElementById('nodeEditModal').style.display = 'flex';
    if (node.type === 'root' && node.config.testUserId) onFlowTestUserChange();
    if (node.type === 'api') {
        await loadFlowVariableScripts();
        removeVarComputeEditor();
        renderFlowApiOptions(node.config.apiId);
        loadFlowSignStatus(node);
        renderFlowParamRows();
        renderAssertionRows();
        renderVarExtractRows();
        renderVarMappingRows();
        onFlowApiTestUserChange();
    }
}

function renderDbNodeEditor(node) {
    const cfg = getDbNodeConfig(node);
    const isMysql = node.type === 'mysql';
    const currentConn = resolveFlowDbConnection(node.type, cfg);
    const currentEnv = getFlowCurrentEnvironmentName();
    return `
        <div class="form-group" style="margin-bottom:16px">
            <label>DB 连接</label>
            <div style="font-size:12px;color:#64748b;margin-bottom:6px">${currentEnv ? `当前环境: ${escapeHtml(currentEnv)}` : '未选择全局环境，显示该服务下全部连接'}</div>
            <select id="editDbConnectionId" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                <option value="0">-- 选择 DB 连接 --</option>
                ${flowDbConnections
                    .filter(conn => conn.dbType === node.type)
                    .map(conn => `<option value="${conn.id}" ${currentConn && currentConn.id == conn.id ? 'selected' : ''}>${escapeHtml(getFlowDbConnectionDisplayName(conn))}</option>`)
                    .join('')}
            </select>
        </div>
        <div class="form-group" style="margin-bottom:16px">
            <label>描述</label>
            <input type="text" id="editDesc" value="${escapeHtml(node.config.description || '')}" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
        </div>
        <div class="form-group" style="margin-bottom:16px">
            <label>变量分组（可选）</label>
            <input type="text" id="editVarGroup" placeholder="例如 cache / order / account"
                value="${escapeHtml(node.config.varGroup || '')}" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
            <small style="color:#999;margin-top:6px;display:block">DB 节点提取出来的变量会进入这个分组；同组节点可直接使用裸变量名。</small>
        </div>
        <div id="varPoolHint" style="padding:10px;background:#fff7e6;border:1px solid #ffd591;border-radius:4px;font-size:12px;display:none;margin-bottom:16px">
            <strong style="color:#ad6800">可用变量：</strong>
            <div id="availableVarsList" style="margin-top:4px"></div>
        </div>
        ${isMysql ? `
            <div class="form-group" style="margin-bottom:16px">
                <label>SQL</label>
                <textarea id="editDbSql" rows="5" placeholder="例如：select * from user where id = ?，参数在下方表格按顺序填写"
                    oninput="updateMysqlParamStatus()"
                    style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-family:Consolas,monospace;font-size:12px">${escapeHtml(cfg.sql || '')}</textarea>
            </div>
            <div class="form-group" style="margin-bottom:16px">
                <label>SQL 参数</label>
                ${renderMysqlParamEditor(cfg.params || [])}
            </div>
        ` : `
            ${renderRedisOperationEditor(cfg)}
            <div class="form-group" style="margin-bottom:16px">
                <div style="padding:10px 12px;background:#f6ffed;border:1px solid #b7eb8f;border-radius:4px;font-size:12px;line-height:1.7;color:#135200">
                    读操作会先自动探测 key 类型，再按类型读取数据；写操作如果和实际类型不匹配，会直接提示真实类型，避免误操作。
                </div>
            </div>
            <div style="display:flex;gap:8px;margin-bottom:16px">
                <div class="form-group" style="flex:1">
                    <label>Key</label>
                    <input id="editRedisKey" value="${escapeHtml(cfg.key || '')}" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                </div>
            </div>
        `}
        <div class="form-group" style="margin-bottom:16px">
            <label>超时(ms)</label>
            <input id="editDbTimeoutMs" type="number" value="${escapeHtml(cfg.timeoutMs || 5000)}" style="width:160px;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
        </div>
        ${renderFlowSchedulingEditor(node)}
        <div class="form-group" style="margin-bottom:16px">
            <label>断言</label>
            <div style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa">
                <div style="display:flex;gap:8px;margin-bottom:8px">
                    <button type="button" class="btn-default btn-sm" onclick="addAssertionRow('fieldExists','db')">+ 添加断言</button>
                </div>
                <div id="assertionRows"></div>
                <textarea id="editAssertions" rows="3" style="display:none">${escapeHtml(node.config.assertions || '')}</textarea>
            </div>
        </div>
        <div class="form-group" style="margin-bottom:16px">
            <label>变量提取 (从 DB 结果提取到变量池)</label>
            <div style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa">
                <button type="button" class="btn-default btn-sm" onclick="addVarExtractRow('', 'response', '')">+ 添加提取</button>
                <div id="varExtractRows" style="margin-top:8px"></div>
                <textarea id="editVarExtract" rows="2" style="display:none">${escapeHtml(node.config.varExtract || '')}</textarea>
            </div>
        </div>
        <div class="form-group" style="margin-bottom:16px">
            <label>变量映射</label>
            <div id="varMappingEditor" style="border:1px solid #d9d9d9;border-radius:4px;padding:12px;background:#fafafa">
                <button type="button" class="btn-default btn-sm" onclick="addVarMappingRow()">+ 添加映射</button>
                <div id="varMappingRows" style="margin-top:8px"></div>
                <textarea id="editVarMapping" rows="2" style="display:none">${escapeHtml(node.config.varMapping || '')}</textarea>
            </div>
        </div>
        ${renderFlowConditionEditor(node.config.condition)}
    `;
}

function renderMysqlParamEditor(params) {
    const rows = Array.isArray(params) ? params : [];
    return `
        <div class="mysql-param-editor" style="border:1px solid #d9d9d9;border-radius:4px;background:#fafafa;padding:10px">
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
                <button type="button" class="btn-default btn-sm" onclick="addMysqlParamRow()">+ 添加参数</button>
                <button type="button" class="btn-default btn-sm" onclick="syncMysqlParamRowsFromSql()">按 ? 自动补齐参数行</button>
                <small style="color:#64748b">SQL 里写 ?，下方表格按顺序绑定；变量可从上方变量池拖入参数值。</small>
                <span id="mysqlParamStatus" style="margin-left:auto;font-size:12px;color:#64748b"></span>
            </div>
            <div style="overflow:auto;resize:vertical;min-height:86px;max-height:260px;border:1px solid #e2e8f0;border-radius:4px;background:#fff">
                <table style="width:100%;border-collapse:collapse;font-size:12px;min-width:560px">
                    <thead>
                        <tr style="background:#f8fafc;color:#475569">
                            <th style="width:58px;text-align:left;padding:7px 8px;border-bottom:1px solid #e2e8f0">序号</th>
                            <th style="width:110px;text-align:left;padding:7px 8px;border-bottom:1px solid #e2e8f0">类型</th>
                            <th style="text-align:left;padding:7px 8px;border-bottom:1px solid #e2e8f0">参数值</th>
                            <th style="width:58px;text-align:center;padding:7px 8px;border-bottom:1px solid #e2e8f0">操作</th>
                        </tr>
                    </thead>
                    <tbody id="mysqlParamRows">
                        ${rows.map((item, index) => renderMysqlParamRowHtml(item, index)).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

function renderRedisOperationEditor(cfg) {
    const state = deriveRedisOperationState(cfg || {});
    const collectionType = normalizeRedisCollectionTypeValue(state.collectionType);
    const operation = normalizeRedisOperationValue(collectionType, state.operation);
    const options = getRedisOperationCatalog()[collectionType] || getRedisOperationCatalog().auto;
    const meta = getRedisOperationMeta(collectionType, operation);
    return `
        <div style="display:flex;gap:8px;margin-bottom:16px">
            <div class="form-group" style="flex:0 0 180px">
                <label>集合类型</label>
                <select id="editRedisCollectionType" onchange="onRedisCollectionTypeChange()" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                    ${getRedisCollectionTypeOptions().map(item => `<option value="${item.value}" ${item.value === collectionType ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group" style="flex:1">
                <label>操作</label>
                <select id="editRedisOperation" onchange="onRedisOperationChange()" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                    ${options.map(item => `<option value="${item.value}" ${item.value === operation ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
                </select>
            </div>
        </div>
        <div id="editRedisOperationFields">${renderRedisOperationFields(meta, state.inputs || {})}</div>
    `;
}

function renderRedisOperationFields(meta, inputs) {
    const fields = Array.isArray(meta.fields) ? meta.fields : [];
    if (!fields.length) {
        return `<div style="padding:8px 10px;margin-bottom:16px;background:#fafafa;border:1px dashed #d9d9d9;border-radius:4px;font-size:12px;color:#64748b">该操作无需额外参数。</div>`;
    }
    return fields.map(field => renderRedisOperationField(field, inputs[field.name])).join('');
}

function renderRedisOperationField(field, value) {
    const fieldId = `editRedisField_${field.name}`;
    if (field.type === 'textarea') {
        return `
            <div class="form-group" style="margin-bottom:16px">
                <label>${escapeHtml(field.label)}</label>
                <textarea id="${fieldId}" rows="${field.rows || 3}" placeholder="${escapeHtml(field.placeholder || '')}" style="width:100%;padding:8px 10px;border:1px solid #d9d9d9;border-radius:4px;font-family:Consolas,monospace;font-size:12px">${escapeHtml(value || '')}</textarea>
            </div>
        `;
    }
    if (field.type === 'checkbox') {
        return `
            <div class="form-group" style="margin-bottom:16px">
                <label style="display:flex;gap:8px;align-items:center;font-size:13px;color:#334155">
                    <input id="${fieldId}" type="checkbox" ${value ? 'checked' : ''}> ${escapeHtml(field.label)}
                </label>
            </div>
        `;
    }
    return `
        <div class="form-group" style="margin-bottom:16px">
            <label>${escapeHtml(field.label)}</label>
            <input id="${fieldId}" type="${field.type === 'number' ? 'number' : 'text'}" value="${escapeHtml(value == null ? '' : String(value))}" placeholder="${escapeHtml(field.placeholder || '')}" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
        </div>
    `;
}

function onRedisCollectionTypeChange() {
    const collectionType = normalizeRedisCollectionTypeValue(document.getElementById('editRedisCollectionType')?.value || 'auto');
    const operationSelect = document.getElementById('editRedisOperation');
    const options = getRedisOperationCatalog()[collectionType] || getRedisOperationCatalog().auto;
    if (operationSelect) {
        operationSelect.innerHTML = options.map(item => `<option value="${item.value}">${escapeHtml(item.label)}</option>`).join('');
        operationSelect.value = options[0].value;
    }
    renderRedisOperationFieldsIntoContainer(collectionType, options[0].value, {});
}

function onRedisOperationChange() {
    const collectionType = normalizeRedisCollectionTypeValue(document.getElementById('editRedisCollectionType')?.value || 'auto');
    const operation = document.getElementById('editRedisOperation')?.value || '';
    renderRedisOperationFieldsIntoContainer(collectionType, operation, {});
}

function renderRedisOperationFieldsIntoContainer(collectionType, operation, inputs) {
    const container = document.getElementById('editRedisOperationFields');
    if (!container) return;
    const meta = getRedisOperationMeta(collectionType, operation);
    container.innerHTML = renderRedisOperationFields(meta, inputs || {});
}

function collectRedisOperationPayload() {
    const collectionType = normalizeRedisCollectionTypeValue(document.getElementById('editRedisCollectionType')?.value || 'auto');
    const operation = normalizeRedisOperationValue(collectionType, document.getElementById('editRedisOperation')?.value || '');
    const meta = getRedisOperationMeta(collectionType, operation);
    const inputs = {};
    for (const field of meta.fields || []) {
        const fieldEl = document.getElementById(`editRedisField_${field.name}`);
        if (!fieldEl) continue;
        inputs[field.name] = field.type === 'checkbox' ? !!fieldEl.checked : String(fieldEl.value || '').trim();
    }
    const args = buildRedisArgsFromOperation(meta, inputs);
    return {
        redisCollectionType: collectionType,
        redisOperation: operation,
        redisInputs: inputs,
        command: meta.command,
        args
    };
}

function buildRedisArgsFromOperation(meta, inputs) {
    switch (meta.value) {
        case 'readAuto':
        case 'read':
        case 'readAll':
        case 'deleteKey':
            return [];
        case 'readField':
            return [inputs.field || ''];
        case 'write':
            return [inputs.value || ''];
        case 'writeField':
            return [inputs.field || '', inputs.value || ''];
        case 'deleteFields':
        case 'removeMembers':
        case 'pushRight':
        case 'pushLeft':
            return splitRedisTextareaValues(inputs.members || '');
        case 'readRange':
            if (meta.command === 'XRANGE') {
                const args = [inputs.start || '-', inputs.end || '+'];
                if ((inputs.count || '') !== '') {
                    args.push('COUNT', String(inputs.count));
                }
                return args;
            }
            if (meta.command === 'ZRANGE') {
                const args = [inputs.start || '0', inputs.end || '-1'];
                if (inputs.withScores) args.push('WITHSCORES');
                return args;
            }
            return [inputs.start || '0', inputs.end || '-1'];
        case 'addMembers':
            return meta.command === 'ZADD'
                ? buildRedisZAddArgs(inputs.entries || '')
                : splitRedisTextareaValues(inputs.members || '');
        default:
            break;
    }
    return [];
}

function buildRedisZAddArgs(raw) {
    const lines = splitRedisTextareaValues(raw);
    const args = [];
    for (const line of lines) {
        const parts = line.split(/\s+/);
        if (parts.length < 2) continue;
        const member = parts.shift();
        const score = parts.join(' ');
        args.push(score, member);
    }
    return args;
}

function renderMysqlParamRowHtml(value, index) {
    const typed = normalizeMysqlParamValueForEdit(value);
    return `
        <tr class="mysql-param-row">
            <td class="mysql-param-index" style="padding:7px 8px;border-bottom:1px solid #f1f5f9;color:#64748b">#${index + 1}</td>
            <td style="padding:7px 8px;border-bottom:1px solid #f1f5f9">
                <select class="mysql-param-type" onchange="onMysqlParamTypeChange(this)" style="width:100%;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
                    <option value="string" ${typed.type === 'string' ? 'selected' : ''}>字符串</option>
                    <option value="variable" ${typed.type === 'variable' ? 'selected' : ''}>变量</option>
                    <option value="number" ${typed.type === 'number' ? 'selected' : ''}>数字</option>
                    <option value="boolean" ${typed.type === 'boolean' ? 'selected' : ''}>布尔</option>
                    <option value="null" ${typed.type === 'null' ? 'selected' : ''}>NULL</option>
                </select>
            </td>
            <td style="padding:7px 8px;border-bottom:1px solid #f1f5f9">
                <input type="text" class="mysql-param-value" placeholder="参数值，可拖入变量" value="${escapeHtml(typed.value)}"
                       ondragover="event.preventDefault();this.style.borderColor='#1890ff'" ondragleave="this.style.borderColor='#d9d9d9'"
                       ondrop="handleVarDropToMysqlParam(event,this)"
                       ${typed.type === 'null' ? 'disabled' : ''}
                       style="width:100%;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace;${typed.type === 'null' ? 'background:#f8fafc;color:#94a3b8' : ''}">
            </td>
            <td style="padding:7px 8px;border-bottom:1px solid #f1f5f9;text-align:center">
                <button type="button" class="btn-danger btn-sm" onclick="removeMysqlParamRow(this)" style="padding:2px 7px;font-size:11px">×</button>
            </td>
        </tr>
    `;
}

function normalizeMysqlParamValueForEdit(value) {
    if (value === null) return { type: 'null', value: '' };
    if (typeof value === 'number') return { type: 'number', value: String(value) };
    if (typeof value === 'boolean') return { type: 'boolean', value: String(value) };
    if (isParamVariableValue(value)) return { type: 'variable', value: getParamVariableName(value) };
    if (isFlowVarPlaceholder(value)) return { type: 'variable', value: getFlowVarNameFromPlaceholder(value) };
    if (typeof value === 'object') return { type: 'string', value: JSON.stringify(value) };
    return { type: 'string', value: value == null ? '' : String(value) };
}

function addMysqlParamRow(value = '') {
    const rowsEl = document.getElementById('mysqlParamRows');
    if (!rowsEl) return;
    rowsEl.insertAdjacentHTML('beforeend', renderMysqlParamRowHtml(value, rowsEl.querySelectorAll('.mysql-param-row').length));
    renumberMysqlParamRows();
    updateMysqlParamStatus();
}

function removeMysqlParamRow(button) {
    const row = button ? button.closest('.mysql-param-row') : null;
    if (row) row.remove();
    renumberMysqlParamRows();
    updateMysqlParamStatus();
}

function renumberMysqlParamRows() {
    const rowsEl = document.getElementById('mysqlParamRows');
    if (!rowsEl) return;
    rowsEl.querySelectorAll('.mysql-param-row').forEach((row, index) => {
        const indexEl = row.querySelector('.mysql-param-index');
        if (indexEl) indexEl.textContent = '#' + (index + 1);
    });
}

function onMysqlParamTypeChange(select) {
    const row = select ? select.closest('.mysql-param-row') : null;
    const input = row ? row.querySelector('.mysql-param-value') : null;
    if (!input) return;
    const isNull = select.value === 'null';
    input.disabled = isNull;
    input.style.background = isNull ? '#f8fafc' : '';
    input.style.color = isNull ? '#94a3b8' : '';
    if (isNull) input.value = '';
    updateMysqlParamStatus();
}

function handleVarDropToMysqlParam(event, input) {
    handleVarDropToParamValue(event, input);
    const row = input ? input.closest('.mysql-param-row') : null;
    const typeSelect = row ? row.querySelector('.mysql-param-type') : null;
    if (typeSelect) typeSelect.value = 'variable';
    updateMysqlParamStatus();
}

function syncMysqlParamRowsFromSql() {
    const sql = document.getElementById('editDbSql')?.value || '';
    const expected = countMysqlSqlPlaceholders(sql);
    const rowsEl = document.getElementById('mysqlParamRows');
    if (!rowsEl) return;
    const current = rowsEl.querySelectorAll('.mysql-param-row').length;
    for (let i = current; i < expected; i++) addMysqlParamRow('');
    if (expected <= current) toast('当前参数行已满足 SQL 占位符数量', true);
    updateMysqlParamStatus();
}

function countMysqlSqlPlaceholders(sql) {
    let count = 0;
    let quote = '';
    for (let i = 0; i < sql.length; i++) {
        const ch = sql[i];
        const prev = sql[i - 1];
        if ((ch === '\'' || ch === '"') && prev !== '\\') {
            quote = quote === ch ? '' : (quote || ch);
            continue;
        }
        if (!quote && ch === '?') count++;
    }
    return count;
}

function validateMysqlSqlParams(sql, params) {
    const expected = countMysqlSqlPlaceholders(sql || '');
    const actual = Array.isArray(params) ? params.length : 0;
    if (expected !== actual) {
        return {
            valid: false,
            message: `MySQL SQL 占位符数量和参数数量不一致：SQL 中有 ${expected} 个 ?，参数表有 ${actual} 个。请在 SQL 中使用 ? 占位，并按顺序在参数表拖入变量。`
        };
    }
    return {
        valid: true,
        message: ''
    };
}

function updateMysqlParamStatus() {
    const statusEl = document.getElementById('mysqlParamStatus');
    if (!statusEl) return;
    const sql = document.getElementById('editDbSql')?.value || '';
    const expected = countMysqlSqlPlaceholders(sql);
    const rowsEl = document.getElementById('mysqlParamRows');
    const actual = rowsEl ? rowsEl.querySelectorAll('.mysql-param-row').length : 0;
    if (expected === actual) {
        statusEl.textContent = expected === 0 ? '无 SQL 参数' : `已匹配：${expected} 个 ? / ${actual} 行参数`;
        statusEl.style.color = '#16a34a';
        return;
    }
    statusEl.textContent = `待调整：${expected} 个 ? / ${actual} 行参数`;
    statusEl.style.color = '#dc2626';
}

function collectMysqlParamsFromEditor() {
    const rowsEl = document.getElementById('mysqlParamRows');
    if (!rowsEl) return [];
    const params = [];
    const rows = rowsEl.querySelectorAll('.mysql-param-row');
    for (const row of rows) {
        const type = row.querySelector('.mysql-param-type')?.value || 'string';
        const rawValue = row.querySelector('.mysql-param-value')?.value.trim() || '';
        if (type === 'null') {
            params.push(null);
        } else if (type === 'number') {
            if (!rawValue || Number.isNaN(Number(rawValue))) {
                toast('MySQL 数字参数格式不正确', false);
                return null;
            }
            params.push(Number(rawValue));
        } else if (type === 'boolean') {
            params.push(rawValue === 'true' || rawValue === '1' || rawValue === '是');
        } else if (type === 'variable') {
            if (!rawValue) {
                toast('MySQL 变量参数不能为空', false);
                return null;
            }
            params.push(isFlowVarPlaceholder(rawValue) ? buildParamVariableValue(getFlowVarNameFromPlaceholder(rawValue)) : buildParamVariableValue(rawValue));
        } else {
            params.push(rawValue);
        }
    }
    return params;
}

function renderFlowSchedulingEditor(node) {
    const joinPolicy = getNodeJoinPolicy(node);
    const executionMode = getNodeExecutionMode(node);
    return `
        <div class="form-group" style="margin-bottom:16px;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px">
            <label style="font-weight:600;color:#334155;display:block;margin-bottom:8px">执行调度</label>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
                <div style="flex:1;min-width:180px">
                    <div style="font-size:12px;color:#64748b;margin-bottom:4px">上游等待策略</div>
                    <select id="editJoinPolicy" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                        <option value="anyParent" ${joinPolicy === 'anyParent' ? 'selected' : ''}>任一上游触发</option>
                        <option value="allParents" ${joinPolicy === 'allParents' ? 'selected' : ''}>等待所有上游完成</option>
                        <option value="allSuccess" ${joinPolicy === 'allSuccess' ? 'selected' : ''}>等待所有上游成功</option>
                    </select>
                </div>
                <div style="flex:1;min-width:180px">
                    <div style="font-size:12px;color:#64748b;margin-bottom:4px">重复执行策略</div>
                    <select id="editExecutionMode" style="width:100%;padding:6px 10px;border:1px solid #d9d9d9;border-radius:4px;font-size:13px">
                        <option value="oncePerPath" ${executionMode === 'oncePerPath' ? 'selected' : ''}>每条 DFS 路径执行一次</option>
                        <option value="oncePerFlow" ${executionMode === 'oncePerFlow' ? 'selected' : ''}>整条测试流只执行一次</option>
                    </select>
                </div>
            </div>
            <div style="font-size:12px;color:#94a3b8;margin-top:8px">DFS 按连线权重从小到大执行；同权重再按 child/branch 和节点顺序。</div>
        </div>
    `;
}

function collectFlowSchedulingFromEditor(node) {
    if (!node || !node.config) return;
    node.config.joinPolicy = normalizeFlowJoinPolicyValue(document.getElementById('editJoinPolicy')?.value);
    node.config.executionMode = normalizeFlowExecutionModeValue(document.getElementById('editExecutionMode')?.value);
}

function toggleSignConfig() {
    const checked = document.getElementById('signEnabled').checked;
    document.getElementById('signConfigArea').style.display = checked ? 'block' : 'none';
}

async function loadFlowSignStatus(node) {
    const statusEl = document.getElementById('flowSignStatus');
    if (!statusEl) return;
    if (!node.config.apiId) {
        statusEl.innerHTML = '<span style="color:#999">请先选择接口</span>';
        return;
    }
    try {
        const apiData = getFlowApisForNode(node).find(a => a.id == node.config.apiId);
        if (!apiData || !apiData.apiIdentityId) {
            statusEl.innerHTML = '<span style="color:#999">未关联接口身份</span>';
            return;
        }
        const identity = await api('GET', `/api-identities/${apiData.apiIdentityId}`);
        if (identity.signEnabled) {
            statusEl.innerHTML = `<span style="color:#389e0d">✅ 签名已启用</span> | 算法: ${identity.signAlgorithmId ? '自定义' : '内置'} | 参数: ${escapeHtml(identity.signParams || '无')} | Header: ${escapeHtml(identity.signHeaderName || 'X-Sign')}`;
        } else {
            statusEl.innerHTML = '<span style="color:#999">未启用签名</span>';
        }
    } catch (e) {
        statusEl.innerHTML = '<span style="color:#ff4d4f">加载失败</span>';
    }
}

function editCurrentApiIdentity() {
    const node = findNode(editingNodeKey);
    if (!node || !node.config.apiId) {
        toast('请先选择接口', false);
        return;
    }
    const apiData = getFlowApisForNode(node).find(a => a.id == node.config.apiId);
    if (!apiData || !apiData.apiIdentityId) {
        toast('未关联接口身份', false);
        return;
    }
    editApiIdentity(apiData.apiIdentityId, apiData.url, (apiData.httpMethod || 'GET').toUpperCase());
}

function onFlowTestUserChange() {
    const userId = document.getElementById('editTestUserSelect').value;
    const user = flowTestUsers.find(u => u.id == userId);
    const infoEl = document.getElementById('editUserInfo');
    const listEl = document.getElementById('editUserVarList');

    if (!user) {
        infoEl.style.display = 'none';
        return;
    }

    infoEl.style.display = 'block';
    let html = '';
    if (user.headers) {
        try {
            const hdrs = JSON.parse(user.headers);
            const entries = Array.isArray(hdrs) ? hdrs : Object.entries(hdrs || {});
            entries.forEach(([k, v]) => {
                html += `<div style="margin-bottom:2px"><b>[Header]</b> ${k} = <span style="color:#1890ff">${v}</span></div>`;
            });
        } catch (e) {}
    }
    if (user.params) {
        try {
            const params = JSON.parse(user.params);
            const entries = Array.isArray(params) ? params : Object.entries(params || {});
            entries.forEach(([k, v]) => {
                html += `<div style="margin-bottom:2px"><b>[Param]</b> ${k} = <span style="color:#1890ff">${v}</span></div>`;
            });
        } catch (e) {}
    }
    listEl.innerHTML = html || '<div style="color:#999">该用户无预设变量</div>';
}

function onFlowApiTestUserChange() {
    const selectEl = document.getElementById('editApiTestUserSelect');
    const groupEl = document.getElementById('flowApiUserAliasGroup');
    const aliasEl = document.getElementById('editApiUserAlias');
    if (!selectEl || !groupEl) return;
    const needsAlias = (parseInt(selectEl.value, 10) || 0) > 0;
    groupEl.style.display = needsAlias ? 'block' : 'none';
    if (!needsAlias && aliasEl) aliasEl.value = '';
    updateFlowApiUserAliasHint();
}

function updateFlowApiUserAliasHint() {
    const hintEl = document.getElementById('flowApiUserAliasHint');
    const aliasEl = document.getElementById('editApiUserAlias');
    const selectEl = document.getElementById('editApiTestUserSelect');
    if (!hintEl || !aliasEl || !selectEl) return;
    const userId = parseInt(selectEl.value, 10) || 0;
    if (!userId) {
        hintEl.textContent = '跟随根节点时默认使用全局变量池；如果填写了变量分组，变量会进入该分组。';
        hintEl.style.color = '#999';
        return;
    }
    const alias = normalizeFlowUserAlias(aliasEl.value);
    if (!alias) {
        hintEl.textContent = '可填写变量归属标识，也可以只填写上方变量分组。这样该用户变量会进入对应分组，组内可直接引用裸变量名。';
        hintEl.style.color = '#ad6800';
        return;
    }
    if (!isValidFlowUserAlias(alias)) {
        hintEl.textContent = '归属标识只支持英文字母开头，后面可跟字母、数字或下划线。';
        hintEl.style.color = '#cf1322';
        return;
    }
    hintEl.textContent = `当前归属标识命名空间: ${alias}.xxx。若同时配置变量分组，组内可直接写裸变量名；跨组时仍可显式引用 ${alias}.token 这类全名。`;
    hintEl.style.color = '#389e0d';
}

function getFlowApiOptionLabel(api) {
    if (!api) return '';
    return `${api.httpMethod || 'GET'} ${api.url || ''}${api.alias ? ` | ${api.alias}` : ''}`;
}

async function onFlowNodeServiceChange() {
    const select = document.getElementById('editNodeServiceSelect');
    if (!select) return;
    const serviceId = normalizeFlowServiceId(select.value) || normalizeFlowServiceId(flowServiceId);
    await ensureFlowServiceApis(serviceId);
    await ensureFlowServiceTestUsers(serviceId);
    useFlowServiceContext(serviceId);

    const node = findNode(editingNodeKey);
    if (node && node.config) {
        node.config.serviceId = serviceId;
        node.config.apiId = null;
        node.config.apiUrl = '';
        node.config.httpMethod = '';
        node.config.testUserId = 0;
        node.config.userName = '';
    }

    const apiSelect = document.getElementById('editApiSelect');
    if (apiSelect) apiSelect.value = '';
    const apiSearch = document.getElementById('editApiSearch');
    if (apiSearch) apiSearch.value = '';
    renderFlowApiOptions(null);

    const userSelect = document.getElementById('editApiTestUserSelect');
    if (userSelect) {
        userSelect.innerHTML = '<option value="0">跟随根节点</option>' +
            flowTestUsers.map(u => `<option value="${u.id}">${escapeHtml(u.name)}</option>`).join('');
    }
    onFlowApiTestUserChange();
    loadFlowSignStatus(node);
}

function buildDefaultParamsFromApi(api) {
    if (!api) return {};

    const defaultParams = {};
    try {
        const params = JSON.parse(api.paramsJson || '[]');
        (Array.isArray(params) ? params : []).forEach((param) => {
            const paramType = param.paramType || 'query';
            if (paramType === 'body') return;
            if (!defaultParams[paramType]) defaultParams[paramType] = {};
            defaultParams[paramType][param.name] = param.example || '';
        });
    } catch (e) {}

    try {
        const bodyFields = JSON.parse(api.bodyJson || '[]');
        if (Array.isArray(bodyFields) && bodyFields.length > 0) {
            defaultParams.body = buildDefaultBody(bodyFields);
        }
    } catch (e) {}

    return defaultParams;
}

function toFlowVarPlaceholder(varName) {
    return '${' + varName + '}';
}

function applyAutoVariablePlaceholders(target) {
    if (!target || typeof target !== 'object') return target;

    Object.keys(target).forEach((key) => {
        const value = target[key];
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            applyAutoVariablePlaceholders(value);
            return;
        }
        if (Object.prototype.hasOwnProperty.call(flowVarPool, key)) {
            target[key] = toFlowVarPlaceholder(key);
        }
    });

    return target;
}

function applySelectedFlowApi(api) {
    const searchInput = document.getElementById('editApiSearch');
    const textarea = document.getElementById('editParamValues');
    if (searchInput) searchInput.value = api ? getFlowApiOptionLabel(api) : '';
    if (!textarea) return;

    const nextParamValues = buildDefaultParamsFromApi(api);
    applyAutoVariablePlaceholders(nextParamValues);
    textarea.value = JSON.stringify(nextParamValues, null, 2);
    updateAvailableVarsHint();
    renderFlowParamRows();
}

function getFilteredFlowApis(keyword) {
    const term = String(keyword || '').trim().toLowerCase();
    if (!term) return flowApis.slice();
    return flowApis.filter((api) => {
        const text = [
            api.httpMethod || '',
            api.url || '',
            api.alias || '',
            api.name || ''
        ].join(' ').toLowerCase();
        return text.includes(term);
    });
}

function renderFlowApiOptions(selectedId, keyword = '') {
    const select = document.getElementById('editApiSelect');
    const dropdown = document.getElementById('flowApiDropdown');
    if (!select || !dropdown) return;

    const apis = getFilteredFlowApis(keyword);
    select.innerHTML = '<option value="">-- 选择接口 --</option>' +
        apis.map((api) => `<option value="${api.id}" ${selectedId == api.id ? 'selected' : ''}>${escapeHtml(getFlowApiOptionLabel(api))}</option>`).join('');

    if (!apis.length) {
        dropdown.innerHTML = '<div style="padding:8px 10px;color:#999;font-size:12px">未找到匹配接口</div>';
        return;
    }

    dropdown.innerHTML = apis.map((api, idx) => `
        <div class="flow-api-option" data-api-id="${api.id}" data-index="${idx}"
             onmousedown="selectFlowApiOption(${api.id})"
             style="padding:8px 10px;border-bottom:1px solid #f5f5f5;cursor:pointer;font-size:12px;background:${selectedId == api.id ? '#e6f7ff' : '#fff'}">
            ${escapeHtml(getFlowApiOptionLabel(api))}
        </div>
    `).join('');
}

function showFlowApiDropdown() {
    const dropdown = document.getElementById('flowApiDropdown');
    const searchInput = document.getElementById('editApiSearch');
    if (!dropdown || !searchInput) return;
    renderFlowApiOptions(document.getElementById('editApiSelect')?.value, searchInput.value);
    dropdown.style.display = 'block';
}

function hideFlowApiDropdown() {
    const dropdown = document.getElementById('flowApiDropdown');
    if (!dropdown) return;
    setTimeout(() => {
        dropdown.style.display = 'none';
    }, 150);
}

function filterFlowApiOptions() {
    const searchInput = document.getElementById('editApiSearch');
    if (!searchInput) return;
    renderFlowApiOptions(document.getElementById('editApiSelect')?.value, searchInput.value);
    document.getElementById('flowApiDropdown').style.display = 'block';
}

function selectFlowApiOption(apiId) {
    const select = document.getElementById('editApiSelect');
    const searchInput = document.getElementById('editApiSearch');
    const dropdown = document.getElementById('flowApiDropdown');
    if (!select) return;

    select.value = String(apiId);
    const api = flowApis.find((item) => item.id == apiId);
    if (searchInput) searchInput.value = api ? getFlowApiOptionLabel(api) : '';
    if (dropdown) dropdown.style.display = 'none';
    applySelectedFlowApi(api);
}

function handleFlowApiSearchKeydown(event) {
    if (event.key !== 'Enter') return;
    const dropdown = document.getElementById('flowApiDropdown');
    if (!dropdown) return;
    const first = dropdown.querySelector('.flow-api-option');
    if (!first) return;
    event.preventDefault();
    selectFlowApiOption(first.getAttribute('data-api-id'));
}

function onFlowApiChange() {
    const select = document.getElementById('editApiSelect');
    const searchInput = document.getElementById('editApiSearch');
    const apiId = select.value;
    const api = flowApis.find(a => a.id == apiId);
    if (searchInput) searchInput.value = api ? getFlowApiOptionLabel(api) : '';
    applySelectedFlowApi(api);
}

function resolveFlowApiIdByConfig(node) {
    if (!node || node.type !== 'api') return null;
    if (node.config.apiId) return node.config.apiId;
    const apiUrl = (node.config.apiUrl || '').trim();
    if (!apiUrl) return null;
    const targetMethod = getNodeHttpMethod(node);
    const nodeApis = getFlowApisForNode(node);
    let api = nodeApis.find((item) => (item.url || '') === apiUrl && flowApiAllowsMethod(item.httpMethod || '', targetMethod));
    if (!api) {
        api = nodeApis.find((item) => (item.url || '') === apiUrl);
    }
    if (!api) return null;
    node.config.apiId = api.id;
    node.config.apiUrl = api.url || node.config.apiUrl;
    node.config.httpMethod = flowApiAllowsMethod(api.httpMethod || '', targetMethod) ? targetMethod : flowFirstHttpMethod(api.httpMethod);
    return api.id;
}

function flowApiAllowsMethod(recordMethod, targetMethod) {
    const targets = flowHttpMethods(targetMethod);
    if (!targets.length) return true;
    const allowed = flowHttpMethods(recordMethod);
    return targets.some((method) => allowed.includes(method));
}

function buildDefaultBody(fields) {
    const obj = {};
    fields.forEach(f => {
        obj[f.name] = f.children && f.children.length > 0 ? buildDefaultBody(f.children) : (f.example || (f.type === 'number' ? 0 : f.type === 'boolean' ? false : ''));
    });
    return obj;
}

// ========== 测试流参数编辑器 ==========

let flowParamJsonMode = false;

function toggleFlowParamJson() {
    flowParamJsonMode = !flowParamJsonMode;
    const textarea = document.getElementById('editParamValues');
    const rows = document.getElementById('flowParamRows');
    if (flowParamJsonMode) {
        collectFlowParamValues();
        textarea.style.display = 'block';
        rows.style.display = 'none';
    } else {
        try {
            const val = JSON.parse(textarea.value || '{}');
            textarea.value = JSON.stringify(val, null, 2);
        } catch (e) {}
        renderFlowParamRows();
        textarea.style.display = 'none';
        rows.style.display = 'block';
    }
}

function renderFlowParamRows() {
    const rowsEl = document.getElementById('flowParamRows');
    if (!rowsEl) return;
    rowsEl.innerHTML = '';
    rowsEl.style.display = 'block';
    document.getElementById('editParamValues').style.display = 'none';
    flowParamJsonMode = false;

    let paramValues = {};
    try {
        paramValues = JSON.parse(document.getElementById('editParamValues').value || '{}');
    } catch (e) {
        return;
    }

    ['query', 'header', 'path', 'body', 'cookie'].forEach(type => {
        const map = paramValues[type];
        if (!map || typeof map !== 'object') return;
        Object.entries(map).forEach(([k, v]) => {
            if (typeof v === 'object' && v !== null) return;
            addFlowParamRow(type, k, String(v));
        });
    });
}

function addFlowParamRow(type = 'query', name = '', value = '') {
    const rowsEl = document.getElementById('flowParamRows');
    if (!rowsEl) return;
    const typeColors = {
        query: '#1890ff',
        header: '#722ed1',
        path: '#fa8c16',
        body: '#52c41a',
        cookie: '#13c2c2'
    };
    const row = document.createElement('div');
    row.className = 'flow-param-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center';
    row.innerHTML = `
        <select class="flow-param-type" style="width:80px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0;color:${typeColors[type] || '#333'};font-weight:600">
            <option value="query" ${type === 'query' ? 'selected' : ''}>Query</option>
            <option value="header" ${type === 'header' ? 'selected' : ''}>Header</option>
            <option value="path" ${type === 'path' ? 'selected' : ''}>Path</option>
            <option value="body" ${type === 'body' ? 'selected' : ''}>Body</option>
            <option value="cookie" ${type === 'cookie' ? 'selected' : ''}>Cookie</option>
        </select>
        <input type="text" class="flow-param-name" placeholder="参数名" value="${escapeHtml(name)}"
               style="flex:1;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <input type="text" class="flow-param-value" placeholder="值" value="${escapeHtml(value)}"
               ondragover="event.preventDefault();this.style.borderColor='#1890ff'" ondragleave="this.style.borderColor='#d9d9d9'"
               ondrop="handleVarDropToParamValue(event,this)"
               style="flex:2;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <button type="button" class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:2px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    rowsEl.appendChild(row);
}

function collectFlowParamValues() {
    const rowsEl = document.getElementById('flowParamRows');
    const textarea = document.getElementById('editParamValues');
    if (!rowsEl || !textarea) return;
    if (flowParamJsonMode) return;

    const result = {};
    rowsEl.querySelectorAll('.flow-param-row').forEach(row => {
        const type = row.querySelector('.flow-param-type').value;
        const name = row.querySelector('.flow-param-name').value.trim();
        const value = row.querySelector('.flow-param-value').value.trim();
        if (name) {
            if (!result[type]) result[type] = {};
            result[type][name] = value;
        }
    });

    // 保留 body 中的嵌套对象（如果 JSON 模式下手动输入了复杂 body）
    try {
        const prev = JSON.parse(textarea.value || '{}');
        if (prev.body && typeof prev.body === 'object') {
            const simpleBodyKeys = result.body ? Object.keys(result.body) : [];
            // 如果之前有复杂 body 且当前行模式没有覆盖，保留
            Object.entries(prev.body).forEach(([k, v]) => {
                if (typeof v === 'object' && v !== null && !simpleBodyKeys.includes(k)) {
                    if (!result.body) result.body = {};
                    result.body[k] = v;
                }
            });
        }
    } catch (e) {}

    textarea.value = JSON.stringify(result, null, 2);
}

// ========== 断言表格 ==========

function renderAssertionRows() {
    const rowsEl = document.getElementById('assertionRows');
    if (!rowsEl) return;
    rowsEl.innerHTML = '';
    let assertions = [];
    try {
        assertions = JSON.parse(document.getElementById('editAssertions').value || '[]');
    } catch (e) {
        return;
    }
    if (!Array.isArray(assertions)) return;
    assertions.forEach(a => addAssertionRow(a.type || 'statusCode', a.source || 'response', a.field || '', a.expect != null ? String(a.expect) : ''));
}

function addAssertionRow(type = 'statusCode', source = 'response', field = '', expect = '') {
    const rowsEl = document.getElementById('assertionRows');
    if (!rowsEl) return;
    const row = document.createElement('div');
    row.className = 'assertion-table-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center';
    row.innerHTML = `
        <select class="assertion-type" onchange="onAssertionTypeChange(this)" style="width:100px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0">
            <option value="statusCode" ${type === 'statusCode' ? 'selected' : ''}>状态码</option>
            <option value="fieldEquals" ${type === 'fieldEquals' ? 'selected' : ''}>字段等于</option>
            <option value="fieldContains" ${type === 'fieldContains' ? 'selected' : ''}>字段包含</option>
            <option value="fieldExists" ${type === 'fieldExists' ? 'selected' : ''}>字段存在</option>
            <option value="fieldType" ${type === 'fieldType' ? 'selected' : ''}>字段类型</option>
        </select>
        <select class="assertion-source" style="width:80px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0;${type === 'statusCode' ? 'display:none' : ''}">
            <option value="response" ${source === 'response' ? 'selected' : ''}>响应</option>
            <option value="db" ${source === 'db' ? 'selected' : ''}>DB</option>
            <option value="header" ${source === 'header' ? 'selected' : ''}>Header</option>
            <option value="query" ${source === 'query' ? 'selected' : ''}>Query</option>
            <option value="body" ${source === 'body' ? 'selected' : ''}>Body</option>
        </select>
        <input type="text" class="assertion-field" placeholder="字段路径" value="${escapeHtml(field)}"
               style="flex:1;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace;${type === 'statusCode' ? 'display:none' : ''}">
        <input type="text" class="assertion-expect" placeholder="期望值" value="${escapeHtml(expect)}"
               style="flex:1;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <button type="button" class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:2px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    rowsEl.appendChild(row);
}

function onAssertionTypeChange(sel) {
    const row = sel.parentElement;
    const isStatusCode = sel.value === 'statusCode';
    row.querySelector('.assertion-source').style.display = isStatusCode ? 'none' : '';
    row.querySelector('.assertion-field').style.display = isStatusCode ? 'none' : '';
}

function collectAssertionRows() {
    const rowsEl = document.getElementById('assertionRows');
    const textarea = document.getElementById('editAssertions');
    if (!rowsEl || !textarea) return;
    const assertions = [];
    rowsEl.querySelectorAll('.assertion-table-row').forEach(row => {
        const type = row.querySelector('.assertion-type').value;
        const source = row.querySelector('.assertion-source').value;
        const field = row.querySelector('.assertion-field').value.trim();
        const expectStr = row.querySelector('.assertion-expect').value.trim();
        if (!expectStr && type !== 'fieldExists') return;
        const a = {
            type
        };
        if (type === 'statusCode') {
            a.expect = parseInt(expectStr) || 200;
        } else {
            a.source = source;
            a.field = field;
            if (type === 'fieldType') a.expect = expectStr;
            else a.expect = expectStr;
        }
        assertions.push(a);
    });
    textarea.value = assertions.length > 0 ? JSON.stringify(assertions) : '';
}

// ========== 变量提取表格 ==========

function renderVarExtractRows() {
    const rowsEl = document.getElementById('varExtractRows');
    if (!rowsEl) return;
    rowsEl.innerHTML = '';
    let extract = {};
    try {
        extract = JSON.parse(document.getElementById('editVarExtract').value || '{}');
    } catch (e) {
        return;
    }
    Object.entries(extract).forEach(([varName, path]) => {
        const pathStr = String(path);
        let source = 'response';
        let field = pathStr;
        if (pathStr.startsWith('header.')) {
            source = 'header';
            field = pathStr.substring(7);
        } else if (pathStr.startsWith('query.')) {
            source = 'query';
            field = pathStr.substring(6);
        } else if (pathStr.startsWith('body.')) {
            source = 'body';
            field = pathStr.substring(5);
        }
        addVarExtractRow(varName, source, field);
    });
}

function addVarExtractRow(varName = '', source = 'response', field = '') {
    const rowsEl = document.getElementById('varExtractRows');
    if (!rowsEl) return;
    const row = document.createElement('div');
    row.className = 'var-extract-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center';
    row.innerHTML = `
        <input type="text" class="ve-varname" placeholder="变量名" value="${escapeHtml(varName)}"
               style="width:100px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace;flex-shrink:0">
        <span style="font-size:11px;color:#999;flex-shrink:0">←</span>
        <select class="ve-source" style="width:80px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0">
            <option value="response" ${source === 'response' ? 'selected' : ''}>响应</option>
            <option value="header" ${source === 'header' ? 'selected' : ''}>Header</option>
            <option value="query" ${source === 'query' ? 'selected' : ''}>Query</option>
            <option value="body" ${source === 'body' ? 'selected' : ''}>Body</option>
        </select>
        <input type="text" class="ve-field" placeholder="字段路径 (如 data.user.id)" value="${escapeHtml(field)}"
               style="flex:1;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <button type="button" class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:2px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    rowsEl.appendChild(row);
}

function collectVarExtractRows() {
    const rowsEl = document.getElementById('varExtractRows');
    const textarea = document.getElementById('editVarExtract');
    if (!rowsEl || !textarea) return;
    const result = {};
    rowsEl.querySelectorAll('.var-extract-row').forEach(row => {
        const varName = row.querySelector('.ve-varname').value.trim();
        const source = row.querySelector('.ve-source').value;
        const field = row.querySelector('.ve-field').value.trim();
        if (!varName) return;
        if (source === 'response') result[varName] = field;
        else result[varName] = source + '.' + field;
    });
    textarea.value = Object.keys(result).length > 0 ? JSON.stringify(result) : '';
}

// ========== 变量映射表格 ==========

function renderVarMappingRows() {
    const rowsEl = document.getElementById('varMappingRows');
    if (!rowsEl) return;
    rowsEl.innerHTML = '';
    let mapping = {};
    try {
        mapping = JSON.parse(document.getElementById('editVarMapping').value || '{}');
    } catch (e) {
        return;
    }
    Object.entries(mapping).forEach(([targetPath, varName]) => {
        let targetType = 'body';
        let targetField = targetPath;
        if (targetPath.startsWith('query.')) {
            targetType = 'query';
            targetField = targetPath.substring(6);
        } else if (targetPath.startsWith('header.')) {
            targetType = 'header';
            targetField = targetPath.substring(7);
        } else if (targetPath.startsWith('body.')) {
            targetType = 'body';
            targetField = targetPath.substring(5);
        }
        addVarMappingRow(targetType, targetField, String(varName));
    });
}

function addVarMappingRow(targetType = 'body', targetField = '', varName = '') {
    const rowsEl = document.getElementById('varMappingRows');
    if (!rowsEl) return;
    const row = document.createElement('div');
    row.className = 'var-mapping-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center';
    row.innerHTML = `
        <select class="vm-target-type" style="width:80px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0">
            <option value="query" ${targetType === 'query' ? 'selected' : ''}>Query</option>
            <option value="header" ${targetType === 'header' ? 'selected' : ''}>Header</option>
            <option value="body" ${targetType === 'body' ? 'selected' : ''}>Body</option>
        </select>
        <input type="text" class="vm-target-field" placeholder="目标参数名" value="${escapeHtml(targetField)}"
               style="flex:1;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <span style="font-size:11px;color:#999;flex-shrink:0">←</span>
        <input type="text" class="vm-var-name" placeholder="变量名 (可拖拽)" value="${escapeHtml(varName)}"
               style="flex:1;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace;color:#1890ff"
               ondragover="event.preventDefault();this.style.borderColor='#1890ff'" ondragleave="this.style.borderColor='#d9d9d9'"
               ondrop="handleVarDropOnInput(event,this)">
        <button type="button" class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:2px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    rowsEl.appendChild(row);
}

function collectVarMappingRows() {
    const rowsEl = document.getElementById('varMappingRows');
    const textarea = document.getElementById('editVarMapping');
    if (!rowsEl || !textarea) return;
    const result = {};
    rowsEl.querySelectorAll('.var-mapping-row').forEach(row => {
        const targetType = row.querySelector('.vm-target-type').value;
        const targetField = row.querySelector('.vm-target-field').value.trim();
        const varName = row.querySelector('.vm-var-name').value.trim();
        if (!targetField || !varName) return;
        result[targetType + '.' + targetField] = varName;
    });
    textarea.value = Object.keys(result).length > 0 ? JSON.stringify(result) : '';
}

function renderVarComputeRows() {
    const rowsEl = document.getElementById('varComputeRows');
    const textarea = document.getElementById('editVarCompute');
    if (!rowsEl || !textarea) return;
    rowsEl.innerHTML = '';
    let items = [];
    try {
        items = JSON.parse(textarea.value || '[]');
    } catch (e) {
        items = [];
    }
    items.forEach((item) => {
        addVarComputeRow(item.varName || '', item.scriptId || '', item.trigger || 'beforeRequest', item.enabled !== false);
    });
}

function getVarComputeScriptOptions(selectedId = '') {
    const normalizedSelected = String(selectedId || '');
    let html = '<option value="">选择变量脚本</option>';
    (flowVariableScripts || []).forEach((item) => {
        const value = String(item.id);
        html += `<option value="${value}" ${normalizedSelected === value ? 'selected' : ''}>${escapeHtml(item.name || ('脚本 #' + value))}</option>`;
    });
    if (normalizedSelected && !(flowVariableScripts || []).some((item) => String(item.id) === normalizedSelected)) {
        html += `<option value="${escapeHtml(normalizedSelected)}" selected>脚本 #${escapeHtml(normalizedSelected)}（未找到或未编译）</option>`;
    }
    return html;
}

function addVarComputeRow(varName = '', scriptId = '', trigger = 'beforeRequest', enabled = true) {
    const rowsEl = document.getElementById('varComputeRows');
    if (!rowsEl) return;
    const row = document.createElement('div');
    row.className = 'var-compute-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center';
    row.innerHTML = `
        <label style="display:flex;align-items:center;gap:4px;font-size:12px;flex-shrink:0">
            <input type="checkbox" class="vc-enabled" ${enabled ? 'checked' : ''}>
            实时
        </label>
        <select class="vc-trigger" style="width:96px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0">
            <option value="beforeRequest" ${trigger === 'beforeRequest' ? 'selected' : ''}>请求前</option>
            <option value="afterResponse" ${trigger === 'afterResponse' ? 'selected' : ''}>响应后</option>
        </select>
        <input type="text" class="vc-var-name" placeholder="变量名，可留空返回对象" value="${escapeHtml(varName)}"
               style="width:160px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <input type="number" class="vc-script-id" placeholder="脚本ID" value="${escapeHtml(scriptId)}"
               style="width:100px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
        <button type="button" class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:2px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    rowsEl.appendChild(row);
}

function collectVarComputeRows() {
    const rowsEl = document.getElementById('varComputeRows');
    const textarea = document.getElementById('editVarCompute');
    if (!rowsEl || !textarea) return;
    const result = [];
    rowsEl.querySelectorAll('.var-compute-row').forEach((row) => {
        const scriptId = parseInt(row.querySelector('.vc-script-id').value) || 0;
        if (!scriptId) return;
        result.push({
            enabled: !!row.querySelector('.vc-enabled').checked,
            trigger: row.querySelector('.vc-trigger').value || 'beforeRequest',
            varName: row.querySelector('.vc-var-name').value.trim(),
            scriptId: scriptId
        });
    });
    textarea.value = result.length > 0 ? JSON.stringify(result) : '';
}

function addVarComputeRow(varName = '', scriptId = '', trigger = 'beforeRequest', enabled = true) {
    const rowsEl = document.getElementById('varComputeRows');
    if (!rowsEl) return;
    const row = document.createElement('div');
    row.className = 'var-compute-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center;flex-wrap:wrap';
    row.innerHTML = `
        <label style="display:flex;align-items:center;gap:4px;font-size:12px;flex-shrink:0">
            <input type="checkbox" class="vc-enabled" ${enabled ? 'checked' : ''}>
            实时
        </label>
        <select class="vc-trigger" style="width:96px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0">
            <option value="beforeRequest" ${trigger === 'beforeRequest' ? 'selected' : ''}>请求前</option>
            <option value="afterResponse" ${trigger === 'afterResponse' ? 'selected' : ''}>响应后</option>
        </select>
        <input type="text" class="vc-var-name" placeholder="变量名，可留空返回对象" value="${escapeHtml(varName)}"
               style="width:160px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace">
        <select class="vc-script-id" style="min-width:220px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
            ${getVarComputeScriptOptions(scriptId)}
        </select>
        <button type="button" class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:2px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    rowsEl.appendChild(row);
}

function handleVarDrop(event) {
    event.preventDefault();
    const varName = event.dataTransfer.getData('text/plain');
    if (!varName) return;
    addVarMappingRow('body', '', varName);
}

function handleVarDropOnInput(event, input) {
    event.preventDefault();
    event.stopPropagation();
    const varName = event.dataTransfer.getData('text/plain');
    if (varName) input.value = varName;
    input.style.borderColor = '#d9d9d9';
}

function handleVarDropToSelect(event, selectEl) {
    event.preventDefault();
    event.stopPropagation();
    const varName = event.dataTransfer.getData('text/plain');
    if (!varName || !selectEl) return;
    const options = Array.from(selectEl.options || []);
    const matched = options.find((option) => option.value === varName);
    if (matched) {
        selectEl.value = matched.value;
        return;
    }
    const temp = document.createElement('option');
    temp.value = varName;
    temp.textContent = `${varName}（当前变量池未找到）`;
    temp.selected = true;
    selectEl.appendChild(temp);
}

function handleVarDropToParamValue(event, input) {
    event.preventDefault();
    event.stopPropagation();
    const varName = event.dataTransfer.getData('text/plain');
    if (varName) input.value = toFlowVarPlaceholder(varName);
    input.style.borderColor = '#d9d9d9';
}

function updateAvailableVarsHint() {
    const hintEl = document.getElementById('varPoolHint');
    const listEl = document.getElementById('availableVarsList');
    if (!hintEl || !listEl) return;

    const vars = Object.keys(flowVarPool);
    const currentNode = findNode(editingNodeKey);
    const scopeName = getNodeVariableGroup(currentNode);
    hintEl.style.display = vars.length > 0 ? 'block' : 'none';
    if (!vars.length) {
        listEl.innerHTML = '';
        return;
    }

    const grouped = new Map();
    vars.forEach((name) => {
        const info = flowVarPool[name] || {};
        const groupKey = normalizeFlowVarGroupName(info.varGroup || info.scopeAlias || '');
        if (!grouped.has(groupKey)) grouped.set(groupKey, []);
        grouped.get(groupKey).push(name);
    });

    const orderedKeys = Array.from(grouped.keys()).sort((a, b) => {
        const aRank = a === scopeName ? 0 : a === '' ? 1 : 2;
        const bRank = b === scopeName ? 0 : b === '' ? 1 : 2;
        if (aRank !== bRank) return aRank - bRank;
        return a.localeCompare(b, 'zh-Hans-CN');
    });

    listEl.innerHTML = orderedKeys.map((groupKey) => {
        const items = (grouped.get(groupKey) || []).sort((a, b) => {
            const left = getFlowVarDisplayName(a, scopeName);
            const right = getFlowVarDisplayName(b, scopeName);
            return left.localeCompare(right, 'zh-Hans-CN');
        });
        const boxStyle = groupKey === scopeName
            ? 'background:#fffdf5;border:1px solid #ffd591'
            : 'background:#fff;border:1px solid #e5e7eb';
        const title = groupKey || '全局变量';
        return `
            <div style="margin-top:6px;padding:6px 8px;border-radius:6px;${boxStyle}">
                <div style="margin-bottom:4px;font-size:11px;font-weight:600;color:#8c6d1f">${escapeHtml(title)}</div>
                ${items.map((v) => {
                    const displayNameRaw = getFlowVarDisplayName(v, scopeName);
                    const dragNameRaw = scopeName && displayNameRaw !== v ? displayNameRaw : v;
                    const tipRaw = displayNameRaw === v ? v : `${displayNameRaw} (${v})`;
                    return `<span title="${escapeHtml(tipRaw)}" draggable="true" data-var-name="${escapeHtml(dragNameRaw)}" ondragstart="event.dataTransfer.setData('text/plain', this.dataset.varName)" style="display:inline-block;background:#e6f7ff;border:1px solid #91d5ff;border-radius:3px;padding:2px 6px;margin:2px;font-size:11px;color:#0050b1;cursor:grab">${escapeHtml(displayNameRaw)}</span>`;
                }).join('')}
            </div>
        `;
    }).join('');
}

async function loadSignAlgoOptions(selectedId) {
    const sel = document.getElementById('signAlgoSelect');
    if (!sel) return;
    try {
        const algos = await api('GET', '/sign-algorithms') || [];
        let html = '<option value="">-- 不签名 --</option>';
        (algos || []).forEach(a => {
            if (a.status === 'compiled') {
                html += `<option value="${a.id}" ${selectedId && selectedId == a.id ? 'selected' : ''}>${escapeHtml(a.name)} (自定义)</option>`;
            }
        });
        // 内置算法
        html += '<optgroup label="── 内置算法 ──">';
        html += '<option value="__HMAC-MD5__">HMAC-MD5</option>';
        html += '<option value="__HMAC-SHA1__">HMAC-SHA1</option>';
        html += '<option value="__HMAC-SHA256__">HMAC-SHA256</option>';
        html += '<option value="__MD5__">MD5</option>';
        html += '<option value="__SHA1__">SHA1</option>';
        html += '<option value="__SHA256__">SHA256</option>';
        html += '</optgroup>';
        sel.innerHTML = html;
        if (selectedId) sel.value = String(selectedId);
    } catch (e) {}
}

function insertVarMapping(varName) {
    const mappingEl = document.getElementById('editVarMapping');
    if (!mappingEl) return;
    try {
        const obj = JSON.parse(mappingEl.value || '{}');
        obj['body.' + varName] = varName;
        mappingEl.value = JSON.stringify(obj, null, 2);
    } catch (e) {}
}

async function saveApiSignConfig(node) {
    if (!node.config.apiId) return;
    try {
        const apiData = flowApis.find(a => a.id == node.config.apiId);
        if (!apiData || !apiData.apiIdentityId) return;
        await api('PUT', `/api-identities/${apiData.apiIdentityId}`, {
            signEnabled: node.config.signEnabled,
            signAlgorithmId: node.config.signAlgorithmID,
            signParams: node.config.signParams,
            signHeaderName: node.config.signHeaderName,
            signSort: node.config.signSort
        });
    } catch (e) {
        console.warn('[sign] 保存接口签名配置失败:', e);
    }
}

async function saveNodeConfig() {
    const node = findNode(editingNodeKey);
    if (!node) return;

    if (node.type === 'root') {
        node.config.testUserId = parseInt(document.getElementById('editTestUserSelect').value) || 0;
        const user = flowTestUsers.find(u => u.id == node.config.testUserId);
        node.config.userName = user ? user.name : '';
        node.config.varGroup = normalizeFlowVarGroupName(document.getElementById('editVarGroup')?.value || '');
        if (!isValidFlowVarGroupName(node.config.varGroup)) {
            toast('变量分组格式不正确，只支持中文、字母、数字、下划线和短横线', false);
            return;
        }
        node.config.condition = collectFlowConditionFromEditor();
    } else if (isDbFlowNode(node)) {
        const dbConnectionId = parseInt(document.getElementById('editDbConnectionId')?.value, 10) || 0;
        if (!dbConnectionId) {
            toast('请选择 DB 连接', false);
            return;
        }
        const selectedConn = flowDbConnections.find((item) => item.id == dbConnectionId);
        const cfg = {
            dbConnectionId,
            dbConnectionName: selectedConn ? String(selectedConn.name || '').trim() : '',
            timeoutMs: parseInt(document.getElementById('editDbTimeoutMs')?.value, 10) || 5000
        };
        if (node.type === 'mysql') {
            cfg.sql = document.getElementById('editDbSql')?.value.trim() || '';
            cfg.params = collectMysqlParamsFromEditor();
            if (!Array.isArray(cfg.params)) {
                return;
            }
            const paramCheck = validateMysqlSqlParams(cfg.sql, cfg.params);
            if (!paramCheck.valid) {
                toast(paramCheck.message, false);
                return;
            }
        } else {
            cfg.key = document.getElementById('editRedisKey')?.value.trim() || '';
            const redisPayload = collectRedisOperationPayload();
            cfg.redisCollectionType = redisPayload.redisCollectionType;
            cfg.redisOperation = redisPayload.redisOperation;
            cfg.redisInputs = redisPayload.redisInputs;
            cfg.command = redisPayload.command;
            cfg.args = redisPayload.args;
            if (!cfg.key) {
                toast('Redis Key 不能为空', false);
                return;
            }
            if (cfg.command === 'ZADD' && cfg.args.length === 0) {
                toast('ZADD 需要填写成员和分数，格式为：member score', false);
                return;
            }
            if (!Array.isArray(cfg.args)) {
                toast('Redis 参数格式无效', false);
                return;
            }
        }
        node.config.description = document.getElementById('editDesc')?.value.trim() || '';
        node.config.varGroup = normalizeFlowVarGroupName(document.getElementById('editVarGroup')?.value || '');
        if (!isValidFlowVarGroupName(node.config.varGroup)) {
            toast('变量分组格式不正确，只支持中文、字母、数字、下划线和短横线', false);
            return;
        }
        node.config.paramValues = JSON.stringify(cfg, null, 2);
        collectAssertionRows();
        node.config.assertions = document.getElementById('editAssertions')?.value.trim() || '';
        collectVarExtractRows();
        node.config.varExtract = document.getElementById('editVarExtract')?.value.trim() || '';
        collectVarMappingRows();
        node.config.varMapping = document.getElementById('editVarMapping')?.value.trim() || '';
        collectFlowSchedulingFromEditor(node);
        node.config.condition = collectFlowConditionFromEditor();
    } else {
        const nodeServiceId = normalizeFlowServiceId(document.getElementById('editNodeServiceSelect')?.value) || normalizeFlowServiceId(flowServiceId);
        node.config.serviceId = nodeServiceId;
        useFlowServiceContext(nodeServiceId);
        node.config.apiId = parseInt(document.getElementById('editApiSelect').value) || null;
        const api = getFlowApisForService(nodeServiceId).find(a => a.id == node.config.apiId);
        node.config.apiUrl = api ? api.url : '';
        node.config.httpMethod = api ? flowFirstHttpMethod(api.httpMethod) : '';
        node.config.description = document.getElementById('editDesc').value.trim();
        collectFlowParamValues();
        node.config.paramValues = document.getElementById('editParamValues').value;
        collectAssertionRows();
        node.config.assertions = document.getElementById('editAssertions').value.trim();
        node.config.testUserId = parseInt(document.getElementById('editApiTestUserSelect').value) || 0;
        const scopedUser = getFlowTestUsersForService(nodeServiceId).find((u) => u.id == node.config.testUserId);
        node.config.userName = scopedUser ? scopedUser.name : '';
        node.config.userAlias = normalizeFlowUserAlias(document.getElementById('editApiUserAlias') ? document.getElementById('editApiUserAlias').value : '');
        node.config.varGroup = normalizeFlowVarGroupName(document.getElementById('editVarGroup')?.value || '');
        if (node.config.testUserId > 0 && !node.config.userAlias && !node.config.varGroup) {
            toast('覆盖测试用户时请填写变量归属标识或变量分组', false);
            return;
        }
        if (!isValidFlowUserAlias(node.config.userAlias)) {
            toast('变量归属标识格式不正确，请使用字母开头的英文标识', false);
            return;
        }
        if (!isValidFlowVarGroupName(node.config.varGroup)) {
            toast('变量分组格式不正确，只支持中文、字母、数字、下划线和短横线', false);
            return;
        }
        collectVarExtractRows();
        node.config.varExtract = document.getElementById('editVarExtract').value.trim();
        const autoVarOutputEl = document.getElementById('editAutoVarOutput');
        node.config.autoVarOutput = !!(autoVarOutputEl && autoVarOutputEl.checked);
        collectVarMappingRows();
        node.config.varMapping = document.getElementById('editVarMapping').value.trim();
        const varComputeEl = document.getElementById('editVarCompute');
        if (varComputeEl) {
            collectVarComputeRows();
            node.config.varCompute = varComputeEl.value.trim();
        } else {
            node.config.varCompute = '';
        }

        // 条件配置
        collectFlowSchedulingFromEditor(node);
        node.config.condition = collectFlowConditionFromEditor();
    }

    // 签名配置 - 从 ApiIdentity 读取最新状态
    if (node.type === 'api') {
        const apiData = getFlowApisForNode(node).find(a => a.id == node.config.apiId);
        if (apiData) {
            node.config.signEnabled = apiData.signEnabled || false;
            node.config.signAlgorithmID = apiData.signAlgorithmId || null;
            node.config.signParams = apiData.signParams || '';
            node.config.signHeaderName = apiData.signHeaderName || '';
            node.config.signSort = apiData.signSort || false;
        }
    }

    closeNodeModal();
    renderFlow();
    let autoSaved = false;
    try {
        await saveFlow({
            autoSave: true,
            showToast: false
        });
        autoSaved = true;
    } catch (e) {
        console.warn('[flow] 自动保存失败:', e);
    }
    toast(autoSaved ? '配置已保存，测试流已自动保存' : '配置已保存（自动保存失败，请稍后重试）', autoSaved);
}

function closeNodeModal() {
    document.getElementById('nodeEditModal').style.display = 'none';
    editingNodeKey = null;
}

function ensureEdgeConditionModal() {
    if (document.getElementById('edgeConditionModal')) return;
    const div = document.createElement('div');
    div.id = 'edgeConditionModal';
    div.className = 'modal';
    div.style.cssText = 'display:none;z-index:2100';
    div.innerHTML = `
        <div class="modal-content" style="max-width:560px">
            <div class="modal-header">
                <span class="modal-title" id="edgeConditionTitle">配置连线条件</span>
                <span class="modal-close" onclick="closeEdgeConditionModal()">&times;</span>
            </div>
            <div class="modal-body" id="edgeConditionBody"></div>
            <div class="modal-footer" style="justify-content:space-between">
                <button class="btn-danger" onclick="deleteEditingEdge()">删除连线</button>
                <div style="display:flex;gap:8px">
                    <button class="btn-primary" onclick="saveEdgeConditionConfig()">保存配置</button>
                    <button class="btn-default" onclick="closeEdgeConditionModal()">取消</button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(div);
}

function openEdgeConditionEditor(fromKey, toKey, edgeType = '') {
    const edge = findEdge(fromKey, toKey, edgeType);
    if (!edge) return;
    ensureEdgeConditionModal();
    editingEdgeKey = buildFlowEdgeKey(fromKey, toKey, edge.edgeType);
    const fromNode = findNode(fromKey);
    const toNode = findNode(toKey);
    const condition = normalizeFlowEdgeCondition(edge.condition);
    const state = getFlowEdgeState(edge);

    document.getElementById('edgeConditionTitle').textContent = `连线条件: ${fromKey} -> ${toKey} (${edge.edgeType})`;
    document.getElementById('edgeConditionBody').innerHTML = `
        <div style="font-size:12px;color:#64748b;margin-bottom:12px">
            上游: ${escapeHtml(getFlowNodeDetailTitle(fromNode || { type: 'api', config: {} }))}<br>
            下游: ${escapeHtml(getFlowNodeDetailTitle(toNode || { type: 'api', config: {} }))}
        </div>
        <div style="margin-bottom:14px;padding:10px 12px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12px;color:${state.color}">
            当前状态: ${escapeHtml(state.label)}<br>
            ${escapeHtml(state.reason)}
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:#334155;margin-bottom:12px">
            <input type="checkbox" id="edgeCondEnabled" ${condition.enabled ? 'checked' : ''}>
            <span>启用这条连线</span>
        </label>
        <div style="margin-bottom:12px">
            <div style="font-size:12px;color:#64748b;margin-bottom:4px">DFS 执行权重</div>
            <input type="number" id="edgeWeight" min="0" value="${normalizeFlowEdgeWeightValue(edge.weight)}"
                   style="width:160px;padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
            <span style="font-size:12px;color:#94a3b8;margin-left:8px">数值越小越先执行</span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <input type="text" id="edgeCondField" placeholder="变量名（可选）" value="${escapeHtml(condition.field)}"
                   style="flex:1;min-width:120px;padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
            <select id="edgeCondOp" style="padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
                <option value="==" ${condition.op === '==' ? 'selected' : ''}>==</option>
                <option value="!=" ${condition.op === '!=' ? 'selected' : ''}>!=</option>
                <option value="contains" ${condition.op === 'contains' ? 'selected' : ''}>contains</option>
                <option value="exists" ${condition.op === 'exists' ? 'selected' : ''}>exists</option>
            </select>
            <input type="text" id="edgeCondValue" placeholder="期望值" value="${escapeHtml(condition.value)}"
                   style="flex:1;min-width:120px;padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
        </div>
        <div style="margin-top:10px;font-size:12px;color:#94a3b8">
            点击箭头可以直接启用或关闭连线；鼠标悬浮时点击“编”可以设置变量条件。未执行前启用连线显示白色，关闭显示灰色；执行后灰色表示忽略，红色表示条件不允许，绿色表示条件允许。
        </div>
    `;
    document.getElementById('edgeConditionModal').style.display = 'flex';
}

function closeEdgeConditionModal() {
    const modal = document.getElementById('edgeConditionModal');
    if (modal) modal.style.display = 'none';
    editingEdgeKey = null;
}

async function saveEdgeConditionConfig() {
    if (!editingEdgeKey) return;
    const [fromKey, toKey, edgeType] = editingEdgeKey.split('__');
    const edge = findEdge(fromKey, toKey, edgeType);
    if (!edge) return;
    edge.condition = normalizeFlowEdgeCondition({
        enabled: !!document.getElementById('edgeCondEnabled')?.checked,
        field: document.getElementById('edgeCondField')?.value.trim() || '',
        op: document.getElementById('edgeCondOp')?.value || '==',
        value: document.getElementById('edgeCondValue')?.value.trim() || ''
    });
    edge.weight = normalizeFlowEdgeWeightValue(document.getElementById('edgeWeight')?.value);
    closeEdgeConditionModal();
    renderFlow();
    try {
        await saveFlow({
            autoSave: true,
            showToast: false
        });
        toast('连线条件已保存', true);
    } catch (err) {
        toast('连线条件已保存到页面，但自动保存失败', false);
    }
}

async function toggleEdgeEnabled(fromKey, toKey, edgeType = '') {
    const edge = findEdge(fromKey, toKey, edgeType);
    if (!edge) return;
    const nextCondition = normalizeFlowEdgeCondition(edge.condition);
    nextCondition.enabled = !nextCondition.enabled;
    edge.condition = nextCondition;
    renderFlow();
    try {
        await saveFlow({
            autoSave: true,
            showToast: false
        });
        toast(nextCondition.enabled ? '连线已启用' : '连线已关闭', true, 1600);
    } catch (err) {
        toast(nextCondition.enabled ? '连线已启用，但自动保存失败' : '连线已关闭，但自动保存失败', false);
    }
}

async function deleteEditingEdge() {
    if (!editingEdgeKey) return;
    const [fromKey, toKey, edgeType] = editingEdgeKey.split('__');
    if (!confirm('确认删除这条连线？')) return;
    flowEdges = flowEdges.filter((edge) => !(edge.fromKey === fromKey && edge.toKey === toKey && edge.edgeType === edgeType));
    closeEdgeConditionModal();
    renderFlow();
    try {
        await saveFlow({
            autoSave: true,
            showToast: false
        });
        toast('连线已删除', true);
    } catch (err) {
        toast('连线已删除，但自动保存失败', false);
    }
}

// ========== 变量池 ==========

function toggleVarPool() {
    const panel = document.getElementById('varPoolPanel');
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

function updateVarPoolUI() {
    document.getElementById('varPoolCount').textContent = Object.keys(flowVarPool).length;
    const groupsEl = document.getElementById('varPoolGroups');
    if (!groupsEl) return;

    const grouped = new Map();
    Object.entries(flowVarPool).forEach(([name, info]) => {
        const alias = normalizeFlowVarGroupName(info && (info.varGroup || info.scopeAlias) ? (info.varGroup || info.scopeAlias) : '');
        const groupKey = alias || '__global__';
        if (!grouped.has(groupKey)) grouped.set(groupKey, []);
        grouped.get(groupKey).push([name, info]);
    });

    const orderedKeys = Array.from(grouped.keys()).sort((a, b) => {
        if (a === '__global__') return -1;
        if (b === '__global__') return 1;
        return a.localeCompare(b, 'zh-Hans-CN');
    });

    const html = orderedKeys.map((groupKey) => {
        const items = (grouped.get(groupKey) || []).sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'));
        const isGlobal = groupKey === '__global__';
        const color = isGlobal ? FLOW_DEFAULT_LINE_COLOR : getFlowAliasColor(groupKey);
        const title = isGlobal ? '全局变量' : `变量组: ${groupKey}`;
        const desc = isGlobal ? '所有节点都可直接引用，例如 ${token}' : '组内可直接写 ${token}，跨组引用写 ${' + groupKey + '.token}';
        return `
            <div class="var-pool-group">
                <div class="var-pool-group-title">
                    <span class="var-pool-group-badge">
                        <span class="var-pool-group-dot" style="background:${color}"></span>
                        <strong style="color:#334155">${escapeHtml(title)}</strong>
                    </span>
                    <span>${items.length} 项</span>
                </div>
                <div style="font-size:10px;color:#94a3b8;margin-bottom:6px">${escapeHtml(desc)}</div>
                ${items.map(([name, info]) => renderVarPoolItem(name, info)).join('')}
            </div>
        `;
    }).join('');

    groupsEl.innerHTML = html || '<div style="color:#999;font-size:11px">暂无变量</div>';
}

function renderVarPoolItem(name, info) {
    const groupName = normalizeFlowVarGroupName(info && (info.varGroup || info.scopeAlias) ? (info.varGroup || info.scopeAlias) : '');
    const accentColor = groupName ? getFlowAliasColor(groupName) : (info.overwrittenFrom ? '#fa8c16' : '#1890ff');
    const overwriteHint = info.overwrittenFrom ? `
            <div style="margin-top:4px;padding:3px 6px;background:#fff7e6;border:1px solid #ffd591;border-radius:4px;color:#ad6800;font-size:10px;word-break:break-all">
                已覆盖: ${escapeHtml(String(info.overwrittenFrom))} = ${escapeHtml(String(info.overwrittenValue))}
            </div>` : '';
    return `
        <div style="padding:6px 8px;margin-bottom:4px;background:#fff;border:1px solid #f0f0f0;border-radius:4px;font-size:11px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <strong style="color:${accentColor}">${escapeHtml(getFlowVarDisplayName(name, groupName))}</strong>
                <span style="color:#999;font-size:10px">${escapeHtml(info.source || '')}</span>
            </div>
            ${groupName ? `<div style="color:#94a3b8;font-size:10px;margin-top:2px">${escapeHtml(name)}</div>` : ''}
            <div style="color:#666;margin-top:2px;word-break:break-all">${escapeHtml(String(info.value))}</div>
            ${overwriteHint}
        </div>
    `;
}

function clearVarPool() {
    if (!confirm('确定清空变量池？')) return;
    flowVarPool = {};
    updateVarPoolUI();
    toast('变量池已清空', true);
}

// ========== 执行测试流（DFS线路触发）==========

async function executeFlow() {
    if (flowNodes.length === 0) {
        toast('请先添加节点', false);
        return;
    }

    toast('开始执行测试流...', true);
    flowVarPool = {};
    executedNodeKeys.clear();
    flowAborted = false;

    hideFlowResultButton();
    const resultModal = document.getElementById('flowResultModal');
    if (resultModal) resultModal.style.display = 'none';

    resetAllStatus();

    const rootNodes = flowNodes
        .filter((node) => node.type === 'root')
        .sort(compareFlowNodesForExecution);

    for (const root of rootNodes) {
        const outcome = await executeRootNode(root);
        if (outcome.aborted) {
            flowAborted = true;
            break;
        }
        if (outcome.success) {
            await executeFlowDfs(root, [root.nodeKey]);
        }
        if (flowAborted) break;
    }

    if (!flowAborted) {
        markUnreachedNodesSkipped();
    }
    await persistFlowExecutionResults();
    showFlowResult();
    toast(flowAborted ? '测试流已中断，可点击右上角查看结果' : '测试流执行完成，可点击右上角查看结果', !flowAborted, 4500);
}

function resetAllStatus() {
    flowNodes.forEach(n => {
        n.status = 'pending';
        n.result = null;
        n.executionCount = 0;
        n.resultHistory = [];
    });
}

async function executeRootNode(root) {
    await ensureFlowServiceTestUsers(flowServiceId);
    const rootUsers = getFlowTestUsersForService(flowServiceId);
    const conditionResult = evaluateCondition(root.config.condition, getNodeVariableGroup(root));
    if (!conditionResult.pass) {
        markNodeSkipped(root, conditionResult.reason);
        return {
            success: false,
            aborted: false
        };
    }

    root.status = 'running';
    root.result = null;
    renderFlow();

    if (root.config.testUserId > 0) {
        const user = rootUsers.find(u => u.id == root.config.testUserId);
        if (user) {
            root.config.userName = user.name;
            await loadUserVarsToPool(user, {
                alias: getNodeVariableGroup(root),
                sourceNodeKey: root.nodeKey
            });
        }
    }

    root.status = 'success';
    root.executionCount = (root.executionCount || 0) + 1;
    executedNodeKeys.add(root.nodeKey);
    renderFlow();
    return {
        success: true,
        aborted: false
    };
}

async function executeFlowDfs(sourceNode, path) {
    if (!sourceNode || flowAborted) return;
    const edges = getOutgoingEdgesForExecution(sourceNode.nodeKey);
    for (const edge of edges) {
        if (flowAborted) return;
        const target = findNode(edge.toKey);
        if (!target) continue;

        const edgeState = getFlowEdgeState(edge);
        if (edgeState.code !== 'allowed') continue;

        if (path.includes(target.nodeKey)) {
            target.status = 'skipped';
            target.result = normalizeExecutionResult({
                skippedReason: `检测到循环路径: ${path.concat(target.nodeKey).join(' -> ')}`
            });
            executedNodeKeys.add(target.nodeKey);
            renderFlow();
            continue;
        }

        const readiness = getNodeExecutionReadiness(target, edge);
        if (!readiness.ready) {
            if (readiness.reason && target.status === 'pending') {
                target.result = normalizeExecutionResult({
                    skippedReason: readiness.reason
                });
            }
            continue;
        }

        const outcome = await executeSingleNode(target);
        if (outcome.aborted) {
            flowAborted = true;
            return;
        }
        if (outcome.success) {
            await executeFlowDfs(target, path.concat(target.nodeKey));
        }
    }
}

function getOutgoingEdgesForExecution(nodeKey) {
    return getOutgoingEdges(nodeKey).slice().sort((a, b) => {
        const weightA = normalizeFlowEdgeWeightValue(a.weight);
        const weightB = normalizeFlowEdgeWeightValue(b.weight);
        if (weightA !== weightB) return weightA - weightB;
        const edgeRankA = a.edgeType === 'child' ? 0 : 1;
        const edgeRankB = b.edgeType === 'child' ? 0 : 1;
        if (edgeRankA !== edgeRankB) return edgeRankA - edgeRankB;
        return compareFlowNodesForExecution(findNode(a.toKey), findNode(b.toKey));
    });
}

function getNodeExecutionReadiness(node) {
    if (!node || node.type === 'root') {
        return {
            ready: false,
            reason: '根节点不能被上游触发'
        };
    }
    if (getNodeExecutionMode(node) === 'oncePerFlow' && (node.executionCount || 0) > 0) {
        return {
            ready: false,
            reason: '节点配置为整条测试流只执行一次，已执行'
        };
    }
    const joinPolicy = getNodeJoinPolicy(node);
    if (joinPolicy === 'anyParent') {
        return {
            ready: true,
            reason: ''
        };
    }
    const incoming = getIncomingEdges(node.nodeKey)
        .filter((edge) => normalizeFlowEdgeCondition(edge.condition).enabled);
    for (const incomingEdge of incoming) {
        const parent = findNode(incomingEdge.fromKey);
        if (!parent || !executedNodeKeys.has(parent.nodeKey)) {
            return {
                ready: false,
                reason: '等待所有上游节点完成'
            };
        }
        if (joinPolicy === 'allSuccess' && parent.status !== 'success') {
            return {
                ready: false,
                reason: `上游节点 ${parent.nodeKey} 未成功`
            };
        }
        const state = getFlowEdgeState(incomingEdge);
        if (state.code === 'blocked') {
            continue;
        }
        if (state.code !== 'allowed' && parent.status !== 'skipped') {
            return {
                ready: false,
                reason: '等待所有上游连线条件完成'
            };
        }
    }
    return {
        ready: true,
        reason: ''
    };
}

function compareFlowNodesForExecution(a, b) {
    const indexA = a ? flowNodes.indexOf(a) : Number.MAX_SAFE_INTEGER;
    const indexB = b ? flowNodes.indexOf(b) : Number.MAX_SAFE_INTEGER;
    if (indexA !== indexB) return indexA - indexB;
    return String(a ? a.nodeKey : '').localeCompare(String(b ? b.nodeKey : ''));
}

function markUnreachedNodesSkipped() {
    flowNodes.forEach((node) => {
        if (node.type === 'root' || executedNodeKeys.has(node.nodeKey)) return;
        markNodeSkipped(node, 'DFS 未到达：没有可用线路触发该节点', false);
    });
    renderFlow();
}

function markNodeSkipped(node, reason, shouldRender = true) {
    node.status = 'skipped';
    node.result = normalizeExecutionResult({
        skippedReason: reason || '节点未执行'
    });
    executedNodeKeys.add(node.nodeKey);
    if (shouldRender) renderFlow();
}

function recordNodeExecutionResult(node, result, fallbackStatus = 'success') {
    const normalized = normalizeExecutionResult(result);
    node.executionCount = (node.executionCount || 0) + 1;
    normalized.executionIndex = node.executionCount;
    node.result = normalized;
    node.status = normalized.status || fallbackStatus;
    node.resultHistory = node.resultHistory || [];
    node.resultHistory.push(normalized);
    if (node.resultHistory.length > 20) node.resultHistory.shift();
    executedNodeKeys.add(node.nodeKey);
}

async function executeSingleNode(node) {
    if (node.type === 'root') {
        return {
            success: false,
            aborted: false
        };
    }
    if (flowAborted) {
        return {
            success: false,
            aborted: true
        };
    }

    const conditionResult = evaluateCondition(node.config.condition, getNodeVariableGroup(node));
    if (!conditionResult.pass) {
        markNodeSkipped(node, conditionResult.reason);
        return {
            success: false,
            aborted: false
        };
    }

    node.status = 'running';
    node.result = null;
    renderFlow();

    try {
        if (isDbFlowNode(node)) {
            return await executeDbNode(node);
        }
        await ensureFlowServiceApis(getFlowNodeServiceId(node));
        await ensureFlowServiceTestUsers(getFlowNodeServiceId(node));
        resolveFlowApiIdByConfig(node);
        const userContext = getNodeExecutionUserContext(node);
        if (userContext.testUserId > 0 && userContext.scoped) {
            const aliasUser = getFlowTestUsersForNode(node).find((u) => u.id == userContext.testUserId);
            if (aliasUser) {
                await loadUserVarsToPool(aliasUser, {
                    alias: getNodeVariableGroup(node),
                    sourceNodeKey: node.nodeKey
                });
            }
        }
        let paramValues = {};
        try {
            paramValues = JSON.parse(node.config.paramValues || '{}');
        } catch (e) {
            paramValues = {};
        }

        applyVarMapping(paramValues, node.config.varMapping, node);
        await runNodeVarComputes(node, 'beforeRequest', paramValues, null);
        await computeParamScriptValues(paramValues, node);
        resolveFlowParamValues(paramValues, getNodeVariableGroup(node));

        const testData = {
            apiId: node.config.apiId,
            serviceId: getFlowNodeServiceId(node),
            environment: typeof getCurrentEnvironmentName === 'function' ? getCurrentEnvironmentName() : '',
            httpMethod: getNodeHttpMethod(node),
            testUserId: userContext.testUserId,
            paramValues: JSON.stringify(paramValues),
            assertions: getMergedAssertionsJSON(node.config.assertions)
        };

        if (!testData.apiId) {
            throw new Error(`未找到已绑定接口: ${getNodeHttpMethod(node) || ''} ${node.config.apiUrl || node.nodeKey}`.trim());
        }

        const result = await executeProbeTest(testData);
        recordNodeExecutionResult(node, result.execution || result, 'success');
        renderFlow();

        await runNodeVarComputes(node, 'afterResponse', paramValues, node.result.responseData);
        if (node.config.autoVarOutput === true) {
            autoExtractResponseVars(node);
        }
        extractVars(node);
        updateVarPoolUI();

        if (node.status !== 'success') {
            toast(`⛔ 节点 ${node.nodeKey} 执行失败，测试流已中断`, false, 2000);
            return {
                success: false,
                aborted: true
            };
        }

        return {
            success: true,
            aborted: false
        };

    } catch (err) {
        recordNodeExecutionResult(node, {
            error: err.message
        }, 'failed');
        renderFlow();
        toast(`⛔ 节点 ${node.nodeKey} 异常: ${err.message}，测试流已中断`, false, 2000);
        return {
            success: false,
            aborted: true
        };
    }
}

async function executeDbNode(node) {
    const cfg = getDbNodeConfig(node);
    const conn = resolveFlowDbConnection(node.type, cfg);
    if (!conn) {
        throw new Error('DB 节点未选择连接');
    }
    applyVarMapping(cfg, node.config.varMapping, node);
    const request = {
        timeoutMs: parseInt(cfg.timeoutMs, 10) || 5000,
        assertions: parseAssertionConfig(node.config.assertions)
    };
    if (node.type === 'mysql') {
        request.sql = cfg.sql || '';
        request.params = resolveFlowParamValues(Array.isArray(cfg.params) ? cfg.params : [], getNodeVariableGroup(node));
        const paramCheck = validateMysqlSqlParams(request.sql, request.params);
        if (!paramCheck.valid) {
            throw new Error(paramCheck.message);
        }
    } else {
        request.command = resolveFlowParamValues(cfg.command || '', getNodeVariableGroup(node));
        request.key = resolveFlowParamValues(cfg.key || '', getNodeVariableGroup(node));
        request.args = resolveFlowParamValues(Array.isArray(cfg.args) ? cfg.args : [], getNodeVariableGroup(node));
    }
    const result = await api('POST', `/db-connections/${conn.id}/execute`, request);
    recordNodeExecutionResult(node, result, 'success');
    renderFlow();
    extractVars(node);
    updateVarPoolUI();
    if (node.status !== 'success') {
        toast(`⛔ DB 节点 ${node.nodeKey} 执行失败，测试流已中断`, false, 2000);
        return {
            success: false,
            aborted: true
        };
    }
    return {
        success: true,
        aborted: false
    };
}

async function refreshFlowRuntimeEnvironment() {
    if (!flowServiceId) return;
    await loadFlowDbConnections();
    if (editingNodeKey) {
        const node = findNode(editingNodeKey);
        if (node && isDbFlowNode(node)) {
            await openNodeEdit(editingNodeKey);
        }
    }
}

function parseAssertionConfig(assertionsJSON) {
    try {
        const items = JSON.parse(assertionsJSON || '[]');
        return Array.isArray(items) ? items : [];
    } catch (e) {
        return [];
    }
}

function evaluateCondition(condition, scopeName = '') {
    const normalized = normalizeFlowCondition(condition);
    if (!normalized.enabled) {
        return {
            pass: false,
            reason: '节点已被手动关闭'
        };
    }
    if (!normalized.field) {
        return {
            pass: true,
            reason: ''
        };
    }

    const resolvedField = resolveFlowVarName(normalized.field, scopeName);
    const varVal = resolvedField ? flowVarPool[resolvedField] : undefined;
    if (varVal === undefined) {
        return {
            pass: false,
            reason: `条件变量不存在: ${normalized.field}`
        };
    }

    switch (normalized.op) {
        case '==':
            return {
                pass: String(varVal.value) === String(normalized.value),
                reason: `条件不满足: ${resolvedField} == ${normalized.value}`
            };
        case '!=':
            return {
                pass: String(varVal.value) !== String(normalized.value),
                reason: `条件不满足: ${resolvedField} != ${normalized.value}`
            };
        case 'contains':
            return {
                pass: String(varVal.value).includes(String(normalized.value)),
                reason: `条件不满足: ${resolvedField} contains ${normalized.value}`
            };
        case 'exists':
            return {
                pass: varVal.value !== undefined && varVal.value !== null && varVal.value !== '',
                reason: `条件不满足: ${resolvedField} exists`
            };
        default:
            return {
                pass: true,
                reason: ''
            };
    }
}

function applyVarMapping(paramValues, varMappingStr, node) {
    if (!varMappingStr) return;
    const scopeName = getNodeVariableGroup(node);
    try {
        const mapping = JSON.parse(varMappingStr);
        Object.entries(mapping).forEach(([targetPath, varName]) => {
            const resolvedVarName = resolveFlowVarName(varName, scopeName);
            if (resolvedVarName && flowVarPool[resolvedVarName]) {
                const parts = targetPath.split('.');
                let target = paramValues;
                for (let i = 0; i < parts.length; i++) {
                    if (i === parts.length - 1) {
                        target[parts[i]] = flowVarPool[resolvedVarName].value;
                    } else {
                        if (!target[parts[i]]) target[parts[i]] = {};
                        target = target[parts[i]];
                    }
                }
            }
        });
    } catch (e) {}
}

function resolveFlowParamValues(target, scopeName = '') {
    if (target === null || target === undefined) return target;

    if (isParamVariableValue(target)) {
        const key = getParamVariableName(target);
        const info = getFlowVarInfo(key, scopeName);
        if (!key || !info) return '';
        const value = info.value;
        return value === null || value === undefined ? '' : String(value);
    }

    if (typeof target === 'string') {
        return target.replace(/\$\{([^}]+)\}/g, (match, varName) => {
            const key = String(varName || '').trim();
            if (!key) return match;
            const info = getFlowVarInfo(key, scopeName);
            if (!info) return match;
            const value = info.value;
            return value === null || value === undefined ? '' : String(value);
        });
    }

    if (Array.isArray(target)) {
        return target.map((item) => resolveFlowParamValues(item, scopeName));
    }

    if (typeof target === 'object') {
        Object.keys(target).forEach((key) => {
            target[key] = resolveFlowParamValues(target[key], scopeName);
        });
    }

    return target;
}

function getFlowVarSnapshot() {
    const result = {};
    Object.entries(flowVarPool || {}).forEach(([key, item]) => {
        result[key] = item ? item.value : undefined;
        if (key.includes('.')) {
            setFlowSnapshotValue(result, key, item ? item.value : undefined);
        }
    });
    return result;
}

async function runNodeVarComputes(node, trigger, paramValues, responseData) {
    if (!node || !node.config || !node.config.varCompute) return;
    let rules = [];
    try {
        rules = JSON.parse(node.config.varCompute || '[]');
    } catch (e) {
        rules = [];
    }
    for (const rule of rules) {
        if (!rule || rule.enabled === false || rule.trigger !== trigger || !rule.scriptId) continue;
        const respObj = responseData ? safeParseJson(responseData) : null;
        const result = await api('POST', `/sign-algorithms/${rule.scriptId}/run`, {
            input: {
                vars: getFlowVarSnapshot(),
                paramValues: paramValues || {},
                response: respObj,
                node: {
                    nodeKey: node.nodeKey,
                    apiUrl: node.config.apiUrl || '',
                    httpMethod: getNodeHttpMethod(node)
                }
            }
        });
        applyComputedVarResult(rule, result ? result.result : null, node);
    }
}

function applyComputedVarResult(rule, value, node) {
    const alias = getNodeScopedVarAlias(node);
    if (rule.varName) {
        writeFlowVar(rule.varName, value, `计算脚本#${rule.scriptId}`, node.nodeKey, {
            overwriteUserVar: true,
            alias
        });
        return;
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        Object.entries(value).forEach(([key, item]) => {
            writeFlowVar(key, item, `计算脚本#${rule.scriptId}`, node.nodeKey, {
                overwriteUserVar: true,
                alias
            });
        });
    }
}

function extractVars(node) {
    if (!node.config.varExtract) return;
    if (!node.result || !node.result.responseData) return;
    try {
        const respData = JSON.parse(node.result.responseData);
        const extractRules = JSON.parse(node.config.varExtract);
        node.result.varExtracted = node.result.varExtracted || {};
        const alias = getNodeScopedVarAlias(node);
        Object.entries(extractRules).forEach(([varName, jsonPath]) => {
            const val = getNestedValue(respData, jsonPath);
            if (val !== undefined) {
                const scopedName = buildScopedFlowVarName(varName, alias);
                writeFlowVar(varName, val, `节点${node.nodeKey}`, node.nodeKey, {
                    overwriteUserVar: true,
                    alias
                });
                node.result.varExtracted[scopedName] = val;
            }
        });
    } catch (e) {}
}

// 自动将响应JSON扁平化提取到变量池
// {data:{uid:123, user:{name:"test"}}} → uid=123, name="test"
function autoExtractResponseVars(node) {
    if (!node.result || !node.result.responseData) return;

    let respData;
    try {
        respData = JSON.parse(node.result.responseData);
    } catch (e) {
        return;
    }
    if (typeof respData !== 'object' || respData === null || Array.isArray(respData)) return;

    const extracted = {};
    flattenObject(respData, '', extracted);

    node.result.varExtracted = node.result.varExtracted || {};
    const alias = getNodeScopedVarAlias(node);

    Object.entries(extracted).forEach(([key, value]) => {
        const scopedName = buildScopedFlowVarName(key, alias);
        const written = writeFlowVar(key, value, `节点${node.nodeKey}(自动)`, node.nodeKey, {
            overwriteUserVar: true,
            alias
        });
        if (written) {
            node.result.varExtracted[scopedName] = value;
        }
    });

    if (Object.keys(extracted).length > 0) {
        console.log(`[自动提取] 节点${node.nodeKey} → ${Object.keys(extracted).join(', ')}`);
    }
}

// 递归扁平化对象，取最后一段路径作为key
function flattenObject(obj, prefix, result) {
    if (obj === null || obj === undefined) return;
    if (typeof obj !== 'object') {
        result[prefix] = obj;
        return;
    }
    if (Array.isArray(obj)) {
        obj.forEach((item, idx) => {
            flattenObject(item, prefix ? `${prefix}[${idx}]` : `[${idx}]`, result);
        });
        return;
    }
    Object.entries(obj).forEach(([key, value]) => {
        const newKey = prefix ? `${prefix}.${key}` : key;
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            flattenObject(value, newKey, result);
        } else {
            // 用最后一段作为变量名（关键词）
            result[key] = value;
        }
    });
}

function getNestedValue(obj, path) {
    const parts = parseFlowFieldPath(path);
    let current = obj;
    for (const part of parts) {
        if (current === undefined || current === null) return undefined;
        if (typeof part === 'number') {
            if (!Array.isArray(current)) return undefined;
            const index = part < 0 ? current.length + part : part;
            if (index < 0 || index >= current.length) return undefined;
            current = current[index];
        } else {
            current = current[part];
        }
    }
    return current;
}

function parseFlowFieldPath(path) {
    const normalized = String(path || '').trim().replace(/^\$\./, '');
    const parts = [];
    normalized.split('.').forEach((segment) => {
        if (!segment) return;
        const re = /([^\[\]]+)|\[(-?\d+)\]/g;
        let match;
        while ((match = re.exec(segment)) !== null) {
            if (match[1]) parts.push(match[1]);
            else parts.push(parseInt(match[2], 10));
        }
    });
    return parts;
}

// ========== 显示执行结果 ==========

function showFlowResult() {
    let total = 0,
        success = 0,
        failed = 0,
        skipped = 0,
        attempts = 0;

    flowNodes.forEach(n => {
        total++;
        attempts += n.executionCount || 0;
        if (n.status === 'success') success++;
        else if (n.status === 'failed') failed++;
        else if (n.status === 'skipped') skipped++;
    });

    const btn = document.getElementById('flowResultBtn');
    const btnText = document.getElementById('flowResultBtnText');
    if (btn && btnText) {
        btnText.textContent = `✅ ${success} 成功 / ❌ ${failed} 失败`;
        btn.style.display = 'block';
        scheduleFlowResultButtonHide();
    }

    buildFlowResultBody(total, success, failed, skipped, attempts);
}

function hideFlowResultButton() {
    if (flowResultBtnHideTimer) {
        clearTimeout(flowResultBtnHideTimer);
        flowResultBtnHideTimer = null;
    }
    const btn = document.getElementById('flowResultBtn');
    if (btn) btn.style.display = 'none';
}

function scheduleFlowResultButtonHide() {
    if (flowResultBtnHideTimer) clearTimeout(flowResultBtnHideTimer);
    flowResultBtnHideTimer = setTimeout(() => {
        const btn = document.getElementById('flowResultBtn');
        if (btn) btn.style.display = 'none';
        flowResultBtnHideTimer = null;
    }, FLOW_RESULT_BUTTON_AUTO_HIDE_MS);
}

function buildFlowResultBody(total, success, failed, skipped, attempts) {
    const body = document.getElementById('flowResultBody');

    let html = '<div class="stat-grid">';
    html += `
        <div class="stat-item"><div class="label">总节点</div><div class="value">${total}</div></div>
        <div class="stat-item"><div class="label" style="color:#1677ff">执行次数</div><div class="value" style="color:#1677ff">${attempts}</div></div>
        <div class="stat-item"><div class="label" style="color:#52c41a">成功</div><div class="value" style="color:#52c41a">${success}</div></div>
        <div class="stat-item"><div class="label" style="color:#ff4d4f">失败</div><div class="value" style="color:#ff4d4f">${failed}</div></div>
        <div class="stat-item"><div class="label" style="color:#999">跳过</div><div class="value" style="color:#999">${skipped}</div></div>
    `;
    html += '</div>';

    if (Object.keys(flowVarPool).length > 0) {
        html += '<h4 style="margin:16px 0 8px">📦 变量池最终状态</h4><pre style="background:#f5f5f5;padding:12px;border-radius:4px;font-size:12px;max-height:200px;overflow:auto">' +
            escapeHtml(JSON.stringify(flowVarPool, null, 2)) + '</pre>';
    }

    body.innerHTML = html;
}

function openFlowResultModal() {
    const modal = document.getElementById('flowResultModal');
    modal.style.display = 'flex';
}

let currentFlowId = null;
let currentFlowName = '';
let currentFlowFolderId = null;

// ========== 保存/加载/删除 ==========

function buildAutoFlowName() {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `测试流_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

async function saveFlow(options = {}) {
    if (flowNodes.length === 0) {
        toast('没有可保存的内容', false);
        return;
    }

    const autoSave = !!options.autoSave;
    const showToast = options.showToast !== false;
    const editedName = getFlowNameInputValue();
    const name = currentFlowId ?
        (editedName || currentFlowName) :
        (editedName || (autoSave ? buildAutoFlowName() : prompt('请输入测试流名称：')));
    if (!name) {
        toast('请输入测试流名称', false);
        return;
    }

    const nodes = flowNodes.map((n, idx) => {
        const position = normalizeFlowNodePosition(n.position);
        n.position = position;
        return {
            nodeKey: n.nodeKey,
            serviceId: getFlowNodeServiceId(n),
            type: n.type,
            sortOrder: idx,
            apiId: n.config.apiId || null,
            apiUrl: n.config.apiUrl || '',
            httpMethod: n.type === 'api' ? getNodeHttpMethod(n) : (n.config.httpMethod || ''),
            paramValues: n.config.paramValues || '',
            assertions: n.config.assertions || '',
            varExtract: n.config.varExtract || '',
            autoVarOutput: n.config.autoVarOutput === true,
            varMapping: n.config.varMapping || '',
            varCompute: n.config.varCompute || '',
            testUserId: n.config.testUserId || 0,
            userName: n.config.userName || '',
            userAlias: n.config.userAlias || '',
            varGroup: n.config.varGroup || '',
            description: n.config.description || '',
            condition: serializeFlowCondition(n.config.condition),
            joinPolicy: getNodeJoinPolicy(n),
            executionMode: getNodeExecutionMode(n),
            posX: Math.round(position.x),
            posY: Math.round(position.y),
            lastStatus: n.status || '',
            lastResult: n.result ? JSON.stringify(n.result) : ''
        };
    });

    const edges = flowEdges.map(e => ({
        fromKey: e.fromKey,
        toKey: e.toKey,
        edgeType: e.edgeType,
        condition: serializeFlowEdgeCondition(e.condition),
        weight: normalizeFlowEdgeWeightValue(e.weight)
    }));

    const data = {
        serviceId: parseInt(flowServiceId),
        folderId: currentFlowId ? normalizeFlowFolderId(currentFlowFolderId) : normalizeFlowFolderId(selectedFlowFolderId),
        name: name || currentFlowName,
        nodes: nodes,
        edges: edges
    };

    if (currentFlowId) {
        const result = await api('PUT', `/test-flows/${currentFlowId}`, data);
        currentFlowName = (result && result.name) || data.name;
        currentFlowFolderId = normalizeFlowFolderId(result && result.folderId !== undefined ? result.folderId : data.folderId);
        syncFlowNameInput();
        if (showToast) toast('已保存', true);
    } else {
        const result = await api('POST', '/test-flows', data);
        currentFlowId = result.id;
        currentFlowName = result.name;
        currentFlowFolderId = normalizeFlowFolderId(result.folderId);
        syncFlowNameInput();
        if (showToast) toast('已创建', true);
    }
    loadFlowList();
}

function normalizeFlowFolderId(value) {
    const id = parseInt(value, 10);
    return id > 0 ? id : null;
}

function getFlowFolderExpandedSet() {
    try {
        return new Set(JSON.parse(localStorage.getItem(FLOW_FOLDER_EXPANDED_STORAGE_KEY) || '[]').map(String));
    } catch (e) {
        return new Set();
    }
}

function saveFlowFolderExpandedSet(items) {
    localStorage.setItem(FLOW_FOLDER_EXPANDED_STORAGE_KEY, JSON.stringify(Array.from(items).map(String)));
}

function isFlowFolderExpanded(folderId) {
    const set = getFlowFolderExpandedSet();
    return set.has(String(folderId));
}

function setFlowFolderExpanded(folderId, expanded) {
    const set = getFlowFolderExpandedSet();
    const key = String(folderId);
    if (expanded) set.add(key);
    else set.delete(key);
    saveFlowFolderExpandedSet(set);
}

function toggleFlowFolder(folderId, event) {
    if (event) event.stopPropagation();
    setFlowFolderExpanded(folderId, !isFlowFolderExpanded(folderId));
    renderFlowTree(window.__lastFlowList || []);
}

async function loadFlowList() {
    if (!flowServiceId) return;
    const listEl = document.getElementById('flowListBody');
    if (listEl) listEl.innerHTML = '<div style="color:#999;font-size:12px;padding:8px">加载中...</div>';
    const [folders, flows] = await Promise.all([
        api('GET', `/test-flow-folders?serviceId=${flowServiceId}`),
        api('GET', `/test-flows?serviceId=${flowServiceId}`)
    ]);
    flowFolders = folders || [];
    window.__lastFlowList = flows || [];
    renderFlowTree(flows || []);
}

function renderFlowTree(flows) {
    const listEl = document.getElementById('flowListBody');
    if (!listEl) return;

    if ((!flows || !flows.length) && (!flowFolders || !flowFolders.length)) {
        listEl.innerHTML = '<div style="color:#999;font-size:12px;padding:8px">暂无目录和测试流</div>';
        return;
    }

    const foldersByParent = new Map();
    (flowFolders || []).forEach((folder) => {
        const parentKey = String(normalizeFlowFolderId(folder.parentId) || 0);
        if (!foldersByParent.has(parentKey)) foldersByParent.set(parentKey, []);
        foldersByParent.get(parentKey).push(folder);
    });
    foldersByParent.forEach((items) => items.sort(compareFlowFolders));

    const flowsByFolder = new Map();
    (flows || []).forEach((flow) => {
        const folderKey = String(normalizeFlowFolderId(flow.folderId) || 0);
        if (!flowsByFolder.has(folderKey)) flowsByFolder.set(folderKey, []);
        flowsByFolder.get(folderKey).push(flow);
    });
    flowsByFolder.forEach((items) => items.sort(compareFlowsForTree));

    const rootSelected = selectedFlowFolderId === null;
    let html = `
        <div class="flow-tree-root ${rootSelected ? 'is-selected' : ''}" onclick="selectFlowFolder(null)">
            <span class="flow-tree-toggle">▾</span>
            <span class="flow-tree-icon">📁</span>
            <span class="flow-tree-name">测试流</span>
            <button class="flow-tree-action" onclick="openFlowFolderSettings(null,null,event)" title="新建目录">+</button>
        </div>
        <div class="flow-tree-children">
            ${renderFlowTreeLevel(0, foldersByParent, flowsByFolder, 1)}
        </div>
    `;
    listEl.innerHTML = html;
}

function compareFlowFolders(a, b) {
    const ao = parseInt(a.sortOrder, 10) || 0;
    const bo = parseInt(b.sortOrder, 10) || 0;
    if (ao !== bo) return ao - bo;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
}

function compareFlowsForTree(a, b) {
    return new Date(b.updated || 0).getTime() - new Date(a.updated || 0).getTime();
}

function renderFlowTreeLevel(parentId, foldersByParent, flowsByFolder, depth) {
    const key = String(parentId || 0);
    const folders = foldersByParent.get(key) || [];
    const flows = flowsByFolder.get(key) || [];
    return [
        ...folders.map((folder) => renderFlowFolderNode(folder, foldersByParent, flowsByFolder, depth)),
        ...flows.map((flow) => renderFlowLeaf(flow, depth))
    ].join('');
}

function renderFlowFolderNode(folder, foldersByParent, flowsByFolder, depth) {
    const folderId = normalizeFlowFolderId(folder.id);
    const childFolders = foldersByParent.get(String(folderId)) || [];
    const childFlows = flowsByFolder.get(String(folderId)) || [];
    const hasChildren = childFolders.length > 0 || childFlows.length > 0;
    const expanded = isFlowFolderExpanded(folderId);
    const selected = selectedFlowFolderId === folderId;
    return `
        <div class="flow-tree-folder ${selected ? 'is-selected' : ''}" style="padding-left:${depth * 14}px" onclick="selectFlowFolder(${folderId})">
            <button class="flow-tree-toggle" onclick="toggleFlowFolder(${folderId},event)" title="${expanded ? '收起' : '展开'}">${hasChildren ? (expanded ? '▾' : '▸') : ''}</button>
            <span class="flow-tree-icon">${expanded ? '📂' : '📁'}</span>
            <span class="flow-tree-name" title="${escapeHtml(folder.name || '')}">${escapeHtml(folder.name || '')}</span>
            <button class="flow-tree-action" onclick="openFlowFolderSettings(null,${folderId},event)" title="新建子目录">+</button>
            <button class="flow-tree-action flow-tree-settings" onclick="openFlowFolderSettings(${folderId},null,event)" title="设置">设置</button>
        </div>
        ${expanded ? `<div class="flow-tree-children">${renderFlowTreeLevel(folderId, foldersByParent, flowsByFolder, depth + 1)}</div>` : ''}
    `;
}

function renderFlowLeaf(flow, depth) {
    return `
        <div class="flow-tree-flow ${currentFlowId == flow.id ? 'is-current' : ''}" style="padding-left:${depth * 14 + 18}px" onclick="loadFlow(${flow.id})">
            <span class="flow-tree-icon">📄</span>
            <span class="flow-tree-name" title="${escapeHtml(flow.name || '')}">
                <span>${escapeHtml(flow.name || '')}</span>
                <small>${new Date(flow.updated).toLocaleString()}</small>
            </span>
            <button class="flow-tree-action flow-tree-settings" onclick="openFlowSettings(${flow.id},event)" title="设置">设置</button>
        </div>
    `;
}

function selectFlowFolder(folderId) {
    selectedFlowFolderId = normalizeFlowFolderId(folderId);
    if (selectedFlowFolderId) setFlowFolderExpanded(selectedFlowFolderId, true);
    renderFlowTree(window.__lastFlowList || []);
}

async function createFlowFolder(parentId, event) {
    return openFlowFolderSettings(null, parentId, event);
}

async function renameFlowFolder(folderId, oldName, event) {
    return openFlowFolderSettings(folderId, null, event);
}

async function deleteFlowFolder(folderId, event) {
    return openFlowFolderSettings(folderId, null, event);
}

let flowFolderSettingsFolder = null;
let flowFolderSettingsCreateParentId = null;

function ensureFlowFolderSettingsModal() {
    let modal = document.getElementById('flowFolderSettingsModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'flowFolderSettingsModal';
    modal.className = 'modal';
    modal.style.display = 'none';
    modal.innerHTML = `
        <div class="modal-content flow-settings-modal">
            <div class="modal-header">
                <span class="modal-title" id="flowFolderSettingsTitle">目录设置</span>
                <span class="modal-close" onclick="closeFlowFolderSettingsModal()">&times;</span>
            </div>
            <div class="modal-body">
                <div class="flow-settings-summary">
                    <div class="flow-settings-file-icon">📁</div>
                    <div>
                        <div id="flowFolderSettingsCurrentName" class="flow-settings-current-name">新建目录</div>
                        <div id="flowFolderSettingsCurrentMeta" class="flow-settings-current-meta"></div>
                    </div>
                </div>
                <div class="form-group">
                    <label>目录名称</label>
                    <input id="flowFolderSettingsName" type="text" placeholder="输入目录名称">
                </div>
                <div class="form-group">
                    <label>上级目录</label>
                    <select id="flowFolderSettingsParent"></select>
                </div>
                <div class="flow-settings-actions">
                    <button class="btn-primary" onclick="submitFlowFolderSettings()">保存</button>
                    <button class="btn-default" onclick="closeFlowFolderSettingsModal()">取消</button>
                </div>
                <div id="flowFolderDangerPanel" class="flow-settings-danger">
                    <div>
                        <strong>删除目录</strong>
                        <p>只有空目录可以删除。</p>
                    </div>
                    <button class="btn-danger" onclick="showFlowFolderDeleteConfirm()">删除</button>
                </div>
                <div id="flowFolderDeleteConfirmPanel" class="flow-delete-confirm" style="display:none">
                    <div>
                        <strong>确认删除？</strong>
                        <p>目录下有子目录或测试流时，系统会拒绝删除。</p>
                    </div>
                    <div class="flow-delete-confirm-actions">
                        <button class="btn-default" onclick="hideFlowFolderDeleteConfirm()">取消</button>
                        <button class="btn-danger" onclick="submitFlowFolderDelete()">确认删除</button>
                    </div>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    return modal;
}

function getFlowFolderDescendantIds(folderId) {
    const excluded = new Set();
    const rootId = normalizeFlowFolderId(folderId);
    if (!rootId) return excluded;
    const walk = (parentId) => {
        (flowFolders || []).forEach((folder) => {
            if (normalizeFlowFolderId(folder.parentId) !== normalizeFlowFolderId(parentId)) return;
            const id = normalizeFlowFolderId(folder.id);
            if (!id || excluded.has(id)) return;
            excluded.add(id);
            walk(id);
        });
    };
    walk(rootId);
    return excluded;
}

function buildFlowFolderParentOptions(selectedId, excludedId) {
    const excluded = getFlowFolderDescendantIds(excludedId);
    const normalizedExcludedId = normalizeFlowFolderId(excludedId);
    return getFlowFolderPathOptions()
        .filter((item) => {
            const id = normalizeFlowFolderId(item.id);
            return id !== normalizedExcludedId && !excluded.has(id);
        })
        .map((item) => `
            <option value="${item.id || ''}" ${normalizeFlowFolderId(item.id) === normalizeFlowFolderId(selectedId) ? 'selected' : ''}>
                ${escapeHtml(item.label)}
            </option>
        `).join('');
}

function openFlowFolderSettings(folderId, createParentId, event) {
    if (event) event.stopPropagation();
    if (!flowServiceId) {
        toast('请先选择服务', false);
        return;
    }
    const normalizedFolderId = normalizeFlowFolderId(folderId);
    flowFolderSettingsFolder = normalizedFolderId ? (flowFolders || []).find((item) => normalizeFlowFolderId(item.id) === normalizedFolderId) : null;
    flowFolderSettingsCreateParentId = normalizeFlowFolderId(createParentId);

    const modal = ensureFlowFolderSettingsModal();
    const isEdit = !!flowFolderSettingsFolder;
    document.getElementById('flowFolderSettingsTitle').textContent = isEdit ? '目录设置' : '新建目录';
    document.getElementById('flowFolderSettingsName').value = isEdit ? (flowFolderSettingsFolder.name || '') : '';
    document.getElementById('flowFolderSettingsCurrentName').textContent = isEdit ? (flowFolderSettingsFolder.name || '未命名目录') : '新建目录';
    document.getElementById('flowFolderSettingsCurrentMeta').textContent = isEdit && flowFolderSettingsFolder.updated ? `更新时间: ${new Date(flowFolderSettingsFolder.updated).toLocaleString()}` : '为测试流选择一个清晰的归档位置';
    document.getElementById('flowFolderSettingsParent').innerHTML = buildFlowFolderParentOptions(
        isEdit ? flowFolderSettingsFolder.parentId : flowFolderSettingsCreateParentId,
        isEdit ? flowFolderSettingsFolder.id : null
    );
    document.getElementById('flowFolderDangerPanel').style.display = isEdit ? 'flex' : 'none';
    document.getElementById('flowFolderDeleteConfirmPanel').style.display = 'none';
    modal.style.display = 'flex';
    setTimeout(() => document.getElementById('flowFolderSettingsName').focus(), 0);
}

function closeFlowFolderSettingsModal() {
    const modal = document.getElementById('flowFolderSettingsModal');
    if (modal) modal.style.display = 'none';
    flowFolderSettingsFolder = null;
    flowFolderSettingsCreateParentId = null;
}

async function submitFlowFolderSettings() {
    const name = (document.getElementById('flowFolderSettingsName').value || '').trim();
    if (!name) {
        toast('请输入目录名称', false);
        return;
    }
    const parentId = normalizeFlowFolderId(document.getElementById('flowFolderSettingsParent').value);
    const isEdit = !!flowFolderSettingsFolder;
    const payload = {
        serviceId: parseInt(flowServiceId),
        parentId,
        name,
        sortOrder: isEdit ? (flowFolderSettingsFolder.sortOrder || 0) : 0
    };
    if (isEdit) {
        await api('PUT', `/test-flow-folders/${flowFolderSettingsFolder.id}`, payload);
        toast('目录已保存', true);
    } else {
        await api('POST', '/test-flow-folders', payload);
        toast('目录已创建', true);
    }
    if (parentId) setFlowFolderExpanded(parentId, true);
    closeFlowFolderSettingsModal();
    await loadFlowList();
}

function showFlowFolderDeleteConfirm() {
    const panel = document.getElementById('flowFolderDeleteConfirmPanel');
    if (panel) panel.style.display = 'flex';
}

function hideFlowFolderDeleteConfirm() {
    const panel = document.getElementById('flowFolderDeleteConfirmPanel');
    if (panel) panel.style.display = 'none';
}

async function submitFlowFolderDelete() {
    if (!flowFolderSettingsFolder) return;
    const folderId = normalizeFlowFolderId(flowFolderSettingsFolder.id);
    await api('DELETE', `/test-flow-folders/${folderId}`);
    if (selectedFlowFolderId === folderId) selectedFlowFolderId = null;
    closeFlowFolderSettingsModal();
    await loadFlowList();
    toast('目录已删除', true);
}

function getFlowFolderPathOptions() {
    const byParent = new Map();
    (flowFolders || []).forEach((folder) => {
        const key = String(normalizeFlowFolderId(folder.parentId) || 0);
        if (!byParent.has(key)) byParent.set(key, []);
        byParent.get(key).push(folder);
    });
    byParent.forEach((items) => items.sort(compareFlowFolders));
    const result = [{ id: null, label: '根目录' }];
    const walk = (parentId, prefix) => {
        (byParent.get(String(parentId || 0)) || []).forEach((folder) => {
            const label = prefix ? `${prefix}/${folder.name}` : folder.name;
            result.push({ id: normalizeFlowFolderId(folder.id), label });
            walk(folder.id, label);
        });
    };
    walk(0, '');
    return result;
}

async function moveFlow(id, event) {
    return openFlowSettings(id, event);
}

let flowSettingsFlow = null;

function ensureFlowSettingsModal() {
    let modal = document.getElementById('flowSettingsModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'flowSettingsModal';
    modal.className = 'modal';
    modal.style.display = 'none';
    modal.innerHTML = `
        <div class="modal-content flow-settings-modal">
            <div class="modal-header">
                <span class="modal-title">测试流设置</span>
                <span class="modal-close" onclick="closeFlowSettingsModal()">&times;</span>
            </div>
            <div class="modal-body">
                <div class="flow-settings-summary">
                    <div class="flow-settings-file-icon">📄</div>
                    <div>
                        <div id="flowSettingsCurrentName" class="flow-settings-current-name">未命名测试流</div>
                        <div id="flowSettingsCurrentMeta" class="flow-settings-current-meta"></div>
                    </div>
                </div>
                <div class="form-group">
                    <label>名称</label>
                    <input id="flowSettingsName" type="text" placeholder="输入测试流名称">
                </div>
                <div class="form-group">
                    <label>所在目录</label>
                    <select id="flowSettingsFolder"></select>
                </div>
                <div class="flow-settings-actions">
                    <button class="btn-primary" onclick="submitFlowSettings()">保存修改</button>
                    <button class="btn-default" onclick="closeFlowSettingsModal()">取消</button>
                </div>
                <div class="flow-settings-danger">
                    <div>
                        <strong>删除测试流</strong>
                        <p>删除后会同时移除节点、连线和保存的执行结果。</p>
                    </div>
                    <button class="btn-danger" onclick="showFlowDeleteConfirm()">删除</button>
                </div>
                <div id="flowDeleteConfirmPanel" class="flow-delete-confirm" style="display:none">
                    <div>
                        <strong>确认删除？</strong>
                        <p>这个操作不可撤销。</p>
                    </div>
                    <div class="flow-delete-confirm-actions">
                        <button class="btn-default" onclick="hideFlowDeleteConfirm()">取消</button>
                        <button class="btn-danger" onclick="submitFlowDelete()">确认删除</button>
                    </div>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    return modal;
}

async function openFlowSettings(id, event) {
    if (event) event.stopPropagation();
    const flow = await api('GET', `/test-flows/${id}`);
    if (!flow) return;

    flowSettingsFlow = flow;
    const modal = ensureFlowSettingsModal();
    const nameEl = document.getElementById('flowSettingsName');
    const folderEl = document.getElementById('flowSettingsFolder');
    const currentNameEl = document.getElementById('flowSettingsCurrentName');
    const metaEl = document.getElementById('flowSettingsCurrentMeta');
    const deletePanel = document.getElementById('flowDeleteConfirmPanel');

    nameEl.value = flow.name || '';
    currentNameEl.textContent = flow.name || '未命名测试流';
    metaEl.textContent = `更新时间: ${new Date(flow.updated).toLocaleString()}`;
    folderEl.innerHTML = getFlowFolderPathOptions().map((item) => `
        <option value="${item.id || ''}" ${normalizeFlowFolderId(flow.folderId) === normalizeFlowFolderId(item.id) ? 'selected' : ''}>
            ${escapeHtml(item.label)}
        </option>
    `).join('');
    deletePanel.style.display = 'none';
    modal.style.display = 'flex';
    setTimeout(() => nameEl.focus(), 0);
}

function closeFlowSettingsModal() {
    const modal = document.getElementById('flowSettingsModal');
    if (modal) modal.style.display = 'none';
    flowSettingsFlow = null;
}

async function submitFlowSettings() {
    if (!flowSettingsFlow) return;
    const name = (document.getElementById('flowSettingsName').value || '').trim();
    if (!name) {
        toast('请输入测试流名称', false);
        return;
    }
    const folderId = normalizeFlowFolderId(document.getElementById('flowSettingsFolder').value);
    await api('PUT', `/test-flows/${flowSettingsFlow.id}`, {
        serviceId: flowSettingsFlow.serviceId,
        folderId,
        name,
        description: flowSettingsFlow.description || '',
        nodes: serializeStoredFlowNodes(flowSettingsFlow.nodes || []),
        edges: serializeStoredFlowEdges(flowSettingsFlow.edges || [])
    });
    if (currentFlowId == flowSettingsFlow.id) {
        currentFlowName = name;
        currentFlowFolderId = folderId;
        syncFlowNameInput();
    }
    if (folderId) setFlowFolderExpanded(folderId, true);
    closeFlowSettingsModal();
    await loadFlowList();
    toast('设置已保存', true);
}

function showFlowDeleteConfirm() {
    const panel = document.getElementById('flowDeleteConfirmPanel');
    if (panel) panel.style.display = 'flex';
}

function hideFlowDeleteConfirm() {
    const panel = document.getElementById('flowDeleteConfirmPanel');
    if (panel) panel.style.display = 'none';
}

async function submitFlowDelete() {
    if (!flowSettingsFlow) return;
    const id = flowSettingsFlow.id;
    await api('DELETE', `/test-flows/${id}`);
    if (currentFlowId == id) {
        currentFlowId = null;
        currentFlowName = '';
        currentFlowFolderId = null;
        syncFlowNameInput();
        flowNodes = [];
        flowEdges = [];
        renderFlow();
    }
    closeFlowSettingsModal();
    await loadFlowList();
    toast('已删除', true);
}

async function renameFlow(id, oldName, event) {
    return openFlowSettings(id, event);
}

function serializeStoredFlowNodes(nodes) {
    return (nodes || []).map((n, idx) => ({
        nodeKey: n.nodeKey,
        serviceId: n.serviceId || flowServiceId || 0,
        type: n.type,
        sortOrder: idx,
        apiId: n.apiId || null,
        apiUrl: n.apiUrl || '',
        httpMethod: n.type === 'api' ? flowFirstHttpMethod(n.httpMethod || '', '') : (n.httpMethod || ''),
        paramValues: n.paramValues || '',
        assertions: n.assertions || '',
        varExtract: n.varExtract || '',
        autoVarOutput: n.autoVarOutput === true,
        varMapping: n.varMapping || '',
        varCompute: n.varCompute || '',
        testUserId: n.testUserId || 0,
        userName: n.userName || '',
        userAlias: n.userAlias || '',
        varGroup: n.varGroup || '',
        description: n.description || '',
        condition: n.condition || '',
        joinPolicy: getNodeJoinPolicy({ config: n }),
        executionMode: getNodeExecutionMode({ config: n }),
        posX: normalizeFlowNodePosition({ x: n.posX, y: n.posY }, 0, 0).x,
        posY: normalizeFlowNodePosition({ x: n.posX, y: n.posY }, 0, 0).y,
        lastStatus: n.lastStatus || '',
        lastResult: n.lastResult || ''
    }));
}

function serializeStoredFlowEdges(edges) {
    return (edges || []).map(e => ({
        fromKey: e.fromKey,
        toKey: e.toKey,
        edgeType: e.edgeType,
        condition: e.condition || '',
        weight: normalizeFlowEdgeWeightValue(e.weight)
    }));
}

async function loadFlow(id) {
    const flow = await api('GET', `/test-flows/${id}`);
    if (!flow) return;
    currentFlowId = flow.id;
    currentFlowName = flow.name;
    currentFlowFolderId = normalizeFlowFolderId(flow.folderId);
    selectedFlowFolderId = currentFlowFolderId;
    if (currentFlowFolderId) setFlowFolderExpanded(currentFlowFolderId, true);
    syncFlowNameInput();

    flowNodes = (flow.nodes || []).map(n => {
        let condition = createDefaultFlowCondition();
        if (n.condition) {
            try {
                condition = normalizeFlowCondition(JSON.parse(n.condition));
            } catch (e) {
                condition = createDefaultFlowCondition();
            }
        }
        return {
            nodeKey: n.nodeKey,
            type: n.type,
            config: {
                serviceId: n.serviceId || flow.serviceId || flowServiceId || 0,
                apiId: n.apiId,
                apiUrl: n.apiUrl || '',
                httpMethod: n.type === 'api' ? flowFirstHttpMethod(n.httpMethod || '', '') : (n.httpMethod || ''),
                paramValues: n.paramValues || '',
                assertions: n.assertions || '',
                varExtract: n.varExtract || '',
                autoVarOutput: n.autoVarOutput === true,
                varMapping: n.varMapping || '',
                varCompute: n.varCompute || '',
                testUserId: n.testUserId || 0,
                userName: n.userName || '',
                userAlias: n.userAlias || '',
                varGroup: n.varGroup || '',
                description: n.description || '',
                condition: condition,
                joinPolicy: normalizeFlowJoinPolicyValue(n.joinPolicy),
                executionMode: normalizeFlowExecutionModeValue(n.executionMode)
            },
            position: normalizeFlowNodePosition({
                x: n.posX,
                y: n.posY
            }, 200, 200),
            status: n.lastStatus || 'pending',
            result: normalizeExecutionResult(n.lastResult)
        };
    });

    const nodeServiceIds = Array.from(new Set(flowNodes.map((node) => String(getFlowNodeServiceId(node)))));
    await Promise.all(nodeServiceIds.map((serviceId) => Promise.all([
        ensureFlowServiceApis(serviceId),
        ensureFlowServiceTestUsers(serviceId)
    ])));

    flowNodes.forEach((node) => {
        resolveFlowApiIdByConfig(node);
    });

    flowEdges = (flow.edges || []).map(e => {
        let condition = createDefaultEdgeCondition();
        if (e.condition) {
            try {
                condition = normalizeFlowEdgeCondition(JSON.parse(e.condition));
            } catch (err) {
                condition = createDefaultEdgeCondition();
            }
        }
        return {
            fromKey: e.fromKey,
            toKey: e.toKey,
            edgeType: e.edgeType,
            condition: condition,
            weight: normalizeFlowEdgeWeightValue(e.weight)
        };
    });

    let maxSeq = 0;
    flowNodes.forEach(n => {
        const seq = parseInt(n.nodeKey.replace('n', ''));
        if (seq > maxSeq) maxSeq = seq;
    });
    nextNodeSeq = maxSeq + 1;

    renderFlow();
    loadFlowList();
    toast(`已加载: ${flow.name}`, true);
}

async function deleteFlow(id) {
    await openFlowSettings(id);
    showFlowDeleteConfirm();
}

function newFlow() {
    currentFlowId = null;
    currentFlowName = '';
    currentFlowFolderId = null;
    syncFlowNameInput();
    flowNodes = [];
    flowEdges = [];
    flowVarPool = {};
    nextNodeSeq = 1;
    renderFlow();
    updateVarPoolUI();
}

function clearFlow() {
    if (!confirm('确认清空所有节点？')) return;
    flowNodes = [];
    flowEdges = [];
    flowVarPool = {};
    nextNodeSeq = 1;
    cancelBranch();
    renderFlow();
    updateVarPoolUI();
    toast('已清空', true);
}

async function exportFlow() {
    if (!currentFlowId) {
        toast('请先保存测试流', false);
        return;
    }
    const exportHeaders = {};
    const token = authToken();
    if (token) exportHeaders['X-Probe-Token'] = token;
    const resp = await fetch(API + `/test-flows/${currentFlowId}/export`, {
        headers: exportHeaders,
        credentials: 'same-origin'
    });
    if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (currentFlowName || 'test-flow') + '.json';
    a.click();
    URL.revokeObjectURL(url);
    toast('已导出', true);
}

let flowImportGenericSchemaCache = null;
let flowImportCustomSchemaCache = null;
let flowImportLiteSchemaCache = null;

async function importFlow() {
    if (!flowServiceId) {
        toast('请先选择服务', false);
        return;
    }
    ensureFlowImportModal();
    document.getElementById('flowImportModal').style.display = 'flex';
    await loadFlowImportSchemas();
}

function ensureFlowImportModal() {
    let modal = document.getElementById('flowImportModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'flowImportModal';
    modal.className = 'modal';
    modal.style.display = 'none';
    modal.innerHTML = `
        <div class="modal-content" style="max-width:1500px;max-height:88vh">
            <div class="modal-header">
                <span class="modal-title">导入测试流</span>
                <span class="modal-close" onclick="document.getElementById('flowImportModal').style.display='none'">&times;</span>
            </div>
            <div class="modal-body" style="max-height:70vh;overflow-y:auto">
                <div style="margin-bottom:12px;padding:10px 12px;background:#f6ffed;border:1px solid #b7eb8f;border-radius:4px;font-size:12px;color:#333;line-height:1.6">
                    通用 Schema 不包含当前项目 API，适合复制到外部 AI；定制 Schema 包含当前服务可用 API 和脚本，适合本地 AI 生成可直接导入的测试流。
                </div>
                <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:12px">
                    <div style="min-width:0">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                            <strong style="font-size:13px">通用 Schema</strong>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                                <button class="btn-default btn-sm" type="button" onclick="copyFlowImportSchema('generic')">复制通用 Schema</button>
                                <button class="btn-default btn-sm" type="button" onclick="loadFlowImportGenericSchema()">刷新</button>
                            </div>
                        </div>
                        <pre id="flowImportGenericSchemaBox" style="margin:0;background:#fafafa;border:1px solid #f0f0f0;border-radius:4px;padding:10px;font-size:11px;white-space:pre-wrap;height:260px;overflow:auto;color:#555">加载中...</pre>
                    </div>
                    <div style="min-width:0">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                            <strong style="font-size:13px">定制 Schema</strong>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                                <button class="btn-default btn-sm" type="button" onclick="copyFlowImportSchema('custom')">复制定制 Schema</button>
                                <button class="btn-default btn-sm" type="button" onclick="loadFlowImportCustomSchema()">刷新</button>
                            </div>
                        </div>
                        <pre id="flowImportCustomSchemaBox" style="margin:0;background:#fffdf7;border:1px solid #ffe58f;border-radius:4px;padding:10px;font-size:11px;white-space:pre-wrap;height:260px;overflow:auto;color:#555">加载中...</pre>
                    </div>
                    <div style="min-width:0">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                            <strong style="font-size:13px">精简版 Schema</strong>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                                <button class="btn-default btn-sm" type="button" onclick="copyFlowImportSchema('lite')">复制精简 Schema</button>
                                <button class="btn-default btn-sm" type="button" onclick="loadFlowImportLiteSchema()">刷新</button>
                            </div>
                        </div>
                        <pre id="flowImportLiteSchemaBox" style="margin:0;background:#f8fbff;border:1px solid #d6e4ff;border-radius:4px;padding:10px;font-size:11px;white-space:pre-wrap;height:260px;overflow:auto;color:#555">加载中...</pre>
                    </div>
                </div>
                <div id="flowImportTextGroup">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                        <strong style="font-size:13px">测试流 JSON</strong>
                    </div>
                    <textarea id="flowImportTextarea" rows="18" placeholder='粘贴测试流 JSON'
                        style="width:100%;padding:10px 12px;border:1px solid #d9d9d9;border-radius:4px;font-family:Consolas, Monaco, monospace;font-size:12px;resize:vertical"></textarea>
                </div>
                <div id="flowImportErrorBox" style="display:none;margin-top:12px;padding:10px 12px;background:#fff2f0;border:1px solid #ffccc7;border-radius:4px">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                        <strong style="font-size:13px;color:#a8071a">导入错误</strong>
                        <button class="btn-default btn-sm" type="button" onclick="copyFlowImportErrorForAI()">复制给 AI</button>
                    </div>
                    <pre id="flowImportErrorText" style="margin:0;white-space:pre-wrap;font-size:11px;max-height:180px;overflow:auto;color:#5c0011"></pre>
                </div>
            </div>
            <div class="modal-footer">
                <button class="btn-default" onclick="document.getElementById('flowImportModal').style.display='none'">取消</button>
                <button class="btn-primary" onclick="submitFlowImport()">导入</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    return modal;
}

async function loadFlowImportSchemas() {
    await Promise.all([loadFlowImportGenericSchema(), loadFlowImportCustomSchema(), loadFlowImportLiteSchema()]);
}

async function loadFlowImportGenericSchema() {
    const box = document.getElementById('flowImportGenericSchemaBox');
    if (!box) return;
    box.textContent = '加载中...';
    try {
        flowImportGenericSchemaCache = await api('GET', '/test-flows/import-schema');
        box.textContent = JSON.stringify(flowImportGenericSchemaCache, null, 2);
    } catch (err) {
        box.textContent = '加载通用 schema 失败: ' + err.message;
    }
}

async function loadFlowImportCustomSchema() {
    const box = document.getElementById('flowImportCustomSchemaBox');
    if (!box) return;
    box.textContent = '加载中...';
    try {
        const query = flowServiceId ? `?serviceId=${flowServiceId}` : '';
        flowImportCustomSchemaCache = await api('GET', `/test-flows/import-schema${query}`);
        box.textContent = JSON.stringify(flowImportCustomSchemaCache, null, 2);
    } catch (err) {
        box.textContent = '加载定制 schema 失败: ' + err.message;
    }
}

async function loadFlowImportLiteSchema() {
    const box = document.getElementById('flowImportLiteSchemaBox');
    if (!box) return;
    box.textContent = '加载中...';
    try {
        const query = flowServiceId ? `?serviceId=${flowServiceId}&view=lite` : '?view=lite';
        flowImportLiteSchemaCache = await api('GET', `/test-flows/import-schema${query}`);
        box.textContent = JSON.stringify(flowImportLiteSchemaCache, null, 2);
    } catch (err) {
        box.textContent = '加载精简 schema 失败: ' + err.message;
    }
}

async function copyTextToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
}

async function copyFlowImportSchema(type) {
    const boxId = type === 'custom' ? 'flowImportCustomSchemaBox' : (type === 'lite' ? 'flowImportLiteSchemaBox' : 'flowImportGenericSchemaBox');
    const box = document.getElementById(boxId);
    const text = box ? box.textContent.trim() : '';
    if (!text || text.includes('加载中')) {
        toast('Schema 尚未加载完成', false);
        return;
    }
    try {
        await copyTextToClipboard(text);
        const label = type === 'custom' ? '定制 Schema' : (type === 'lite' ? '精简 Schema' : '通用 Schema');
        toast(label + ' 已复制', true);
    } catch (err) {
        toast('复制失败: ' + err.message, false);
    }
}

function removeVarComputeEditor() {
    const rowsEl = document.getElementById('varComputeRows');
    if (!rowsEl) return;
    const group = rowsEl.closest('.form-group');
    if (group) group.remove();
}

function isParamComputeValue(value) {
    return value && typeof value === 'object' && !Array.isArray(value) && value.type === 'script' && value.scriptId;
}

function isParamVariableValue(value) {
    return value && typeof value === 'object' && !Array.isArray(value) && value.type === 'variable' && String(value.varName || value.name || '').trim();
}

function getParamVariableName(value) {
    if (!isParamVariableValue(value)) return '';
    return String(value.varName || value.name || '').trim();
}

function buildParamVariableValue(varName) {
    return {
        type: 'variable',
        varName: String(varName || '').trim()
    };
}

function isFlowVarPlaceholder(value) {
    return typeof value === 'string' && /^\$\{[^}]+\}$/.test(value.trim());
}

function getFlowVarNameFromPlaceholder(value) {
    return isFlowVarPlaceholder(value) ? value.trim().slice(2, -1) : '';
}

function getFlowVarOptions(selectedName = '') {
    const normalizedSelected = String(selectedName || '');
    const currentNode = findNode(editingNodeKey);
    const scopeName = getNodeVariableGroup(currentNode);
    let html = '<option value="">选择变量</option>';
    Object.keys(flowVarPool || {}).sort().forEach((name) => {
        const optionValue = scopeName && getFlowVarDisplayName(name, scopeName) !== name ? getFlowVarDisplayName(name, scopeName) : name;
        const optionLabel = name;
        html += `<option value="${escapeHtml(optionValue)}" ${normalizedSelected === optionValue || normalizedSelected === name ? 'selected' : ''}>${escapeHtml(optionLabel)}</option>`;
    });
    if (normalizedSelected && !getFlowVarInfo(normalizedSelected, scopeName)) {
        html += `<option value="${escapeHtml(normalizedSelected)}" selected>${escapeHtml(normalizedSelected)}（当前变量池未找到）</option>`;
    }
    return html;
}

function renderFlowParamRows() {
    const rowsEl = document.getElementById('flowParamRows');
    if (!rowsEl) return;
    rowsEl.innerHTML = '';
    rowsEl.style.display = 'block';
    document.getElementById('editParamValues').style.display = 'none';
    flowParamJsonMode = false;

    let paramValues = {};
    try {
        paramValues = JSON.parse(document.getElementById('editParamValues').value || '{}');
    } catch (e) {
        return;
    }

    ['query', 'header', 'path', 'body', 'cookie'].forEach(type => {
        const map = paramValues[type];
        if (!map || typeof map !== 'object') return;
        Object.entries(map).forEach(([k, v]) => {
            if (isParamComputeValue(v)) {
                addFlowParamRow(type, k, '', 'script', v.scriptId || '', v.output || '');
                return;
            }
            if (isParamVariableValue(v)) {
                addFlowParamRow(type, k, '', 'variable', '', '', getParamVariableName(v));
                return;
            }
            if (typeof v === 'object' && v !== null) return;
            if (isFlowVarPlaceholder(String(v))) {
                addFlowParamRow(type, k, '', 'variable', '', '', getFlowVarNameFromPlaceholder(String(v)));
                return;
            }
            addFlowParamRow(type, k, String(v), 'value');
        });
    });
}

function addFlowParamRow(type = 'query', name = '', value = '', valueType = 'value', scriptId = '', scriptOutput = '', varName = '') {
    const rowsEl = document.getElementById('flowParamRows');
    if (!rowsEl) return;
    const typeColors = {
        query: '#1890ff',
        header: '#722ed1',
        path: '#fa8c16',
        body: '#52c41a',
        cookie: '#13c2c2'
    };
    const row = document.createElement('div');
    row.className = 'flow-param-row';
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center;flex-wrap:nowrap;width:100%';
    row.innerHTML = `
        <select class="flow-param-type" style="width:80px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0;color:${typeColors[type] || '#333'};font-weight:600">
            <option value="query" ${type === 'query' ? 'selected' : ''}>Query</option>
            <option value="header" ${type === 'header' ? 'selected' : ''}>Header</option>
            <option value="path" ${type === 'path' ? 'selected' : ''}>Path</option>
            <option value="body" ${type === 'body' ? 'selected' : ''}>Body</option>
            <option value="cookie" ${type === 'cookie' ? 'selected' : ''}>Cookie</option>
        </select>
        <input type="text" class="flow-param-name" placeholder="参数名" value="${escapeHtml(name)}"
               style="width:180px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace;flex-shrink:0">
        <select class="flow-param-value-type" onchange="onFlowParamValueTypeChange(this)" style="width:92px;padding:4px 6px;border:1px solid #d9d9d9;border-radius:4px;font-size:11px;flex-shrink:0">
            <option value="value" ${valueType === 'value' ? 'selected' : ''}>固定值</option>
            <option value="variable" ${valueType === 'variable' ? 'selected' : ''}>变量</option>
            <option value="script" ${valueType === 'script' ? 'selected' : ''}>计算脚本</option>
        </select>
        <input type="text" class="flow-param-value" placeholder="值" value="${escapeHtml(value)}"
               ondragover="event.preventDefault();this.style.borderColor='#1890ff'" ondragleave="this.style.borderColor='#d9d9d9'"
               ondrop="handleVarDropToParamValue(event,this)"
               style="flex:1;min-width:160px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;font-family:'Consolas','Monaco',monospace;${valueType === 'value' ? '' : 'display:none'}">
        <select class="flow-param-var-name" ondragover="event.preventDefault();this.style.borderColor='#1890ff'" ondragleave="this.style.borderColor='#d9d9d9'" ondrop="handleVarDropToSelect(event,this);this.style.borderColor='#d9d9d9'" style="flex:1;min-width:160px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;${valueType === 'variable' ? '' : 'display:none'}">
            ${getFlowVarOptions(varName)}
        </select>
        <select class="flow-param-script-id" style="flex:1;min-width:180px;padding:4px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px;${valueType === 'script' ? '' : 'display:none'}">
            ${getVarComputeScriptOptions(scriptId)}
        </select>
        <button type="button" class="btn-danger btn-sm" onclick="this.parentElement.remove()" style="padding:2px 6px;font-size:11px;flex-shrink:0">×</button>
    `;
    rowsEl.appendChild(row);
}

function onFlowParamValueTypeChange(select) {
    const row = select.closest('.flow-param-row');
    if (!row) return;
    const isScript = select.value === 'script';
    const isVariable = select.value === 'variable';
    row.querySelector('.flow-param-value').style.display = select.value === 'value' ? '' : 'none';
    row.querySelector('.flow-param-var-name').style.display = isVariable ? '' : 'none';
    row.querySelector('.flow-param-script-id').style.display = isScript ? '' : 'none';
}

function collectFlowParamValues() {
    const rowsEl = document.getElementById('flowParamRows');
    const textarea = document.getElementById('editParamValues');
    if (!rowsEl || !textarea) return;
    if (flowParamJsonMode) return;

    const result = {};
    rowsEl.querySelectorAll('.flow-param-row').forEach(row => {
        const type = row.querySelector('.flow-param-type').value;
        const name = row.querySelector('.flow-param-name').value.trim();
        if (!name) return;
        if (!result[type]) result[type] = {};
        const valueType = row.querySelector('.flow-param-value-type')?.value || 'value';
        if (valueType === 'script') {
            const scriptId = parseInt(row.querySelector('.flow-param-script-id')?.value) || 0;
            if (!scriptId) return;
            result[type][name] = {
                type: 'script',
                scriptId
            };
        } else if (valueType === 'variable') {
            const varName = row.querySelector('.flow-param-var-name')?.value.trim() || '';
            if (!varName) return;
            result[type][name] = buildParamVariableValue(varName);
        } else {
            result[type][name] = row.querySelector('.flow-param-value').value.trim();
        }
    });

    try {
        const prev = JSON.parse(textarea.value || '{}');
        if (prev.body && typeof prev.body === 'object') {
            const simpleBodyKeys = result.body ? Object.keys(result.body) : [];
            Object.entries(prev.body).forEach(([k, v]) => {
                if (typeof v === 'object' && v !== null && !isParamComputeValue(v) && !isParamVariableValue(v) && !simpleBodyKeys.includes(k)) {
                    if (!result.body) result.body = {};
                    result.body[k] = v;
                }
            });
        }
    } catch (e) {}

    textarea.value = JSON.stringify(result, null, 2);
}

async function computeParamScriptValues(paramValues, node) {
    if (!paramValues || typeof paramValues !== 'object') return;
    for (const group of Object.keys(paramValues)) {
        const params = paramValues[group];
        if (!params || typeof params !== 'object') continue;
        for (const key of Object.keys(params)) {
            const rule = params[key];
            if (!isParamComputeValue(rule)) continue;
            const result = await api('POST', `/sign-algorithms/${rule.scriptId}/run`, {
                input: {
                    nodeKey: node ? node.nodeKey : '',
                    paramName: key,
                    paramType: group,
                    paramValues: paramValues,
                    vars: getFlowVarSnapshot()
                }
            });
            params[key] = pickComputedParamValue(result ? result.result : null, '', key);
        }
    }
}

function pickComputedParamValue(value, output, paramName) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (output && Object.prototype.hasOwnProperty.call(value, output)) return normalizeComputedParamValue(value[output]);
        if (Object.prototype.hasOwnProperty.call(value, paramName)) return normalizeComputedParamValue(value[paramName]);
        const keys = Object.keys(value);
        if (keys.length === 1) return normalizeComputedParamValue(value[keys[0]]);
        return JSON.stringify(value);
    }
    return normalizeComputedParamValue(value);
}

function normalizeComputedParamValue(value) {
    if (value == null) return '';
    if (typeof value === 'number' && Number.isFinite(value)) {
        if (Number.isInteger(value)) return value.toFixed(0);
        return String(value);
    }
    return value;
}

async function resolveFlowUserVarValue(key, value, user, sourceType) {
    if (isParamComputeValue(value)) {
        const result = await api('POST', `/sign-algorithms/${value.scriptId}/run`, {
            input: {
                source: `testUser.${sourceType}`,
                testUserId: user.id,
                testUserName: user.name,
                varName: key,
                vars: getFlowVarSnapshot()
            }
        });
        return pickComputedParamValue(result ? result.result : null, '', key);
    }
    return value;
}

async function loadUserVarsToPool(user, options = {}) {
    const alias = normalizeFlowUserAlias(options.alias || '');
    const sourceNodeKey = options.sourceNodeKey || '';
    const loadEntries = async (raw, sourceType, sourceLabel) => {
        if (!raw) return;
        try {
            const parsed = JSON.parse(raw);
            const entries = Array.isArray(parsed) ? parsed : Object.entries(parsed || {});
            for (const [k, v] of entries) {
                writeFlowVar(k, await resolveFlowUserVarValue(k, v, user, sourceType), alias ? `变量归属(${alias}:${user.name}).${sourceLabel}` : `用户(${user.name}).${sourceLabel}`, sourceNodeKey, {
                    alias,
                    overwriteUserVar: true
                });
            }
        } catch (e) {}
    };

    await loadEntries(user.headers, 'headers', 'Header');
    await loadEntries(user.params, 'params', 'Param');
    console.log(`[变量池] 用户(${user.name}) 变量已加载`, Object.keys(flowVarPool).join(', ') || '(无)');
}

// HTML转义
function showNodeDetail(nodeKey) {
    const node = findNode(nodeKey);
    if (!node) return;

    if (node.type === 'root') {
        const html = `
            <div class="detail-section">
                <h4>用户节点</h4>
                <pre class="detail-pre">${formatJson({
                    nodeKey: node.nodeKey,
                    status: node.status || 'pending',
                    testUserId: node.config.testUserId || 0,
                    userName: node.config.userName || '',
                    userAlias: node.config.userAlias || '',
                    varGroup: node.config.varGroup || '',
                    condition: node.config.condition || null
                })}</pre>
            </div>
            <div class="detail-section">
                <h4>当前变量池</h4>
                <pre class="detail-pre">${formatJson(getFlowVarSnapshot())}</pre>
            </div>
        `;
        openNodeDetailPanel(`用户节点 #${node.nodeKey}`, html);
        return;
    }

    const apiInfo = node.config.apiId ? getFlowApisForNode(node).find(a => a.id == node.config.apiId) : null;
    const dbCfg = isDbFlowNode(node) ? getDbNodeConfig(node) : null;

    if (!node.result) {
        const html = `
            <div class="detail-section">
                <h4>节点配置</h4>
                <pre class="detail-pre">${formatJson({
                    nodeKey: node.nodeKey,
                    type: node.type,
                    serviceId: getFlowNodeServiceId(node),
                    serviceName: getFlowServiceName(getFlowNodeServiceId(node)),
                    apiId: node.config.apiId,
                    apiUrl: node.config.apiUrl || (apiInfo ? apiInfo.url : ''),
                    httpMethod: node.type === 'api' ? getNodeHttpMethod(node) : (node.config.httpMethod || ''),
                    dbConnectionId: dbCfg ? dbCfg.dbConnectionId : undefined,
                    sql: dbCfg ? dbCfg.sql : undefined,
                    redisCommand: dbCfg ? dbCfg.command : undefined,
                    redisKey: dbCfg ? dbCfg.key : undefined,
                    description: node.config.description || '',
                    testUserId: node.config.testUserId || 0,
                    paramValues: safeParseJson(node.config.paramValues),
                    assertions: safeParseJson(node.config.assertions),
                    varExtract: safeParseJson(node.config.varExtract),
                    autoVarOutput: node.config.autoVarOutput === true,
                    varMapping: safeParseJson(node.config.varMapping),
                    userAlias: node.config.userAlias || '',
                    varGroup: node.config.varGroup || '',
                    joinPolicy: getNodeJoinPolicy(node),
                    executionMode: getNodeExecutionMode(node),
                    condition: node.config.condition || null
                })}</pre>
            </div>
            <div class="detail-section">
                <p style="color:#999">该节点还没有执行结果，运行测试流后会在这里显示请求值和响应值。</p>
            </div>
        `;
        openNodeDetailPanel(`节点 #${node.nodeKey} 详情`, html);
        return;
    }

    const r = normalizeExecutionResult(node.result);
    const fullApiUrl = isDbFlowNode(node) ? (dbCfg && dbCfg.sql ? dbCfg.sql : `${node.type.toUpperCase()} ${dbCfg && dbCfg.command ? dbCfg.command : ''} ${dbCfg && dbCfg.key ? dbCfg.key : ''}`.trim()) : (getNodeApiUrl(node) || '未知接口');
    const method = isDbFlowNode(node) ? node.type.toUpperCase() : getNodeHttpMethod(node);
    const statusLabel = isDbFlowNode(node) ? `DB ${r.dbType || node.type}` : `HTTP ${r.statusCode || '-'}`;
    flowJsonViewerRegistry = {};
    let html = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid #f0f0f0">
            <div style="min-width:0">
                <strong title="${escapeHtml(fullApiUrl)}">${escapeHtml(`${method} ${compactFlowUrl(fullApiUrl, 34, 22)}`)}</strong>
                <span style="margin-left:8px;padding:1px 6px;border-radius:3px;font-size:11px;color:#fff;background:${node.status==='success'?'#52c41a':node.status==='failed'?'#ff4d4f':node.status==='skipped'?'#999':'#faad14'}">${node.status}</span>
                <div style="margin-top:4px;font-size:11px;color:#666;word-break:break-all">${escapeHtml(fullApiUrl)}</div>
            </div>
            <div style="font-size:12px;color:#999">节点 ${node.nodeKey} | 耗时 ${r.duration || 0}ms | ${escapeHtml(statusLabel)}</div>
        </div>

        ${node.type === 'mysql' ? renderMysqlRequestSection(r.requestData) : renderFlowJsonSection('请求值', r.requestData)}
        ${node.type === 'mysql' ? renderMysqlResponseSection(r.responseData) : renderFlowJsonSection('响应值', r.responseData)}
    `;

    if (r.skippedReason) {
        html += `<div class="detail-section"><h4>跳过原因</h4>
            <pre style="background:#fafafa;padding:10px;border-radius:4px;font-size:12px;white-space:pre-wrap">${escapeHtml(r.skippedReason)}</pre></div>`;
    }

    if (r.assertions && r.assertions.length > 0) {
        html += `<div class="detail-section"><h4>断言结果</h4>`;
        r.assertions.forEach(a => {
            const color = a.passed ? '#52c41a' : '#ff4d4f';
            html += `<div style="padding:4px 8px;margin-bottom:4px;background:${a.passed ? '#f6ffed' : '#fff2f0'};border-radius:4px;font-size:12px;border-left:3px solid ${color}">
                ${a.passed ? '通过' : '失败'} ${escapeHtml(a.type || '')}${a.field ? `.${a.field}` : ''} = ${escapeHtml(String(a.expect))}
                <span style="color:${color};margin-left:6px">${a.passed ? '通过' : '失败: ' + escapeHtml(String(a.actual ?? ''))}</span>
            </div>`;
        });
        html += '</div>';
    }

    if (r.varExtracted && Object.keys(r.varExtracted).length > 0) {
        html += `<div class="detail-section"><h4>输出变量</h4>`;
        Object.entries(r.varExtracted).forEach(([k, v]) => {
            html += `<div style="padding:4px 8px;margin-bottom:4px;background:#e6f7ff;border-radius:4px;font-size:12px">
                <strong style="color:#0050b1">${k}</strong> = <span style="color:#666;word-break:break-all">${escapeHtml(typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>
            </div>`;
        });
        html += '</div>';
    }

    if (r.errorMsg) {
        html += `<div class="detail-section"><h4 style="color:#ff4d4f">错误信息</h4>
            <pre style="background:#fff2f0;padding:10px;border-radius:4px;font-size:12px;color:#ff4d4f;white-space:pre-wrap">${escapeHtml(r.errorMsg)}</pre></div>`;
    }

    openNodeDetailPanel(`节点 #${node.nodeKey} - ${method} ${compactFlowUrl(fullApiUrl, 22, 18)}`, html);
}

function renderFlowJsonSection(title, rawData) {
    if (rawData === null || rawData === undefined || rawData === '') {
        return `<div class="detail-section"><div class="detail-section-header"><h4>${title}</h4></div><p style="color:#999">无${title}</p></div>`;
    }
    const viewerKey = registerFlowJsonViewerData(title, rawData);
    return `
        <div class="detail-section">
            <div class="detail-section-header">
                <h4>${title}</h4>
                <button class="btn-default btn-sm" type="button" onclick="openFlowJsonViewerByKey('${viewerKey}')">View</button>
            </div>
            <pre class="detail-pre">${formatJson(rawData)}</pre>
        </div>
    `;
}

function renderMysqlRequestSection(rawData) {
    if (rawData === null || rawData === undefined || rawData === '') {
        return `<div class="detail-section"><div class="detail-section-header"><h4>请求值</h4></div><p style="color:#999">无请求值</p></div>`;
    }
    const data = normalizeFlowJsonViewerData(rawData);
    const viewerKey = registerFlowJsonViewerData('请求值', rawData);
    const sql = data && typeof data === 'object' ? (data.sql || '') : '';
    const params = data && typeof data === 'object' && Array.isArray(data.params) ? data.params : [];
    return `
        <div class="detail-section">
            <div class="detail-section-header">
                <h4>请求值</h4>
                <button class="btn-default btn-sm" type="button" onclick="openFlowJsonViewerByKey('${viewerKey}')">View</button>
            </div>
            <div class="mysql-detail-block">
                <div class="mysql-detail-label">SQL</div>
                <pre class="mysql-sql-preview">${escapeHtml(sql || '(未配置 SQL)')}</pre>
            </div>
            <div class="mysql-detail-block">
                <div class="mysql-detail-label">传入参数</div>
                ${renderMysqlParamsTable(params)}
            </div>
        </div>
    `;
}

function renderMysqlParamsTable(params) {
    if (!Array.isArray(params) || params.length === 0) {
        return '<div class="mysql-empty">无传入参数</div>';
    }
    return `
        <div class="mysql-table-wrap">
            <table class="mysql-result-table mysql-param-table">
                <thead>
                    <tr><th>#</th><th>类型</th><th>值</th></tr>
                </thead>
                <tbody>
                    ${params.map((value, index) => `
                        <tr>
                            <td>${index + 1}</td>
                            <td>${escapeHtml(getMysqlValueType(value))}</td>
                            <td>${renderMysqlCellValue(value)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;
}

function renderMysqlResponseSection(rawData) {
    if (rawData === null || rawData === undefined || rawData === '') {
        return `<div class="detail-section"><div class="detail-section-header"><h4>响应值</h4></div><p style="color:#999">无响应值</p></div>`;
    }
    const data = normalizeFlowJsonViewerData(rawData);
    const viewerKey = registerFlowJsonViewerData('响应值', rawData, 'mysql-result');
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return renderFlowJsonSection('响应值', rawData);
    }
    const rows = Array.isArray(data.rows) ? data.rows : null;
    const auxEntries = Object.entries(data).filter(([key]) => key !== 'rows');
    return `
        <div class="detail-section">
            <div class="detail-section-header">
                <h4>响应值</h4>
                <button class="btn-default btn-sm" type="button" onclick="openFlowJsonViewerByKey('${viewerKey}')">View</button>
            </div>
            ${renderMysqlAuxInfo(auxEntries)}
            ${rows ? renderMysqlRowsTable(rows) : '<div class="mysql-empty">该 SQL 未返回行数据</div>'}
        </div>
    `;
}

function renderMysqlAuxInfo(entries) {
    if (!entries.length) return '';
    return `
        <div class="mysql-aux-info">
            ${entries.map(([key, value]) => `
                <div class="mysql-aux-item">
                    <span>${escapeHtml(key)}</span>
                    <strong>${renderMysqlInlineValue(value)}</strong>
                </div>
            `).join('')}
        </div>
    `;
}

function renderMysqlRowsTable(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return '<div class="mysql-empty">查询结果为空</div>';
    }
    const columns = collectMysqlColumns(rows);
    if (columns.length === 0) {
        return '<div class="mysql-empty">查询结果没有可展示字段</div>';
    }
    return `
        <div class="mysql-table-wrap">
            <table class="mysql-result-table">
                <thead>
                    <tr>${columns.map(col => `<th>${escapeHtml(col)}</th>`).join('')}</tr>
                </thead>
                <tbody>
                    ${rows.map(row => `
                        <tr>
                            ${columns.map(col => `<td>${renderMysqlCellValue(row ? row[col] : undefined)}</td>`).join('')}
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;
}

function collectMysqlColumns(rows) {
    const columns = [];
    rows.forEach(row => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return;
        Object.keys(row).forEach(key => {
            if (!columns.includes(key)) columns.push(key);
        });
    });
    return columns;
}

function renderMysqlCellValue(value) {
    if (value === null) return '<span class="mysql-null">NULL</span>';
    if (value === undefined) return '<span class="mysql-null">-</span>';
    if (typeof value === 'object') {
        return `<code>${escapeHtml(JSON.stringify(value))}</code>`;
    }
    return escapeHtml(String(value));
}

function renderMysqlInlineValue(value) {
    if (value === null) return 'NULL';
    if (value === undefined) return '-';
    if (typeof value === 'object') return escapeHtml(JSON.stringify(value));
    return escapeHtml(String(value));
}

function getMysqlValueType(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    return typeof value;
}

function registerFlowJsonViewerData(title, rawData, viewType = 'json') {
    const key = 'json-viewer-' + (flowJsonViewerRegistrySeq++);
    flowJsonViewerRegistry[key] = {
        title,
        rawData,
        viewType
    };
    return key;
}

function openFlowJsonViewerByKey(key) {
    const item = flowJsonViewerRegistry[key];
    if (!item) return;
    openFlowJsonViewer(item.title, item.rawData, item.viewType || 'json');
}

function normalizeFlowJsonViewerData(rawData) {
    if (rawData === null || rawData === undefined || rawData === '') return null;
    if (typeof rawData === 'string') {
        try {
            return JSON.parse(rawData);
        } catch (e) {
            return rawData;
        }
    }
    return rawData;
}

function openFlowJsonViewer(title, rawData, viewType = 'json') {
    const modal = document.getElementById('flowJsonViewerModal');
    const titleEl = document.getElementById('flowJsonViewerTitle');
    const searchEl = document.getElementById('flowJsonViewerSearch');
    if (!modal || !titleEl || !searchEl) return;
    bindFlowJsonViewerEvents();
    flowJsonViewerState = {
        title: title || 'JSON 预览',
        data: normalizeFlowJsonViewerData(rawData),
        viewType
    };
    titleEl.textContent = flowJsonViewerState.title;
    searchEl.value = '';
    modal.style.display = 'flex';
    syncFlowJsonViewerToolbar();
    renderFlowJsonViewer();
    searchEl.focus();
}

function closeFlowJsonViewer() {
    const modal = document.getElementById('flowJsonViewerModal');
    if (modal) modal.style.display = 'none';
}

function bindFlowJsonViewerEvents() {
    const modal = document.getElementById('flowJsonViewerModal');
    if (!modal || modal.dataset.bound === '1') return;
    modal.dataset.bound = '1';
    modal.addEventListener('click', (event) => {
        if (event.target === modal) closeFlowJsonViewer();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (modal.style.display === 'flex') closeFlowJsonViewer();
    });
}

function renderFlowJsonViewer() {
    const bodyEl = document.getElementById('flowJsonViewerBody');
    const statsEl = document.getElementById('flowJsonViewerStats');
    const searchEl = document.getElementById('flowJsonViewerSearch');
    if (!bodyEl || !statsEl) return;

    const searchTerm = searchEl ? searchEl.value.trim().toLowerCase() : '';
    if (flowJsonViewerState.viewType === 'mysql-result') {
        renderMysqlResultViewer(bodyEl, statsEl, searchTerm);
        return;
    }
    const tree = buildFlowJsonNodeTree(flowJsonViewerState.data, 'root', '$', searchTerm, true);

    if (!tree) {
        bodyEl.innerHTML = '<div class="flow-json-empty">暂无可展示内容</div>';
        statsEl.textContent = '';
        return;
    }

    bodyEl.innerHTML = `<div class="flow-json-tree">${tree.html}</div>`;
    statsEl.textContent = searchTerm ?
        `搜索 "${searchEl.value.trim()}"，命中 ${tree.matchCount} 处，已自动展开相关节点。` :
        '支持搜索字段名、路径和内容值；也可以一键展开或折叠。';
}

function syncFlowJsonViewerToolbar() {
    const toolbar = document.querySelector('.flow-json-viewer-toolbar');
    if (!toolbar) return;
    const buttons = toolbar.querySelectorAll('button');
    const isMysqlResult = flowJsonViewerState.viewType === 'mysql-result';
    buttons.forEach((button) => {
        button.style.display = isMysqlResult ? 'none' : '';
    });
}

function renderMysqlResultViewer(bodyEl, statsEl, searchTerm) {
    const data = flowJsonViewerState.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        bodyEl.innerHTML = '<div class="flow-json-empty">暂无可展示内容</div>';
        statsEl.textContent = '';
        return;
    }
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const auxEntries = Object.entries(data).filter(([key]) => key !== 'rows');
    const filteredRows = filterMysqlRows(rows, searchTerm);
    bodyEl.innerHTML = `
        <div class="mysql-viewer-layout">
            ${renderMysqlAuxInfo(auxEntries)}
            ${renderMysqlRowsTable(filteredRows)}
        </div>
    `;
    if (!rows.length) {
        statsEl.textContent = '该 SQL 未返回行数据。';
        return;
    }
    statsEl.textContent = searchTerm ?
        `共 ${rows.length} 行，当前筛出 ${filteredRows.length} 行。` :
        `共 ${rows.length} 行数据。`;
}

function filterMysqlRows(rows, searchTerm) {
    if (!searchTerm) return rows;
    return rows.filter((row) => {
        if (!row || typeof row !== 'object') return false;
        return Object.entries(row).some(([key, value]) => {
            const haystack = `${key} ${value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)}`.toLowerCase();
            return haystack.includes(searchTerm);
        });
    });
}

function buildFlowJsonNodeTree(value, key, path, searchTerm, expanded) {
    const isArray = Array.isArray(value);
    const isObject = value && typeof value === 'object' && !isArray;
    const labelText = key === 'root' ? '$' : String(key);

    if (!isArray && !isObject) {
        const primitiveText = formatFlowJsonPrimitive(value);
        const matchSelf = isFlowJsonSearchHit(labelText, path, primitiveText, searchTerm);
        return {
            html: `
                <div class="flow-json-node root ${matchSelf ? 'match' : ''}">
                    <div class="flow-json-line">
                        <button class="flow-json-toggle empty" type="button">•</button>
                        <div>
                            ${key === 'root' ? '' : `<span class="flow-json-key">${highlightFlowJsonText(labelText, searchTerm)}</span>: `}
                            <span class="flow-json-value ${getFlowJsonValueClass(value)}">${highlightFlowJsonText(primitiveText, searchTerm)}</span>
                        </div>
                    </div>
                </div>
            `,
            matched: matchSelf,
            matchCount: matchSelf ? 1 : 0
        };
    }

    const entries = isArray ? value.map((item, index) => [index, item]) : Object.entries(value);
    let childrenHtml = '';
    let childMatched = false;
    let matchCount = 0;
    entries.forEach(([childKey, childValue]) => {
        const childPath = path === '$' ? `${path}.${childKey}` : `${path}.${childKey}`;
        const childTree = buildFlowJsonNodeTree(childValue, childKey, childPath, searchTerm, !searchTerm && expanded);
        childrenHtml += childTree.html;
        childMatched = childMatched || childTree.matched;
        matchCount += childTree.matchCount;
    });

    const selfText = `${labelText} ${isArray ? '[array]' : '{object}'}`;
    const selfMatched = isFlowJsonSearchHit(labelText, path, selfText, searchTerm);
    const matched = selfMatched || childMatched;
    if (selfMatched) matchCount += 1;
    const open = searchTerm ? matched : expanded;
    const bracketOpen = isArray ? '[' : '{';
    const bracketClose = isArray ? ']' : '}';
    const meta = isArray ? `${entries.length} items` : `${entries.length} keys`;

    return {
        html: `
            <div class="flow-json-node ${key === 'root' ? 'root' : ''} ${matched ? 'match' : ''} ${open ? '' : 'collapsed'}" data-json-node="1">
                <div class="flow-json-line">
                    <button class="flow-json-toggle" type="button" onclick="toggleFlowJsonNode(this)">${open ? '▼' : '▶'}</button>
                    <div>
                        ${key === 'root' ? `<span class="flow-json-key">${highlightFlowJsonText(labelText, searchTerm)}</span>` : `<span class="flow-json-key">${highlightFlowJsonText(labelText, searchTerm)}</span>: `}
                        <span class="flow-json-meta">${bracketOpen} ${meta}</span>
                    </div>
                </div>
                <div class="flow-json-children">
                    ${childrenHtml || '<div class="flow-json-empty">(empty)</div>'}
                </div>
                <div class="flow-json-line">
                    <button class="flow-json-toggle empty" type="button">•</button>
                    <div class="flow-json-meta">${bracketClose}</div>
                </div>
            </div>
        `,
        matched,
        matchCount
    };
}

function toggleFlowJsonNode(button) {
    const node = button && button.closest('[data-json-node="1"]');
    if (!node) return;
    const collapsed = node.classList.toggle('collapsed');
    button.textContent = collapsed ? '▶' : '▼';
}

function setFlowJsonNodesCollapsed(collapsed) {
    const bodyEl = document.getElementById('flowJsonViewerBody');
    if (!bodyEl) return;
    bodyEl.querySelectorAll('[data-json-node="1"]').forEach((node, index) => {
        if (index === 0) return;
        node.classList.toggle('collapsed', collapsed);
        const button = node.querySelector('.flow-json-toggle');
        if (button) button.textContent = collapsed ? '▶' : '▼';
    });
}

function expandAllFlowJsonNodes() {
    setFlowJsonNodesCollapsed(false);
}

function collapseAllFlowJsonNodes() {
    setFlowJsonNodesCollapsed(true);
}

function isFlowJsonSearchHit(label, path, text, searchTerm) {
    if (!searchTerm) return false;
    return [label, path, text].some(item => String(item || '').toLowerCase().includes(searchTerm));
}

function highlightFlowJsonText(text, searchTerm) {
    const safeText = escapeHtml(text);
    if (!searchTerm) return safeText;
    const lower = String(text || '').toLowerCase();
    const token = searchTerm.toLowerCase();
    let cursor = 0;
    let html = '';
    let index = lower.indexOf(token, cursor);
    while (index !== -1) {
        html += escapeHtml(String(text).slice(cursor, index));
        html += `<span class="flow-json-highlight">${escapeHtml(String(text).slice(index, index + token.length))}</span>`;
        cursor = index + token.length;
        index = lower.indexOf(token, cursor);
    }
    html += escapeHtml(String(text).slice(cursor));
    return html;
}

function formatFlowJsonPrimitive(value) {
    if (typeof value === 'string') return `"${value}"`;
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';
    return String(value);
}

function getFlowJsonValueClass(value) {
    if (value === null) return 'null';
    if (typeof value === 'number') return 'number';
    if (typeof value === 'boolean') return 'boolean';
    return 'string';
}

function openNodeDetailPanel(title, html) {
    const panel = document.getElementById('nodeDetailPanel');
    const titleEl = document.getElementById('nodeDetailTitle');
    const bodyEl = document.getElementById('nodeDetailBody');
    if (!panel || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.innerHTML = html;
    panel.classList.add('is-open');
    panel.style.display = 'flex';
}

function clearNodeDetailPanel() {
    const panel = document.getElementById('nodeDetailPanel');
    const titleEl = document.getElementById('nodeDetailTitle');
    const bodyEl = document.getElementById('nodeDetailBody');
    if (!panel || !titleEl || !bodyEl) return;
    titleEl.textContent = '节点详情';
    bodyEl.innerHTML = '<div style="color:#999;font-size:12px;line-height:1.7">点击中间区域的测试节点后，这里会显示节点配置、请求值和响应值。</div>';
    panel.classList.add('is-open');
    panel.style.display = 'flex';
}

function closeNodeDetailPanel() {
    clearNodeDetailPanel();
}

function legacyFormatJson(str) {
    try {
        const obj = typeof str === 'string' ? JSON.parse(str) : str;
        return escapeHtml(JSON.stringify(obj, null, 2));
    } catch (e) {
        return escapeHtml(str);
    }
}

function safeParseJson(str) {
    if (!str) return null;
    try {
        return JSON.parse(str);
    } catch (e) {
        return str;
    }
}

async function persistFlowExecutionResults() {
    if (!currentFlowId) return;

    const nodes = flowNodes.map((node) => ({
        nodeKey: node.nodeKey,
        lastStatus: node.status || '',
        lastResult: node.result ? JSON.stringify(node.result) : ''
    }));

    await api('POST', `/test-flows/${currentFlowId}/execution-results`, {
        nodes
    });
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escapeJsString(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(/</g, '\\x3c');
}

async function submitFlowImport() {
    try {
        clearFlowImportError();
        const payload = parseFlowImportTextarea();
        validateFlowImportData(payload);
        const result = await api('POST', `/test-flows/import?serviceId=${flowServiceId}`, payload);
        document.getElementById('flowImportModal').style.display = 'none';
        if (Array.isArray(result.items) && result.items.length > 0) {
            const last = result.items[result.items.length - 1];
            currentFlowId = last.id;
            currentFlowName = last.name;
            await loadFlow(last.id);
            toast(`已导入 ${result.items.length} 条测试流`, true);
            return;
        }
        currentFlowId = result.id;
        currentFlowName = result.name;
        await loadFlow(result.id);
        toast(`已导入 ${result.name}`, true);
    } catch (err) {
        showFlowImportError(err);
        toast('导入失败: ' + err.message, false);
    }
}

function clearFlowImportError() {
    const box = document.getElementById('flowImportErrorBox');
    const text = document.getElementById('flowImportErrorText');
    if (box) box.style.display = 'none';
    if (text) text.textContent = '';
}

function buildFlowImportErrorForAI(err) {
    const details = err && err.details;
    if (!details) {
        return err && err.message ? err.message : '';
    }
    return JSON.stringify({
        errorCode: err.code || 'FLOW_IMPORT_FAILED',
        error: err.message,
        aiPrompt: details.aiPrompt,
        missingApi: {
            nodeKey: details.nodeKey,
            apiUrl: details.apiUrl,
            normalizedApiUrl: details.normalizedApiUrl,
            httpMethod: details.httpMethod,
            serviceId: details.serviceId
        },
        candidateQuality: details.candidateQuality,
        searchTerms: details.searchTerms || [],
        candidates: details.candidates || [],
        schemaPath: details.schemaPath,
        suggestedSchemaPaths: details.suggestedSchemaPaths || [],
        schemaUsage: details.schemaUsage
    }, null, 2);
}

function showFlowImportError(err) {
    const box = document.getElementById('flowImportErrorBox');
    const text = document.getElementById('flowImportErrorText');
    if (!box || !text) return;
    const content = buildFlowImportErrorForAI(err);
    if (!content) return;
    text.textContent = content;
    box.style.display = 'block';
}

async function copyFlowImportErrorForAI() {
    const text = document.getElementById('flowImportErrorText');
    const content = text ? text.textContent.trim() : '';
    if (!content) {
        toast('没有可复制的错误信息', false);
        return;
    }
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(content);
        } else {
            const textarea = document.createElement('textarea');
            textarea.value = content;
            textarea.style.position = 'fixed';
            textarea.style.left = '-9999px';
            document.body.appendChild(textarea);
            textarea.focus();
            textarea.select();
            document.execCommand('copy');
            textarea.remove();
        }
        toast('错误信息已复制', true);
    } catch (err) {
        toast('复制失败: ' + err.message, false);
    }
}

function parseFlowImportTextarea() {
    const textarea = document.getElementById('flowImportTextarea');
    if (!textarea || !textarea.value.trim()) {
        throw new Error('请填写测试流 JSON');
    }
    return JSON.parse(textarea.value);
}

function validateFlowImportData(data) {
    const items = Array.isArray(data) ? data : [data];
    if (!items.length || items.some(item => !item || item.type !== 'probe-center-test-flow')) {
        throw new Error('无效的测试流文件');
    }
}

function createDefaultFlowCondition() {
    return {
        enabled: true,
        field: '',
        op: '==',
        value: ''
    };
}

function normalizeFlowCondition(condition) {
    const next = createDefaultFlowCondition();
    if (!condition || typeof condition !== 'object') return next;
    next.enabled = condition.enabled !== false;
    next.field = String(condition.field || '').trim();
    next.op = condition.op === '=' ? '==' : (condition.op || '==');
    next.value = condition.value == null ? '' : String(condition.value);
    return next;
}

function serializeFlowCondition(condition) {
    const normalized = normalizeFlowCondition(condition);
    if (normalized.enabled && !normalized.field) return '';
    return JSON.stringify(normalized);
}

function createDefaultEdgeCondition() {
    return {
        enabled: true,
        field: '',
        op: '==',
        value: ''
    };
}

function normalizeFlowEdgeCondition(condition) {
    return normalizeFlowCondition(condition || createDefaultEdgeCondition());
}

function serializeFlowEdgeCondition(condition) {
    return serializeFlowCondition(normalizeFlowEdgeCondition(condition));
}

function buildFlowEdgeKey(fromKey, toKey, edgeType = '') {
    return `${fromKey}__${toKey}__${edgeType || ''}`;
}

function getFlowEdgeConditionBadge(condition) {
    const normalized = normalizeFlowEdgeCondition(condition);
    if (!normalized.enabled) return 'OFF';
    if (normalized.field) return 'IF';
    return 'ON';
}

function hasNodeCondition(node) {
    const condition = normalizeFlowCondition(node && node.config ? node.config.condition : null);
    return !condition.enabled || !!condition.field;
}

function getNodeConditionBadge(node) {
    const condition = normalizeFlowCondition(node && node.config ? node.config.condition : null);
    if (!condition.enabled) return 'OFF';
    if (condition.field) return 'IF';
    return '';
}

function renderFlowConditionEditor(condition) {
    const normalized = normalizeFlowCondition(condition);
    return `
        <div class="form-group" style="margin-bottom:16px;padding:12px;background:#fffbe6;border:1px solid #ffe58f;border-radius:4px">
            <label style="font-weight:600;color:#ad6800;display:block;margin-bottom:8px">执行条件</label>
            <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:#333;margin-bottom:10px">
                <input type="checkbox" id="condEnabled" ${normalized.enabled ? 'checked' : ''}>
                <span>手动启用该节点</span>
            </label>
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
                <input type="text" id="condField" placeholder="变量名（可选）" value="${escapeHtml(normalized.field)}"
                       style="flex:1;min-width:120px;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
                <select id="condOp" style="padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
                    <option value="==" ${normalized.op === '==' ? 'selected' : ''}>== (等于)</option>
                    <option value="!=" ${normalized.op === '!=' ? 'selected' : ''}>!= (不等于)</option>
                    <option value="contains" ${normalized.op === 'contains' ? 'selected' : ''}>contains (包含)</option>
                    <option value="exists" ${normalized.op === 'exists' ? 'selected' : ''}>exists (存在)</option>
                </select>
                <input type="text" id="condValue" placeholder="期望值" value="${escapeHtml(normalized.value)}"
                       style="flex:1;min-width:120px;padding:5px 8px;border:1px solid #d9d9d9;border-radius:4px;font-size:12px">
            </div>
            <small style="color:#999">关闭开关时节点会直接跳过。填写变量名后，会在变量条件满足时才执行。</small>
        </div>
    `;
}

function collectFlowConditionFromEditor() {
    const enabledEl = document.getElementById('condEnabled');
    const fieldEl = document.getElementById('condField');
    const opEl = document.getElementById('condOp');
    const valueEl = document.getElementById('condValue');
    return normalizeFlowCondition({
        enabled: enabledEl ? enabledEl.checked : true,
        field: fieldEl ? fieldEl.value.trim() : '',
        op: opEl ? opEl.value : '==',
        value: valueEl ? valueEl.value.trim() : ''
    });
}
