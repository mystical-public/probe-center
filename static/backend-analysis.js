const backendState = {
    ready: false, panel: 'overview', projects: [], snapshots: [], services: [],
    projectId: 0, snapshotId: 0, graphs: {}, positions: {}, selectedServiceId: 0,
    camera: { x: 0, y: 0, zoom: 1 }, cameraReady: false, worldSize: { width: 1200, height: 800 },
    semanticLevel: 'package', selectedKey: '', selectedKeys: [], dfsDepth: 1, edgeOpacity: .72, poller: null
};

async function initBackendAnalysisPage() {
    if (!backendState.ready) {
        backendState.ready = true;
        backendBindViewport();
        await backendLoadProjects();
    } else {
        backendRender();
    }
}

async function backendLoadProjects() {
    backendState.projects = await api('GET', '/backend-analysis/projects');
    backendProjectOptions();
    if (backendState.projects.length) await backendSelectProject(backendState.projectId || backendState.projects[0].id);
    else backendRender();
}

function backendProjectOptions() {
    document.getElementById('backendProjectSelect').innerHTML = backendState.projects.map(p => `<option value="${p.id}">${backendEsc(p.name)}</option>`).join('') || '<option value="">暂无项目</option>';
}

async function backendSelectProject(id) {
    backendState.projectId = Number(id) || 0;
    document.getElementById('backendProjectSelect').value = String(id);
    backendState.snapshots = id ? await api('GET', `/backend-analysis/projects/${id}/snapshots`) : [];
    document.getElementById('backendSnapshotSelect').innerHTML = backendState.snapshots.map(v => `<option value="${v.id}">v${v.versionNo} ${backendEsc(v.name)} · ${v.status}</option>`).join('') || '<option value="">暂无分析版本</option>';
    await backendSelectSnapshot(backendState.snapshots[0]?.id || 0);
}

async function backendSelectSnapshot(id) {
    backendState.snapshotId = Number(id) || 0;
    backendState.graphs = {};
    backendResetCamera();
    if (id) document.getElementById('backendSnapshotSelect').value = String(id);
    await backendLoadPanel();
    backendSchedulePoll();
}

async function backendLoadPanel() {
    if (!backendState.snapshotId) return backendRender();
    const view = backendState.panel === 'overview' ? 'module' : backendState.panel;
    if (backendState.panel === 'module') {
        const missing = ['module', 'class', 'method'].filter(level => !backendState.graphs[level]);
        const loaded = await Promise.all(missing.map(level => api('GET', `/backend-analysis/snapshots/${backendState.snapshotId}/panels/${level}`)));
        missing.forEach((level, index) => backendState.graphs[level] = loaded[index]);
    } else if (!backendState.graphs[view]) {
        backendState.graphs[view] = await api('GET', `/backend-analysis/snapshots/${backendState.snapshotId}/panels/${view}`);
    }
    backendRender();
}

async function backendSwitchPanel(panel, button) {
    backendState.panel = panel;
    backendResetCamera();
    document.querySelectorAll('.backend-panels button[data-panel]').forEach(b => b.classList.toggle('active', b === button));
    backendCloseCreators();
    await backendLoadPanel();
}

async function backendReload() {
    backendState.graphs = {};
    backendResetCamera();
    if (backendState.projectId) await backendSelectProject(backendState.projectId);
    else await backendLoadProjects();
}

function backendSchedulePoll() {
    clearTimeout(backendState.poller);
    const current = backendState.snapshots.find(s => s.id === backendState.snapshotId);
    if (current?.status === 'RUNNING') backendState.poller = setTimeout(() => backendSelectProject(backendState.projectId), 1800);
}

async function backendOpenProjectCreator() {
    backendState.services = await api('GET', '/services');
    backendState.selectedServiceId = 0;
    backendRenderServiceCards();
    backendShowCreator('backendCreator');
}

function backendRenderServiceCards() {
    const used = new Set(backendState.projects.map(p => p.serviceId));
    document.getElementById('backendServiceCards').innerHTML = backendState.services.map(s => `<button class="backend-service-card ${used.has(s.id) ? 'used' : ''}" onclick="backendChooseService(${s.id})" ${used.has(s.id) ? 'disabled' : ''}><span>${backendEsc(s.name.slice(0, 2).toUpperCase())}</span><strong>${backendEsc(s.name)}</strong><small>${used.has(s.id) ? '已建立分析项目' : '点击选择此服务'}</small></button>`).join('') || '<p>暂无可用服务，请先在服务管理中创建服务并配置代码仓库。</p>';
}

function backendChooseService(id) {
    backendState.selectedServiceId = id;
    document.querySelectorAll('.backend-service-card').forEach(x => x.classList.toggle('selected', Number(x.getAttribute('onclick')?.match(/\d+/)?.[0]) === id));
    document.getElementById('backendCreatorHint').textContent = `已选择：${backendState.services.find(s => s.id === id)?.name || ''}`;
}

async function backendConfirmProject() {
    if (!backendState.selectedServiceId) return toast('请选择一个服务', false);
    await api('POST', '/backend-analysis/projects', { serviceId: backendState.selectedServiceId });
    backendCloseCreators();
    await backendLoadProjects();
    toast('分析项目已创建', true);
}

function backendOpenSnapshotCreator() {
    if (!backendState.projectId) return toast('请先新建分析项目', false);
    document.getElementById('backendSnapshotName').value = `分析版本 ${backendState.snapshots.length + 1}`;
    document.getElementById('backendSourceRoot').value = '';
    backendShowCreator('backendSnapshotCreator');
}

async function backendConfirmSnapshot() {
    const name = document.getElementById('backendSnapshotName').value.trim();
    const sourceRoot = document.getElementById('backendSourceRoot').value.trim();
    if (!name) return toast('请输入版本名称', false);
    await api('POST', `/backend-analysis/projects/${backendState.projectId}/snapshots`, { name, sourceRoot });
    backendCloseCreators();
    await backendSelectProject(backendState.projectId);
    toast('分析任务已启动', true);
}

function backendShowCreator(id) {
    document.getElementById('backendOverview').style.display = 'none';
    document.getElementById('backendGraphPanel').style.display = 'none';
    document.getElementById('backendCreator').style.display = id === 'backendCreator' ? 'flex' : 'none';
    document.getElementById('backendSnapshotCreator').style.display = id === 'backendSnapshotCreator' ? 'flex' : 'none';
}

function backendCloseCreators() {
    document.getElementById('backendCreator').style.display = 'none';
    document.getElementById('backendSnapshotCreator').style.display = 'none';
    backendRender();
}

function backendRender() {
    const graph = backendState.graphs[backendState.panel === 'overview' ? 'module' : backendState.panel];
    const snapshot = backendState.snapshots.find(s => s.id === backendState.snapshotId);
    document.getElementById('backendStatus').textContent = snapshot ? `${snapshot.status} · ${snapshot.relationCount || 0} 条关系 · ${snapshot.methodCount || 0} 个方法` : '请选择或新建分析项目';
    document.getElementById('backendCreator').style.display = 'none';
    document.getElementById('backendSnapshotCreator').style.display = 'none';
    document.getElementById('backendOverview').style.display = backendState.panel === 'overview' ? 'grid' : 'none';
    document.getElementById('backendGraphPanel').style.display = backendState.panel === 'overview' ? 'none' : 'grid';
    if (backendState.panel === 'overview') backendRenderOverview(graph);
    else backendRenderGraph(graph);
}

function backendRenderOverview(graph) {
    const box = document.getElementById('backendOverview'), s = graph?.snapshot || {};
    const packages = (graph?.nodes || []).filter(n => n.nodeType === 'PACKAGE');
    const dependencies = (graph?.edges || []).filter(e => e.relationType === 'IMPORT');
    const frequencies = packages.map(n => backendNodeTraffic(n, dependencies));
    const min = Math.min(...frequencies, 0), max = Math.max(...frequencies, 1);
    const hot = [...packages].sort((a, b) => backendNodeTraffic(b, dependencies) - backendNodeTraffic(a, dependencies)).slice(0, 14);
    const deps = [...dependencies].sort((a, b) => b.totalCount - a.totalCount).slice(0, 8);
    const overviewLayout = backendOverviewBubbleLayout(hot.map((n, i) => {
        const traffic = backendNodeTraffic(n, dependencies);
        const ratio = max === min ? .5 : (traffic - min) / (max - min);
        return { node: n, tone: backendTone(n.layerType, i)[0], size: 74 + Math.sqrt(ratio) * 96, traffic };
    }), 700, 280);
    box.innerHTML = `<section class="backend-hero"><div><small>PROJECT OVERVIEW</small><h2>${backendEsc(backendState.projects.find(p => p.id === backendState.projectId)?.name || '代码事实分析')}</h2><p>模块面积按照调用频率自动调整。</p></div><button onclick="backendOpenSnapshotCreator()">重新分析</button></section>
        <section class="backend-metrics">${[['包', s.packageCount], ['类', s.classCount], ['方法', s.methodCount], ['关系', s.relationCount], ['异常关系', s.abnormalRelationCount], ['源文件', s.fileCount]].map(x => `<article><span>${x[0]}</span><strong>${x[1] || 0}</strong></article>`).join('')}</section>
        <section class="backend-overview-card"><h3>模块频率分布</h3><div class="backend-bubbles" style="height:${overviewLayout.height}px">${overviewLayout.items.map(item => `<button style="--size:${item.size}px;--tone:${item.tone};left:${item.x}px;top:${item.y}px" onclick="backendOpenModule()"><b>${backendEsc(item.node.simpleName)}</b><small>${item.traffic} 次 · ${item.node.classCount} 类</small></button>`).join('') || '<p>暂无模块数据</p>'}</div></section>
        <section class="backend-overview-card"><h3>高频依赖</h3><div class="backend-top-links">${deps.map(e => `<div><b>${backendEsc(backendShort(e.fromKey))}</b><span>${e.totalCount} 次 →</span><b>${backendEsc(backendShort(e.toKey))}</b></div>`).join('') || '<p>暂无关系数据</p>'}</div></section>`;
}

async function backendOpenModule() {
    const button = document.querySelector('.backend-panels button[data-panel="module"]');
    await backendSwitchPanel('module', button);
}

function backendRenderGraph(graph) {
    if (backendState.panel === 'module') graph = backendSemanticGraph();
    const nodes = graph?.nodes || [];
    document.getElementById('backendPrecisionControl').style.display = backendState.panel === 'module' ? 'grid' : 'none';
    document.getElementById('backendPrecision').value = { package: 1, class: 2, method: 3 }[backendState.semanticLevel];
    document.getElementById('backendEmpty').style.display = nodes.length ? 'none' : 'grid';
    document.getElementById('backendGraphHint').textContent = backendState.panel === 'module' ? `服务依赖图 · 当前精度：${backendSemanticLevelName()} · 左键锁定，右键释放` : backendState.panel === 'inheritance' ? '类继承与接口实现关系 · 左键锁定，右键释放' : '高调用节点居中 · 左键锁定，右键释放';
    if (backendState.panel === 'module') backendRenderPackageGraph(graph);
    else backendRenderNodeGraph(graph);
    backendApplyCamera();
    if (!backendState.cameraReady && nodes.length) requestAnimationFrame(backendFitGraph);
}

function backendSemanticGraph() {
    return backendState.graphs[backendState.semanticLevel === 'package' ? 'module' : backendState.semanticLevel];
}

function backendSemanticLevelName() {
    return { package: '包', class: '类', method: '方法' }[backendState.semanticLevel] || '包';
}

function backendSetPrecision(value) {
    const level = { 1: 'package', 2: 'class', 3: 'method' }[Number(value)] || 'package';
    if (level === backendState.semanticLevel) return;
    backendState.semanticLevel = level;
    backendState.positions = {}; backendReleaseLock(false); backendState.cameraReady = false;
    backendRenderGraph(backendSemanticGraph());
}

function backendRenderPackageGraph(graph) {
    const level = backendState.semanticLevel;
    if (level === 'package') {
        backendLayoutPackagesByCentrality(graph);
        backendRenderSimpleNodes(graph, level);
        return;
    }
    backendRenderNestedServiceGraph(level);
}

function backendRenderNestedServiceGraph(level) {
    const packageGraph = backendState.graphs.module || { nodes: [], edges: [] };
    const classGraph = backendState.graphs.class || { nodes: [], edges: [] };
    const methodGraph = backendState.graphs.method || { nodes: [], edges: [] };
    const box = document.getElementById('backendNodes'), svg = document.getElementById('backendEdges');
    box.innerHTML = ''; svg.innerHTML = ''; backendState.positions = {};
    const completeClasses = backendCompleteClasses(classGraph.nodes, methodGraph.nodes);
    const classesByPackage = backendGroupBy(completeClasses, 'parentKey');
    const methodsByClass = backendGroupBy(methodGraph.nodes, 'parentKey');
    const packages = backendCompletePackages(packageGraph.nodes, completeClasses).filter(pkg => classesByPackage[pkg.key]?.length);
    const packageSizes = Object.fromEntries(packages.map(pkg => {
        const classes = classesByPackage[pkg.key] || [];
        const size = level === 'class' ? backendClassPackageSize(classes.length) : backendMethodPackageSize(classes, methodsByClass);
        return [pkg.key, size];
    }));
    const packagePositions = backendCentralityPackagePositions(packages, packageGraph.edges || [], packageSizes, 2250, 1650);
    packages.forEach((pkg, index) => {
        const classes = classesByPackage[pkg.key] || [];
        const size = packageSizes[pkg.key];
        const packagePos = { x: packagePositions[pkg.key].x, y: packagePositions[pkg.key].y, w: size.w, h: size.h };
        backendState.positions[pkg.key] = packagePos;
        const tone = backendTone(pkg.layerType, index), el = document.createElement('section');
        el.className = 'backend-group backend-package-group'; el.dataset.key = pkg.key;
        el.style.cssText = `left:${packagePos.x}px;top:${packagePos.y}px;width:${packagePos.w}px;height:${packagePos.h}px;--tone:${tone[0]};--wash:${tone[1]}`;
        el.innerHTML = `<header><b>${backendEsc(pkg.simpleName)}</b><span>${classes.length} 类 · ${pkg.methodCount || 0} 方法</span></header><div class="backend-group-body"></div>`;
        const childKeys = level === 'class' ? classes.map(c => c.key) : backendNestedKeys(classes, methodsByClass);
        const activeGraph = level === 'class' ? classGraph : methodGraph;
        el.onclick = event => { if (!event.target.closest('.backend-leaf,.backend-class-group')) { event.stopPropagation(); backendHighlightSelection(pkg.key, childKeys, activeGraph) } };
        backendBindGroupDrag(el, pkg.key, childKeys, activeGraph);
        box.appendChild(el);
        const body = el.querySelector('.backend-group-body');
        if (level === 'class') backendFillClasses(body, classes, packagePos, classGraph);
        else backendFillClassMethods(body, classes, methodsByClass, packagePos, methodGraph);
    });
    const activeGraph = level === 'class' ? classGraph : methodGraph;
    backendRedrawSimpleEdges(activeGraph); backendSetWorldSize();
}

function backendCompleteClasses(classes, methods) {
    const result = [...(classes || [])], existing = new Set(result.map(cls => cls.key));
    (methods || []).forEach(method => {
        if (!method.parentKey || existing.has(method.parentKey)) return;
        const split = method.parentKey.lastIndexOf('.');
        result.push({
            key: method.parentKey,
            parentKey: split > 0 ? method.parentKey.slice(0, split) : '',
            name: method.parentKey,
            simpleName: method.parentKey.endsWith('.__functions__') ? '包函数' : backendShort(method.parentKey),
            nodeType: 'CLASS',
            layerType: 'UNKNOWN'
        });
        existing.add(method.parentKey);
    });
    return result;
}

function backendCompletePackages(packages, classes) {
    const result = [...(packages || [])], existing = new Set(result.map(pkg => pkg.key));
    (classes || []).forEach(cls => {
        if (!cls.parentKey || existing.has(cls.parentKey)) return;
        result.push({
            key: cls.parentKey,
            name: cls.parentKey,
            simpleName: backendShort(cls.parentKey),
            nodeType: 'PACKAGE',
            layerType: 'UNKNOWN',
            methodCount: 0
        });
        existing.add(cls.parentKey);
    });
    return result;
}

function backendGroupBy(items, field) {
    const result = {};
    (items || []).forEach(item => (result[item[field]] ??= []).push(item));
    return result;
}

function backendClassPackageSize(count) {
    const size = backendCentralitySize(count, 164, 70, 18);
    return { w: 32 + size.w, h: 72 + size.h };
}

function backendMethodPackageSize(classes, methodsByClass) {
    const classSizes = classes.map(c => backendClassMethodSize((methodsByClass[c.key] || []).length));
    const maxW = Math.max(240, ...classSizes.map(s => s.w)), maxH = Math.max(120, ...classSizes.map(s => s.h));
    const size = backendCentralitySize(classes.length, maxW, maxH, 18);
    return { w: 32 + size.w, h: 72 + size.h, classW: maxW, classH: maxH };
}

function backendClassMethodSize(count) {
    const size = backendCentralitySize(Math.max(1, count), 140, 52, 12);
    return { w: 24 + size.w, h: 56 + size.h };
}

function backendCentralitySize(count, nodeWidth, nodeHeight, gap) {
    let ring = 0, capacity = 1;
    while (capacity < Math.max(1, count)) {
        ring++;
        capacity += ring * 6;
    }
    return {
        w: nodeWidth + ring * 2 * (nodeWidth + gap),
        h: nodeHeight + ring * 2 * (nodeHeight + gap)
    };
}

function backendOverviewBubbleLayout(items, width, height) {
    if (!items.length) return { items: [], height };
    const placed = [...items].sort((a, b) => b.size - a.size).map((item, index) => ({
        ...item,
        x: Math.max(0, width / 2 + Math.cos(index * 1.11) * Math.min(width * .28, index * 14) - item.size / 2),
        y: Math.max(0, height / 2 + Math.sin(index * 1.11) * Math.min(height * .22, index * 11) - item.size / 2)
    }));
    backendRelaxRectangles(placed, width, height, 70, 50);
    return { items: placed, height: Math.ceil(Math.max(height, ...placed.map(item => item.y + item.size + 10))) };
}

function backendCentralityPackagePositions(nodes, edges, sizes, width, height) {
    const avgW = Math.round(nodes.reduce((sum, node) => sum + (sizes[node.key]?.w || 0), 0) / Math.max(1, nodes.length)) || 360;
    const avgH = Math.round(nodes.reduce((sum, node) => sum + (sizes[node.key]?.h || 0), 0) / Math.max(1, nodes.length)) || 260;
    const anchors = backendCentralityPositions(nodes, edges, width, height, avgW, avgH, 180);
    const placed = nodes.map(node => ({
        key: node.key,
        w: sizes[node.key].w,
        h: sizes[node.key].h,
        anchorX: anchors[node.key].x + avgW / 2,
        anchorY: anchors[node.key].y + avgH / 2,
        x: anchors[node.key].x + (avgW - sizes[node.key].w) / 2,
        y: anchors[node.key].y + (avgH - sizes[node.key].h) / 2
    }));
    backendRelaxRectangles(placed, width, height, 110, 80);
    return Object.fromEntries(placed.map(item => [item.key, { x: item.x, y: item.y }]));
}

function backendRelaxRectangles(items, width, height, padX = 30, padY = 24) {
    for (let round = 0; round < 160; round++) {
        items.forEach(item => {
            item.w = item.w || item.size || 0;
            item.h = item.h || item.size || 0;
            if (item.anchorX != null) {
                item.x += (item.anchorX - (item.x + item.w / 2)) * .035;
                item.y += (item.anchorY - (item.y + item.h / 2)) * .035;
            }
        });
        for (let i = 0; i < items.length; i++) {
            for (let j = i + 1; j < items.length; j++) {
                const a = items[i], b = items[j];
                const overlapX = Math.min(a.x + a.w + padX, b.x + b.w + padX) - Math.max(a.x - padX, b.x - padX);
                const overlapY = Math.min(a.y + a.h + padY, b.y + b.h + padY) - Math.max(a.y - padY, b.y - padY);
                if (overlapX <= 0 || overlapY <= 0) continue;
                const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
                const vx = ax - bx || (i % 2 ? 1 : -1), vy = ay - by || (j % 2 ? 1 : -1);
                const len = Math.hypot(vx, vy) || 1;
                const push = Math.max(overlapX, overlapY) * .08;
                a.x += vx / len * push; a.y += vy / len * push;
                b.x -= vx / len * push; b.y -= vy / len * push;
            }
        }
        items.forEach(item => {
            item.x = Math.max(24, Math.min(width - item.w - 24, item.x));
            item.y = Math.max(24, Math.min(height - item.h - 24, item.y));
        });
    }
}

function backendFillClasses(body, classes, packagePos, graph) {
    const classKeys = new Set(classes.map(node => node.key));
    const localEdges = (graph?.edges || []).filter(edge => classKeys.has(edge.fromKey) && classKeys.has(edge.toKey));
    const localPositions = backendCentralityPositions(classes, localEdges, packagePos.w - 32, packagePos.h - 72, 164, 70, 10);
    classes.forEach(node => {
        const local = localPositions[node.key], x = 16 + local.x, y = 14 + local.y;
        backendState.positions[node.key] = { x: packagePos.x + x, y: packagePos.y + 48 + y, w: 164, h: 70 };
        body.appendChild(backendLeafNode(node, graph, x, y, 164, 70));
    });
}

function backendFillClassMethods(body, classes, methodsByClass, packagePos, graph) {
    const packageSize = backendMethodPackageSize(classes, methodsByClass);
    const parentByMethod = {};
    Object.entries(methodsByClass).forEach(([classKey, methods]) => methods.forEach(method => parentByMethod[method.key] = classKey));
    const classEdges = (graph?.edges || []).map(edge => ({
        fromKey: parentByMethod[edge.fromKey],
        toKey: parentByMethod[edge.toKey],
        totalCount: edge.totalCount
    })).filter(edge => edge.fromKey && edge.toKey && edge.fromKey !== edge.toKey);
    const classPositions = backendCentralityPositions(classes, classEdges, packagePos.w - 32, packagePos.h - 72, packageSize.classW, packageSize.classH, 16);
    classes.forEach(cls => {
        const local = classPositions[cls.key], x = 16 + local.x, y = 14 + local.y;
        const classPos = { x: packagePos.x + x, y: packagePos.y + 48 + y, w: packageSize.classW, h: packageSize.classH };
        backendState.positions[cls.key] = classPos;
        const group = document.createElement('section'); group.className = 'backend-group backend-class-group'; group.dataset.key = cls.key;
        group.style.cssText = `left:${x}px;top:${y}px;width:${classPos.w}px;height:${classPos.h}px`;
        group.innerHTML = `<header><b>${backendEsc(cls.simpleName)}</b><span>${(methodsByClass[cls.key] || []).length} 方法</span></header><div class="backend-group-body"></div>`;
        const methods = methodsByClass[cls.key] || [];
        group.onclick = event => { if (!event.target.closest('.backend-leaf')) { event.stopPropagation(); backendHighlightSelection(cls.key, methods.map(m => m.key), graph) } };
        backendBindGroupDrag(group, cls.key, methods.map(m => m.key), graph, cls.parentKey);
        body.appendChild(group);
        const methodKeys = new Set(methods.map(method => method.key));
        const methodEdges = (graph?.edges || []).filter(edge => methodKeys.has(edge.fromKey) && methodKeys.has(edge.toKey));
        const methodPositions = backendCentralityPositions(methods, methodEdges, classPos.w - 24, classPos.h - 56, 140, 52, 8);
        methods.forEach(method => {
            const localMethod = methodPositions[method.key], mx = 12 + localMethod.x, my = 10 + localMethod.y;
            backendState.positions[method.key] = { x: classPos.x + mx, y: classPos.y + 42 + my, w: 140, h: 52 };
            group.querySelector('.backend-group-body').appendChild(backendLeafNode(method, graph, mx, my, 140, 52));
        });
    });
}

function backendLeafNode(node, graph, x, y, w, h) {
    const el = document.createElement('article'); el.className = 'backend-leaf'; el.dataset.key = node.key;
    el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    el.innerHTML = `<b>${backendEsc(node.simpleName)}</b><small>${backendEsc(node.nodeType)}</small>`;
    el.onclick = event => { event.stopPropagation(); backendHighlightNode(node.key, graph) };
    return el;
}

function backendBindGroupDrag(el, key, childKeys, graph, parentKey = '') {
    const header = el.querySelector(':scope > header');
    header.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.stopPropagation();
        const start = { clientX: event.clientX, clientY: event.clientY, x: backendState.positions[key].x, y: backendState.positions[key].y };
        const childStarts = Object.fromEntries(childKeys.filter(child => backendState.positions[child]).map(child => [child, { x: backendState.positions[child].x, y: backendState.positions[child].y }]));
        header.setPointerCapture(event.pointerId);
        header.onpointermove = move => {
            const dx = (move.clientX - start.clientX) / backendState.camera.zoom, dy = (move.clientY - start.clientY) / backendState.camera.zoom;
            backendState.positions[key].x = start.x + dx; backendState.positions[key].y = start.y + dy;
            Object.entries(childStarts).forEach(([child, pos]) => { backendState.positions[child].x = pos.x + dx; backendState.positions[child].y = pos.y + dy });
            const parent = parentKey ? backendState.positions[parentKey] : { x: 0, y: 0 };
            el.style.left = (backendState.positions[key].x - parent.x) + 'px'; el.style.top = (backendState.positions[key].y - parent.y - (parentKey ? 48 : 0)) + 'px';
            backendRedrawSimpleEdges(graph);
        };
        header.onpointerup = () => { header.onpointermove = null; backendSetWorldSize() };
    });
}

function backendNestedKeys(classes, methodsByClass) {
    return classes.flatMap(cls => [cls.key, ...(methodsByClass[cls.key] || []).map(method => method.key)]);
}

function backendLayoutPackagesByCentrality(graph) {
    backendState.positions = backendCentralityPositions(graph?.nodes || [], graph?.edges || [], 1800, 1250, 230, 116, 65);
}

function backendCentralityPositions(nodes, edges, width, height, nodeWidth, nodeHeight, gap = 18) {
    const sorted = [...nodes].sort((a, b) => backendNodeDegree(b, edges) - backendNodeDegree(a, edges) || backendNodeTraffic(b, edges) - backendNodeTraffic(a, edges));
    let ring = 0, ringStart = 0, ringCapacity = 1;
    const rings = [];
    while (ringStart < sorted.length) {
        rings.push({ start: ringStart, count: Math.min(ringCapacity, sorted.length - ringStart), ring });
        ringStart += ringCapacity;
        ring++;
        ringCapacity = ring * 6;
    }
    const maxRing = Math.max(1, (rings[rings.length - 1]?.ring || 0));
    const centerX = width / 2, centerY = height / 2;
    const radiusX = Math.max(0, (width - nodeWidth - gap * 2) / 2), radiusY = Math.max(0, (height - nodeHeight - gap * 2) / 2);
    const positions = {};
    sorted.forEach((node, index) => {
        const current = rings.find(item => index >= item.start && index < item.start + item.count);
        const ratio = current.ring === 0 ? 0 : Math.pow(current.ring / maxRing, .82);
        const angle = current.ring === 0 ? 0 : ((index - current.start) / current.count) * Math.PI * 2 - Math.PI / 2;
        positions[node.key] = {
            x: centerX + Math.cos(angle) * radiusX * ratio - nodeWidth / 2,
            y: centerY + Math.sin(angle) * radiusY * ratio - nodeHeight / 2,
            w: nodeWidth,
            h: nodeHeight
        };
    });
    return positions;
}

function backendRenderNodeGraph(graph) {
    if (backendState.panel === 'inheritance') backendLayoutInheritance(graph);
    else backendLayoutMethods(graph);
    backendRenderSimpleNodes(graph, backendState.panel);
}

function backendLayoutInheritance(graph) {
    const nodes = graph?.nodes || [], edges = graph?.edges || [], parents = {}, level = {};
    nodes.forEach(n => parents[n.key] = []);
    edges.forEach(e => (parents[e.fromKey] ??= []).push(e.toKey));
    const resolve = (key, path = new Set()) => {
        if (level[key] != null) return level[key];
        if (path.has(key)) return 0;
        path.add(key);
        const targets = parents[key] || [];
        level[key] = targets.length ? Math.max(...targets.map(parent => resolve(parent, new Set(path)))) + 1 : 0;
        return level[key];
    };
    nodes.forEach(n => resolve(n.key));
    const groups = {};
    nodes.forEach(n => (groups[level[n.key]] ??= []).push(n));
    backendState.positions = {};
    Object.entries(groups).forEach(([row, list]) => list.sort((a, b) => a.name.localeCompare(b.name)).forEach((n, i) => {
        backendState.positions[n.key] = { x: 70 + i * 285, y: 55 + Number(row) * 190, w: 245, h: 116 };
    }));
}

function backendRenderSimpleNodes(graph, kind) {
    const nodes = graph?.nodes || [], edges = graph?.edges || [], box = document.getElementById('backendNodes'), svg = document.getElementById('backendEdges');
    box.innerHTML = ''; svg.innerHTML = '';
    nodes.forEach((n, i) => {
        const p = backendState.positions[n.key], tone = backendTone(n.layerType, i), traffic = backendNodeTraffic(n, edges), el = document.createElement('article');
        el.className = `backend-node backend-${kind}-node`;
        el.dataset.key = n.key;
        el.style.cssText = `left:${p.x}px;top:${p.y}px;--tone:${tone[0]};--wash:${tone[1]}`;
        el.innerHTML = `<div><span>${backendEsc(n.simpleName.slice(0, 1).toUpperCase())}</span><h4>${backendEsc(n.simpleName)}</h4></div><p>${backendEsc(n.name)}</p><footer><b>入 ${backendIncoming(n.key, edges)}</b><b>出 ${backendOutgoing(n.key, edges)}</b><b>${traffic} 次</b></footer>`;
        el.onclick = event => { event.stopPropagation(); backendHighlightNode(n.key, graph) };
        backendBindNodeDrag(el, n.key, graph);
        box.appendChild(el);
    });
    backendRedrawSimpleEdges(graph);
    backendSetWorldSize();
}

function backendRedrawSimpleEdges(graph) {
    const svg = document.getElementById('backendEdges');
    svg.innerHTML = '';
    (graph?.edges || []).forEach(edge => backendDrawSimpleEdge(svg, edge));
    backendApplyHighlight(graph);
}

function backendHighlightNode(key, graph) {
    backendHighlightSelection(key, [key], graph);
}

function backendHighlightSelection(key, selectedKeys, graph) {
    backendState.selectedKey = key;
    backendState.selectedKeys = key ? selectedKeys : [];
    backendApplyHighlight(graph);
}

function backendApplyHighlight(graph) {
    const selected = backendState.selectedKey;
    const activeKeys = new Set(backendState.selectedKeys);
    const depths = new Map([...activeKeys].map(key => [key, 0])), traversedEdges = new Map();
    for (let depth = 0; selected && depth < backendState.dfsDepth; depth++) {
        (graph?.edges || []).forEach(edge => {
            if (depths.get(edge.fromKey) !== depth) return;
            traversedEdges.set(`${edge.fromKey}\n${edge.toKey}`, depth + 1);
            if (!depths.has(edge.toKey)) depths.set(edge.toKey, depth + 1);
        });
    }
    document.querySelectorAll('#backendNodes [data-key]').forEach(node => {
        const ownDepth = depths.get(node.dataset.key);
        const childDepths = [...(node.querySelectorAll?.('[data-key]') || [])].map(child => depths.get(child.dataset.key)).filter(depth => depth != null);
        const depth = ownDepth ?? (childDepths.length ? Math.min(...childDepths) : null);
        node.classList.toggle('dimmed', !!selected && depth == null);
        node.classList.toggle('locked', !!selected && node.dataset.key === selected);
        node.style.opacity = !selected ? '' : depth == null ? '.1' : String(Math.max(.3, 1 - depth * .16));
    });
    document.querySelectorAll('#backendEdges .backend-edge').forEach(edge => {
        const depth = traversedEdges.get(`${edge.dataset.from}\n${edge.dataset.to}`);
        const connected = depth != null;
        edge.classList.toggle('highlighted', !!selected && connected);
        edge.classList.toggle('dimmed', !!selected && !connected);
        edge.style.opacity = String(backendState.edgeOpacity * (!selected ? 1 : connected ? Math.max(.25, 1 - (depth - 1) * .18) : .08));
    });
}

function backendReleaseLock(apply = true) {
    backendState.selectedKey = '';
    backendState.selectedKeys = [];
    if (apply) {
        const graph = backendState.panel === 'module' ? backendSemanticGraph() : graphForCurrentPanel();
        backendApplyHighlight(graph);
    }
}

function backendSetDFSDepth(value) {
    backendState.dfsDepth = Number(value) || 1;
    document.getElementById('backendDFSDepthValue').textContent = backendState.dfsDepth;
    if (backendState.selectedKey) backendApplyHighlight(backendState.panel === 'module' ? backendSemanticGraph() : graphForCurrentPanel());
}

function backendSetEdgeOpacity(value) {
    backendState.edgeOpacity = Number(value) || .1;
    document.getElementById('backendEdgeOpacityValue').textContent = `${Math.round(backendState.edgeOpacity * 100)}%`;
    backendApplyHighlight(backendState.panel === 'module' ? backendSemanticGraph() : graphForCurrentPanel());
}

function backendDrawSimpleEdge(svg, edge) {
    const a = backendState.positions[edge.fromKey], b = backendState.positions[edge.toKey];
    if (!a || !b) return;
    const x1 = a.x + a.w / 2, y1 = a.y + a.h / 2, x2 = b.x + b.w / 2, y2 = b.y + b.h / 2;
    const d = `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 - 32} ${x2} ${y2}`;
    svg.appendChild(backendSvg('path', { d, class: `backend-edge ${String(edge.relationType || 'call').toLowerCase()}`, 'data-from': edge.fromKey, 'data-to': edge.toKey, style: `stroke:${backendEdgeStroke(edge)};stroke-width:${Math.min(8, 1.2 + Math.log2(edge.totalCount + 1))};opacity:${backendState.edgeOpacity}` }));
}

function graphForCurrentPanel() {
    return backendState.graphs[backendState.panel];
}

function backendBindNodeDrag(el, key, graph) {
    el.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.stopPropagation();
        const start = { clientX: event.clientX, clientY: event.clientY, nodeX: backendState.positions[key].x, nodeY: backendState.positions[key].y };
        el.setPointerCapture(event.pointerId);
        el.onpointermove = move => {
            backendState.positions[key].x = start.nodeX + (move.clientX - start.clientX) / backendState.camera.zoom;
            backendState.positions[key].y = start.nodeY + (move.clientY - start.clientY) / backendState.camera.zoom;
            el.style.left = backendState.positions[key].x + 'px';
            el.style.top = backendState.positions[key].y + 'px';
            backendRedrawSimpleEdges(graph);
        };
        el.onpointerup = () => { el.onpointermove = null; backendSetWorldSize() };
    });
}

function backendLayoutMethods(graph) {
    backendState.positions = backendCentralityPositions(graph?.nodes || [], graph?.edges || [], 1900, 1350, 245, 116, 65);
}

function backendSetWorldSize() {
    const values = Object.values(backendState.positions);
    backendState.worldSize = {
        width: Math.max(1000, ...values.map(p => p.x + (p.w || 245) + 100)),
        height: Math.max(700, ...values.map(p => p.y + (p.h || 116) + 100))
    };
    const world = document.getElementById('backendWorld'), svg = document.getElementById('backendEdges'), nodes = document.getElementById('backendNodes');
    world.style.width = svg.style.width = nodes.style.width = backendState.worldSize.width + 'px';
    world.style.height = svg.style.height = nodes.style.height = backendState.worldSize.height + 'px';
}

function backendBindViewport() {
    const viewport = document.getElementById('backendViewport');
    viewport.addEventListener('contextmenu', event => {
        event.preventDefault();
        backendReleaseLock();
    });
    viewport.addEventListener('wheel', e => {
        if (backendState.panel === 'overview') return;
        e.preventDefault();
        backendZoomAt(e.deltaY < 0 ? 1.13 : .885, e.clientX, e.clientY);
    }, { passive: false });
    viewport.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('.backend-node,.backend-group,.backend-leaf')) return;
        const start = { x: e.clientX, y: e.clientY, panX: backendState.camera.x, panY: backendState.camera.y };
        viewport.setPointerCapture(e.pointerId);
        viewport.onpointermove = move => {
            backendState.camera.x = start.panX + move.clientX - start.x;
            backendState.camera.y = start.panY + move.clientY - start.y;
            backendApplyCamera();
        };
        viewport.onpointerup = () => viewport.onpointermove = null;
    });
}

function backendZoomBy(factor) {
    const rect = document.getElementById('backendViewport').getBoundingClientRect();
    backendZoomAt(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
}

function backendZoomAt(factor, clientX, clientY) {
    const viewport = document.getElementById('backendViewport'), rect = viewport.getBoundingClientRect(), old = backendState.camera.zoom;
    const next = Math.max(.18, Math.min(3.2, old * factor));
    const worldX = (clientX - rect.left - backendState.camera.x) / old, worldY = (clientY - rect.top - backendState.camera.y) / old;
    backendState.camera.x = clientX - rect.left - worldX * next;
    backendState.camera.y = clientY - rect.top - worldY * next;
    backendState.camera.zoom = next; backendState.cameraReady = true;
    backendApplyCamera();
}

function backendFitGraph() {
    const viewport = document.getElementById('backendViewport');
    if (!viewport || !backendState.worldSize.width) return;
    const zoom = Math.max(.18, Math.min(1.2, Math.min((viewport.clientWidth - 40) / backendState.worldSize.width, (viewport.clientHeight - 40) / backendState.worldSize.height)));
    backendState.camera.zoom = zoom;
    backendState.camera.x = (viewport.clientWidth - backendState.worldSize.width * zoom) / 2;
    backendState.camera.y = (viewport.clientHeight - backendState.worldSize.height * zoom) / 2;
    backendState.cameraReady = true;
    backendApplyCamera();
}

function backendResetCamera() {
    backendState.positions = {};
    backendState.semanticLevel = 'package'; backendReleaseLock(false);
    backendState.camera = { x: 0, y: 0, zoom: 1 }; backendState.cameraReady = false;
}

function backendApplyCamera() {
    const world = document.getElementById('backendWorld');
    if (!world) return;
    document.getElementById('backendNodes').style.setProperty('--backend-font-boost', String(Math.min(2.4, Math.max(1, .95 / backendState.camera.zoom))));
    world.style.transform = `translate(${backendState.camera.x}px,${backendState.camera.y}px) scale(${backendState.camera.zoom})`;
    document.getElementById('backendZoomText').textContent = `${Math.round(backendState.camera.zoom * 100)}%`;
}

function backendIncoming(key, edges) { return edges.filter(e => e.toKey === key).reduce((n, e) => n + e.totalCount, 0) }
function backendOutgoing(key, edges) { return edges.filter(e => e.fromKey === key).reduce((n, e) => n + e.totalCount, 0) }
function backendNodeTraffic(node, edges) { return backendIncoming(node.key, edges) + backendOutgoing(node.key, edges) }
function backendNodeDegree(node, edges) { return edges.filter(e => e.fromKey === node.key || e.toKey === node.key).length }
function backendTone(layer, i) { const m = { CONTROLLER: ['#3b82f6', '#0c2442'], SERVICE: ['#22c55e', '#092d22'], MANAGER: ['#f59e0b', '#33230b'], REPOSITORY: ['#a855f7', '#29143c'], CONFIG: ['#06b6d4', '#092d36'], COMMON: ['#ef4444', '#351417'] }; return m[layer] || Object.values(m)[i % 6] }
function backendEdgeStroke(edge) {
    const graph = backendState.panel === 'module' ? backendSemanticGraph() : graphForCurrentPanel();
    const counts = (graph?.edges || []).map(item => item.totalCount || 0);
    const min = Math.min(...counts, 0), max = Math.max(...counts, 1);
    const ratio = max === min ? .45 : ((edge.totalCount || 0) - min) / (max - min);
    const hue = 214 - ratio * 174;
    const sat = 72 + ratio * 16;
    const light = 70 - ratio * 18;
    return `hsl(${hue} ${sat}% ${light}%)`;
}
function backendShort(v) { return String(v || '').split('.').pop() }
function backendSvg(tag, attrs) { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); return el }
function backendEsc(v) { const d = document.createElement('div'); d.textContent = v == null ? '' : String(v); return d.innerHTML }
