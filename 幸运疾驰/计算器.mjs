import { 计算实际下注倍数, 计算实际组合期望, 计算分投策略, 计算中场投注 } from './下注计算.mjs';
import { 推算中局胜率 } from './半程模型.mjs';
import 频数 from './半程频数.mjs';

const 取 = 标识 => document.getElementById(标识);
const 队名 = ['余是第一名队', '一起来赏雪队', '圣诞快乐队', '想要休假队'];
const 整数 = new Intl.NumberFormat('zh-CN');
const 理论筹码 = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const 小数 = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const 利率 = new Intl.NumberFormat('zh-CN', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 4 });
const 表单 = 取('投注表单');
const 赛道选择 = 取('赛道');
const 赛前筹码输入 = 取('赛前筹码');
const 中局筹码输出 = 取('中局筹码');
const 情报次数输入 = 取('已购情报次数');
const 情报次数上限 = Number(情报次数输入.max);
const 打听情报按钮 = 取('打听情报');
const 输入状态键 = '幸运疾驰计算器-输入状态-v1';
const 活动215赛道 = new Map([
    ['1', { 名称: '法斯帝国赛道', 最低投注: 250, 最高投注: 1000, 固定追加: 500, 单次情报费: 100 }],
    ['2', { 名称: '烈日国赛道', 最低投注: 750, 最高投注: 3000, 固定追加: 1500, 单次情报费: 250 }],
    ['3', { 名称: '矮人国赛道', 最低投注: 2500, 最高投注: 10000, 固定追加: 5000, 单次情报费: 500 }],
    ['4', { 名称: '精灵国赛道', 最低投注: 7500, 最高投注: 30000, 固定追加: 15000, 单次情报费: 1000 }],
]);
赛道选择.replaceChildren(...Array.from(活动215赛道, ([编号, 赛道]) => new Option(赛道.名称, 编号)));
const 采用推荐金额按钮 = 取('采用推荐金额');
const 手填实际下注 = new Set();
const 实际下注输入 = 队名.map(名称 => {
    const 输入 = document.createElement('input');
    输入.type = 'number';
    输入.inputMode = 'numeric';
    输入.min = '0';
    输入.step = '1';
    输入.value = '0';
    输入.className = '实际下注输入';
    输入.setAttribute('aria-label', `${名称}实际下注`);
    return 输入;
});
const 阶段按钮 = [...document.querySelectorAll('[data-切换]')];
const 队伍行 = 队名.map((名称, 索引) => {
    const 行 = 取('队伍模板').content.firstElementChild.cloneNode(true);
    行.style.setProperty('--队色', ['#2e7568', '#af562f', '#4c6c9d', '#8c6434'][索引]);
    行.querySelector('[data-队名]').textContent = 名称;
    for (const [字段, 标签] of Object.entries({ 胜率: '开跑胜率（%）', 赛前赔率: '赛前赔率', 名次: '半程名次', 加速: '加速演出', 追加赔率: '追加赔率' })) {
        行.querySelector(`[data-${字段}]`).setAttribute('aria-label', `${名称} ${标签}`);
    }
    取('队伍输入').append(行);
    return 行;
});
const 胜率输入 = 队伍行.map(行 => 行.querySelector('[data-胜率]'));
const 半程名次选择 = 队伍行.map(行 => 行.querySelector('[data-名次]'));

function 恢复输入状态() {
    let 状态;
    try { 状态 = JSON.parse(sessionStorage.getItem(输入状态键)); } catch { return; }
    if (状态?.版本 !== 1 || typeof 状态 !== 'object') return;
    if (活动215赛道.has(状态.赛道)) 赛道选择.value = 状态.赛道;
    for (const [标识, 属性] of [['赛前筹码', '筹码']]) {
        if (typeof 状态[属性] === 'string') 取(标识).value = 状态[属性];
    }
    if (typeof 状态.已购情报次数 === 'string') 情报次数输入.value = 状态.已购情报次数;
    if (['赛前', '中局'].includes(状态.阶段)) {
        document.body.dataset.阶段 = 状态.阶段;
        阶段按钮.forEach(按钮 => 按钮.setAttribute('aria-pressed', String(按钮.dataset.切换 === 状态.阶段)));
        document.querySelectorAll('[data-阶段内容]').forEach(元素 => { 元素.hidden = 元素.dataset.阶段内容 !== 状态.阶段; });
    }
    if (Array.isArray(状态.队伍)) 队伍行.forEach((行, 索引) => {
        const 队伍状态 = 状态.队伍[索引];
        if (!队伍状态 || typeof 队伍状态 !== 'object') return;
        for (const [属性, 选择器] of Object.entries({ 胜率: '[data-胜率]', 赛前赔率: '[data-赛前赔率]', 名次: '[data-名次]', 加速: '[data-加速]', 追加赔率: '[data-追加赔率]' })) {
            if (typeof 队伍状态[属性] === 'string') 行.querySelector(选择器).value = 队伍状态[属性];
        }
        const 金额 = 状态.实际下注?.[索引];
        if (typeof 金额 === 'string') {
            实际下注输入[索引].value = 金额;
            if (状态.手动实投?.[索引]) 手填实际下注.add(实际下注输入[索引]);
        }
    });
}

function 保存输入状态() {
    try {
        sessionStorage.setItem(输入状态键, JSON.stringify({
            版本: 1,
            阶段: document.body.dataset.阶段,
            赛道: 赛道选择.value,
            筹码: 取('赛前筹码').value,
            已购情报次数: 情报次数输入.value,
            队伍: 队伍行.map(行 => Object.fromEntries(Object.entries({
                胜率: '[data-胜率]',
                赛前赔率: '[data-赛前赔率]',
                名次: '[data-名次]',
                加速: '[data-加速]',
                追加赔率: '[data-追加赔率]',
            }).map(([属性, 选择器]) => [属性, 行.querySelector(选择器).value]))),
            实际下注: 实际下注输入.map(输入 => 输入.value),
            手动实投: 实际下注输入.map(输入 => 手填实际下注.has(输入)),
        }));
    } catch {}
}

恢复输入状态();
const 已选半程名次 = 半程名次选择.map(选择 => 选择.value);
已选半程名次.forEach((名次, 索引) => {
    if (名次 && 已选半程名次.indexOf(名次) !== 索引) {
        已选半程名次[索引] = '';
        半程名次选择[索引].value = '';
    }
});

function 更新半程名次(索引) {
    const 新名次 = 半程名次选择[索引].value;
    const 原名次 = 已选半程名次[索引];
    if (新名次 === 原名次) return;

    const 冲突索引 = 新名次 ? 已选半程名次.indexOf(新名次) : -1;
    if (冲突索引 >= 0) {
        半程名次选择[冲突索引].value = 原名次;
        已选半程名次[冲突索引] = 原名次;
    }
    已选半程名次[索引] = 新名次;
}

function 读取数字(控件, 名称, 必填 = false) {
    if (控件.validity.valid && 控件.value === '' && !必填) return null;
    const 数值 = 控件.valueAsNumber;
    if (!控件.validity.valid || !Number.isFinite(数值) || (控件.step === '1' && !Number.isSafeInteger(数值))) {
        throw new Error(`请填写有效的${名称}。`);
    }
    return 数值;
}

function 调整下一队胜率(修改索引) {
    const 当前输入 = 胜率输入[修改索引];
    const 下一队索引 = (修改索引 + 1) % 胜率输入.length;
    const 其余输入 = 胜率输入.filter((_, 索引) => 索引 !== 修改索引 && 索引 !== 下一队索引);
    if (!当前输入.validity.valid || 其余输入.some(输入 => !输入.validity.valid)) return;

    const 其余合计 = 其余输入.reduce((合计, 输入) => 合计 + Number(输入.value), 0);
    const 可分配 = Number((100 - 其余合计).toFixed(10));
    if (可分配 < 0) return;

    const 手填胜率 = Number(当前输入.value);
    const 当前胜率 = Math.min(手填胜率, 可分配);
    if (当前胜率 < 手填胜率) 当前输入.value = String(当前胜率);
    胜率输入[下一队索引].value = String(Number((可分配 - 当前胜率).toFixed(10)));
}

function 读取胜率百分数(是否必填) {
    const 百分数 = 胜率输入.map((输入, 索引) => 读取数字(输入, `${队名[索引]}开跑胜率`, 是否必填(索引)));
    const 合计 = 百分数.reduce((总和, 数值) => 总和 + (数值 ?? 0), 0);
    if (合计 > 100 + 1e-8 || (!百分数.includes(null) && 合计 < 100 - 1e-8)) {
        throw new Error('四队开跑胜率合计须为 100%。请在赛前修改胜率，下一队会自动补足差额。');
    }
    return 百分数;
}

function 赛前结果(限额, 要求赔率) {
    const 赔率 = 队伍行.map((行, 索引) => 读取数字(行.querySelector('[data-赛前赔率]'), `${队名[索引]}赛前赔率`, false));
    if (要求赔率 && 赔率.every(倍率 => 倍率 === null)) throw new Error('请填写至少一队的开跑胜率和赛前赔率。');
    const 胜率百分数 = 读取胜率百分数(索引 => 赔率[索引] !== null);
    const 胜率 = 胜率百分数.map(概率 => (概率 ?? 0) / 100);
    const 已知胜率 = 胜率.reduce((合计, 概率) => 合计 + 概率, 0);
    const 其它胜率 = 胜率百分数.includes(null) ? Math.max(0, 1 - 已知胜率) : 0;
    const 策略 = 计算分投策略({ ...限额, 胜率, 赔率, 其它胜率 });
    return { ...策略, 胜率, 赔率, 其它胜率 };
}

function 读取实际下注(筹码, { 最低投注, 最高投注 }) {
    const 各队金额 = 实际下注输入.map((输入, 索引) => {
        const 金额 = 读取数字(输入, `${队名[索引]}的实际下注`) ?? 0;
        if (金额 !== 0 && (金额 < 最低投注 || 金额 > 最高投注)) {
            throw new Error(`${队名[索引]}的实际下注须为 0，或在 ${整数.format(最低投注)} 至 ${整数.format(最高投注)} 筹码之间。`);
        }
        return 金额;
    });
    const 总投注 = 各队金额.reduce((合计, 金额) => 合计 + 金额, 0);
    if (总投注 > 筹码) throw new Error('实际下注合计超过赛前筹码。');
    const 原注返还 = 各队金额.map((金额, 索引) => 金额 === 0 ? 0 : 金额 * 读取数字(队伍行[索引].querySelector('[data-赛前赔率]'), `${队名[索引]}的赛前赔率`, true));
    return { 总投注, 保留筹码: 筹码 - 总投注, 原注返还 };
}

function 中局结果(限额, 原注返还) {
    const 名次 = 半程名次选择.map(选择 => Number(选择.value));
    if (名次.includes(0) || new Set(名次).size !== 4) throw new Error('请为四队填写各不相同的半程名次。');
    const 顺序 = 队名.map((_, 索引) => 索引).sort((前, 后) => 名次[前] - 名次[后]);
    const 开跑胜率 = 读取胜率百分数(() => true);
    const 加速 = 队伍行.map(行 => {
        const 值 = 行.querySelector('[data-加速]').value;
        return 值 === '' ? null : 值 === '已';
    });
    const 胜率 = 推算中局胜率(开跑胜率, 顺序, 加速, 频数);
    if (!胜率) throw new Error('当前观察组合没有匹配的模拟结果，请核对半程名次和加速记录。');

    const 赔率 = 队伍行.map((行, 索引) => 读取数字(行.querySelector('[data-追加赔率]'), `${队名[索引]}追加赔率`));
    return 计算中场投注({ ...限额, 胜率, 原注返还, 赔率 })
        .map((投注, 索引) => ({ ...投注, 胜率: 胜率[索引], 可追加: 赔率[索引] !== null }));
}

function 创建结果行(名称, 数值, 推荐 = false) {
    const 行 = document.createElement('tr');
    行.classList.toggle('推荐行', 推荐);
    const 标题 = document.createElement('th');
    标题.scope = 'row';
    标题.textContent = 名称;
    行.append(标题);
    for (const 内容 of 数值) 行.insertCell().append(内容);
    return 行;
}

function 刷新实际下注汇总() {
    const 合计 = 取('实际下注合计');
    try {
        const 筹码 = 读取数字(取('赛前筹码'), '赛前筹码', true);
        const 赛道 = 活动215赛道.get(赛道选择.value);
        const { 总投注, 保留筹码 } = 读取实际下注(筹码, 赛道);
        const 胜率百分数 = 队伍行.map((行, 索引) => 读取数字(行.querySelector('[data-胜率]'), `${队名[索引]}开跑胜率`, false));
        const 胜率 = 胜率百分数.map(概率 => (概率 ?? 0) / 100);
        const 已知胜率 = 胜率.reduce((总和, 概率) => 总和 + 概率, 0);
        const 其它胜率 = 胜率百分数.includes(null) ? Math.max(0, 1 - 已知胜率) : 0;
        const 赔率 = 队伍行.map((行, 索引) => 读取数字(行.querySelector('[data-赛前赔率]'), `${队名[索引]}赛前赔率`));
        const 实际金额 = 实际下注输入.map(输入 => 读取数字(输入, '实际下注') ?? 0);
        const 单队倍数 = 计算实际下注倍数({ 胜率, 赔率, 实际金额, 筹码, 其它胜率 });
        const 总体期望 = 计算实际组合期望({ 胜率, 赔率, 实际金额, 筹码, 其它胜率 });
        取('结果行').querySelectorAll(':scope > tr').forEach((行, 索引) => {
            行.cells[4].textContent = 单队倍数[索引] === null ? '—' : 单队倍数[索引].toFixed(6);
        });
        取('实际总体倍数').textContent = 总体期望.倍数.toFixed(6);
        取('实际总体利率').textContent = 利率.format(总体期望.利率);
        合计.textContent = 整数.format(总投注);
        取('建议详情').textContent = `保留筹码 ${整数.format(保留筹码)}`;
    } catch (错误) {
        合计.textContent = '—';
        取('结果行').querySelectorAll(':scope > tr').forEach(行 => {
            行.cells[4].textContent = '—';
        });
        取('实际总体倍数').textContent = '—';
        取('实际总体利率').textContent = '—';
        取('建议标题').textContent = 错误.message;
        取('建议详情').textContent = '';
    }
}

function 渲染赛前结果({ 理论, 限额内 }) {
    取('结果行').replaceChildren(...队名.map((名称, 索引) => {
        const 数值 = [理论筹码.format(理论.各队投注[索引]), 整数.format(限额内.各队投注[索引]), 实际下注输入[索引], '—'];
        return 创建结果行(名称, 数值, 限额内.各队投注[索引] > 0);
    }));
    const 实际合计 = document.createElement('span');
    实际合计.id = '实际下注合计';
    取('赛前汇总').replaceChildren(
        创建结果行('总投注', [理论筹码.format(理论.总投注), 整数.format(限额内.总投注), 实际合计, '']),
        创建结果行('总体期望倍数', [Math.exp(理论.对数增长).toFixed(6), Math.exp(限额内.对数增长).toFixed(6), '']),
        创建结果行('总体期望利率', [利率.format(理论.期望利率), 利率.format(限额内.期望利率), '']),
    );
    const 倍数汇总单元格 = 取('赛前汇总').querySelectorAll(':scope > tr')[1].cells[3];
    倍数汇总单元格.colSpan = 2;
    倍数汇总单元格.id = '实际总体倍数';
    const 利率汇总单元格 = 取('赛前汇总').querySelectorAll(':scope > tr')[2].cells[3];
    利率汇总单元格.colSpan = 2;
    利率汇总单元格.id = '实际总体利率';
    const 参投队伍 = 队名.filter((_, 索引) => 限额内.各队投注[索引] > 0);
    取('建议标题').textContent = 参投队伍.length ? `投注 ${参投队伍.join('、')} · ${整数.format(限额内.总投注)} 筹码` : '本轮跳过';
    刷新实际下注汇总();
}

function 渲染中局结果(结果, 余额不足提示) {
    let 推荐 = -1;
    结果.forEach((项, 索引) => {
        if (项.金额 > 0 && (推荐 === -1 || 项.对数增长 > 结果[推荐].对数增长)) 推荐 = 索引;
    });
    取('结果行').replaceChildren(...结果.map((项, 索引) => 创建结果行(队名[索引], [
        `${小数.format(项.胜率 * 100)}%`,
        项.可追加 ? (项.金额 ? 整数.format(项.金额) : '—') : '待填赔率',
        项.金额 ? 项.增长倍数.toFixed(6) : '—',
    ], 索引 === 推荐)));
    取('建议标题').textContent = 推荐 >= 0 ? `追加 ${队名[推荐]} · ${整数.format(结果[推荐].金额)} 筹码` : '本轮跳过';
    取('建议详情').textContent = 推荐 >= 0 ? `限额内几何增长倍数 ${结果[推荐].增长倍数.toFixed(6)}` : (余额不足提示 || '当前输入下没有带来正增长的投注。');
}

function 重置实际下注() {
    手填实际下注.clear();
    for (const 输入 of 实际下注输入) 输入.value = '0';
}

function 读取情报购买状态(单次情报费) {
    const 已购次数 = 情报次数输入.validity.valid ? Number(情报次数输入.value) : null;
    const 筹码 = 赛前筹码输入.valueAsNumber;
    const 可购买 = 已购次数 !== null && 已购次数 < 情报次数上限
        && 赛前筹码输入.validity.valid && Number.isSafeInteger(筹码) && 筹码 >= 单次情报费;
    return { 已购次数, 筹码, 可购买 };
}

function 刷新情报费用(单次情报费) {
    const { 已购次数, 可购买 } = 读取情报购买状态(单次情报费);
    const 有效 = 已购次数 !== null;
    打听情报按钮.disabled = !可购买;
    情报次数输入.setAttribute('aria-invalid', String(!有效));
    const 已付信息 = 有效 ? `已付情报费 ${整数.format(已购次数 * 单次情报费)} 筹码`
        : `已购次数须为 0 至 ${情报次数上限} 的整数。`;
    取('情报费用').value = `单次情报费 ${整数.format(单次情报费)} 筹码 · ${已付信息}`;
    return 已购次数;
}

function 刷新(已换赛道 = false) {
    const 阶段 = document.body.dataset.阶段;
    const 赛前 = 阶段 === '赛前';
    const 赛道 = 活动215赛道.get(赛道选择.value);
    const { 最低投注, 最高投注, 固定追加, 单次情报费 } = 赛道;
    采用推荐金额按钮.hidden = !赛前 || 手填实际下注.size === 0;
    取('投注规则标签').textContent = 赛前 ? '每队投注范围' : '固定追加金额';
    取('投注规则').value = 赛前 ? `${整数.format(最低投注)} 至 ${整数.format(最高投注)} 筹码` : `${整数.format(固定追加)} 筹码`;
    中局筹码输出.value = '—';
    const 已购次数 = 刷新情报费用(单次情报费);
    const 情报建议 = 取('情报建议');
    情报建议.textContent = '';
    try {
        const 筹码 = 读取数字(取('赛前筹码'), '赛前筹码', true);
        if (赛前 && 筹码 === null) {
            throw new Error('填写当前筹码后计算赛前投注建议。');
        }
        if (赛前 || 已换赛道) {
            const 结果 = 赛前结果({ 筹码, 下限: 最低投注, 上限: 最高投注 }, 赛前);
            for (const [索引, 输入] of 实际下注输入.entries()) {
                if (!手填实际下注.has(输入)) 输入.value = String(结果.限额内.各队投注[索引]);
            }
            if (赛前) {
                渲染赛前结果(结果);
                const { 期望净收益 } = 结果.限额内;
                const 收益提示 = `推荐方案期望净收益（扣情报费前） ${小数.format(期望净收益)} 筹码`;
                const 可再购 = 已购次数 !== null && 已购次数 < 情报次数上限 && 期望净收益 < 单次情报费;
                情报建议.textContent = 可再购
                    ? `${收益提示} · ${筹码 >= 单次情报费 ? '建议再买一次情报' : '余额不足以购买情报'}`
                    : 收益提示;
            }
        }
        if (!赛前) {
            const { 保留筹码, 原注返还 } = 读取实际下注(筹码, 赛道);
            中局筹码输出.value = `${整数.format(保留筹码)} 筹码`;
            const 限额 = { 筹码: 保留筹码, 下限: 固定追加, 上限: 固定追加 };
            const 余额不足提示 = 保留筹码 < 固定追加 ? `余额不足，此赛道固定追加需要 ${整数.format(固定追加)} 筹码。` : '';
            渲染中局结果(中局结果(限额, 原注返还), 余额不足提示);
        }
        取('计算结果').hidden = false;
    } catch (错误) {
        取('建议标题').textContent = 错误.message;
        取('建议详情').textContent = '';
        取('计算结果').hidden = true;
    }
}

for (const 按钮 of 阶段按钮) {
    按钮.addEventListener('click', () => {
        const 阶段 = 按钮.dataset.切换;
        document.body.dataset.阶段 = 阶段;
        阶段按钮.forEach(项 => 项.setAttribute('aria-pressed', String(项 === 按钮)));
        document.querySelectorAll('[data-阶段内容]').forEach(区域 => { 区域.hidden = 区域.dataset.阶段内容 !== 阶段; });
        刷新();
        保存输入状态();
    });
}
表单.addEventListener('submit', 事件 => 事件.preventDefault());
表单.addEventListener('input', 事件 => {
    const 胜率索引 = 胜率输入.indexOf(事件.target);
    if (胜率索引 >= 0) 调整下一队胜率(胜率索引);
    const 名次索引 = 半程名次选择.indexOf(事件.target);
    if (名次索引 >= 0) 更新半程名次(名次索引);
    const 已换赛道 = 事件.target === 赛道选择;
    if (已换赛道) {
        重置实际下注();
        情报次数输入.value = '0';
    }
    刷新(已换赛道);
    保存输入状态();
});
打听情报按钮.addEventListener('click', () => {
    const { 单次情报费 } = 活动215赛道.get(赛道选择.value);
    const { 已购次数, 筹码, 可购买 } = 读取情报购买状态(单次情报费);
    if (!可购买) return;
    情报次数输入.value = String(已购次数 + 1);
    赛前筹码输入.value = String(筹码 - 单次情报费);
    刷新();
    保存输入状态();
});
采用推荐金额按钮.addEventListener('click', () => {
    重置实际下注();
    刷新();
    保存输入状态();
});
取('结果行').addEventListener('input', 事件 => {
    if (!实际下注输入.includes(事件.target)) return;
    手填实际下注.add(事件.target);
    刷新();
    保存输入状态();
});
globalThis.lucide?.createIcons();
刷新();