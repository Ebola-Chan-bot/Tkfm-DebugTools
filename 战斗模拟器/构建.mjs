import 文件系统 from 'node:fs/promises';
import 路径 from 'node:path';
import { fileURLToPath as 文件地址转路径 } from 'node:url';
import { createHash as 创建散列 } from 'node:crypto';
import 图像 from 'sharp';
import { 生成半程频数 } from '../幸运疾驰/半程模型.mjs';
import { 示例战斗清单 } from './示例战斗清单.mjs';

const 根目录 = 路径.dirname(文件地址转路径(import.meta.url));
const 站点目录 = 路径.dirname(根目录);
const 发布目录 = 路径.join(根目录, 'dist');
const 输出 = 路径.join(发布目录, '战斗模拟器');
// 构建前清空 dist 整目录重建：防清单移除后旧文件残留（曾致 15MB 原包关卡机制.json 滞留 dist）。
await 文件系统.rm(发布目录, { recursive: true, force: true });
await 文件系统.mkdir(输出, { recursive: true });
const 文件列表 = ['战斗模拟器.html', '界面.css', '枚举.mjs', '应用.mjs', '战斗引擎.mjs', '战斗数值.mjs', '角色数据.mjs', '玩家角色池.mjs', '编译技能文本.mjs', '原包数据.mjs', '原包运行时.mjs', '角色显示.mjs', '示例战斗清单.mjs', '原包数据/Skill_C.bytes', '原包数据/Character_C.bytes', '原包数据/LimitBreak.bytes', '原包数据/CharacterStr_sc.bytes', '原包数据/PotentialUp.bytes', '原包数据/EnemyAI.bytes', '原包数据/Stage_C.bytes', '原包数据/MonsterGroup.bytes', '原包数据/SkillGroup.bytes', '原包数据/SkillStr_sc.bytes', '原包数据/StageStr_sc.bytes', '原包数据/MultiteamStage_C.bytes', '原包数据/AssignParty_C.bytes', '原包数据/Battle_C.bytes', '关卡数据.mjs', '敌方行动规则.mjs', 'manifest.webmanifest'];
for (const 文件 of 文件列表) {
    // 子目录条目（如 原包数据/*.bytes）需先建目录再复制。
    const 目标路径 = 路径.join(输出, 文件);
    await 文件系统.mkdir(路径.dirname(目标路径), { recursive: true });
    await 文件系统.copyFile(路径.join(根目录, 文件), 目标路径);
}
const 示例文件列表 = [];
for (const [编号, 地址] of Object.entries(示例战斗清单)) {
    const 文件 = 地址.replace(/^\.\//, '');
    if (!文件.startsWith('测试/塔时裂-全角色联池/') || !文件.endsWith('.json')) throw new Error(`示例战斗路径无效：${地址}`);
    const 记录 = JSON.parse(await 文件系统.readFile(路径.join(根目录, 文件), 'utf8'));
    if (记录.关卡 !== Number(编号)) throw new Error(`示例战斗关卡不匹配：${文件}，清单${编号}，记录${记录.关卡}`);
    await 文件系统.mkdir(路径.dirname(路径.join(输出, 文件)), { recursive: true });
    await 文件系统.copyFile(路径.join(根目录, 文件), 路径.join(输出, 文件));
    示例文件列表.push(文件);
}
const 示例源目录 = 路径.join(根目录, '测试/塔时裂-全角色联池');
const 源示例文件列表 = (await 文件系统.readdir(示例源目录)).filter(文件 => 文件.endsWith('.json'));
const 已登记示例文件 = new Set(示例文件列表.map(文件 => 路径.basename(文件)));
if (示例文件列表.length !== 已登记示例文件.size || 源示例文件列表.length !== 示例文件列表.length || 源示例文件列表.some(文件 => !已登记示例文件.has(文件))) {
    throw new Error('示例战斗清单必须与塔时裂-全角色联池目录中的 JSON 一一对应');
}
await 文件系统.copyFile(路径.join(根目录, 'node_modules/lucide/dist/umd/lucide.min.js'), 路径.join(输出, '图标.js'));
await 文件系统.copyFile(路径.join(根目录, 'node_modules/lucide/LICENSE'), 路径.join(输出, '图标-LICENSE.txt'));
await 文件系统.mkdir(路径.join(输出, '职业图标'), { recursive: true });
for (const 名称 of ['attacker', 'healer', 'protector', 'supporter', 'obstructer']) await 文件系统.copyFile(路径.join(根目录, '职业图标', `${名称}.png`), 路径.join(输出, '职业图标', `${名称}.png`));
await 文件系统.mkdir(路径.join(输出, '角色头像'), { recursive: true });
const 角色目录 = (await import('./角色显示.mjs')).default;
const 补充目录 = 路径.join(根目录, '角色头像补充');
const 补充文件 = (await 文件系统.readdir(补充目录).catch(错误 => {
    if (错误.code !== 'ENOENT') throw 错误;
    return [];
})).filter(文件 => 文件.endsWith('.webp'));
const 补充头像 = new Set(补充文件);
const { 关卡列表 } = await import('./关卡数据.mjs');
const 头像文件 = [...new Set([
    ...角色目录.map(单位 => `cs${单位.编号}_0_0.webp`),
    ...关卡列表.flatMap(关卡 => [关卡.头像, 关卡.试玩头像].filter(Boolean).map(头像 => 路径.basename(头像))),
    ...补充文件,
])].sort();
const 头像缓存 = 路径.join(根目录, '角色头像缓存');
await 文件系统.mkdir(头像缓存, { recursive: true });
const 占位头像 = await 图像({ create: { width: 96, height: 96, channels: 3, background: '#dce5e2' } }).webp().toBuffer();

async function 发布头像(文件名) {
    const 目标 = 路径.join(输出, '角色头像', 文件名);
    if (补充头像.has(文件名)) {
        await 文件系统.copyFile(路径.join(补充目录, 文件名), 目标);
        return;
    }
    const 缓存路径 = 路径.join(头像缓存, 文件名);
    try {
        await 文件系统.copyFile(缓存路径, 目标);
        return;
    } catch (错误) {
        if (错误.code !== 'ENOENT') throw 错误;
    }
    let 图片;
    try {
        const 地址 = new URL(encodeURIComponent(文件名), 'https://inittt.github.io/tenkaassist/images/characters/');
        const 响应 = await fetch(地址, { signal: AbortSignal.timeout(5000) });
        if (!响应.ok) throw new Error(`HTTP ${响应.status}`);
        图片 = Buffer.from(await 响应.arrayBuffer());
        if ((await 图像(图片).metadata()).format !== 'webp') throw new Error('响应不是 WebP');
    } catch (错误) {
        console.warn(`头像 ${文件名} 下载失败，使用占位图：${错误.message}`);
        await 文件系统.writeFile(目标, 占位头像);
        return;
    }
    await 文件系统.writeFile(缓存路径, 图片);
    await 文件系统.copyFile(缓存路径, 目标);
}
for (let 起点 = 0; 起点 < 头像文件.length; 起点 += 16) await Promise.all(头像文件.slice(起点, 起点 + 16).map(发布头像));

const 镜面 = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#122d32"/><stop offset=".48" stop-color="#7ab8b4"/><stop offset=".52" stop-color="#18494b"/><stop offset="1" stop-color="#061a20"/></linearGradient><linearGradient id="metal" x2="1" y2="1"><stop stop-color="#e4cf8c"/><stop offset=".5" stop-color="#9e8654"/><stop offset="1" stop-color="#f3df9c"/></linearGradient></defs>
<rect width="512" height="512" fill="#123235"/><path d="M256 49 383 137 383 379 256 462 129 379 129 137Z" fill="#101e22" stroke="url(#metal)" stroke-width="18"/>
<path d="M256 80 358 151 358 365 256 432 154 365 154 151Z" fill="url(#glass)" stroke="#d8c784" stroke-width="3"/>
<path d="m171 333 138-190M199 377l122-168" stroke="#d4efeb" stroke-opacity=".35" stroke-width="12"/>
<path d="m256 91-25 46 25-15 25 15zM256 421l-25-46 25 15 25-15z" fill="#dcc991"/>
<path d="m256 169 62 87-62 87-62-87z" fill="#0a272c" stroke="#d0c38b" stroke-width="4"/><path d="m256 202 33 54-33 54-33-54z" fill="#b9ded5"/>
<path d="m249 195 7 61-16 29 28-30-10-60" fill="#f2f1d9"/><path d="M114 158h-20v197h20M398 158h20v197h-20" fill="none" stroke="#8f855e" stroke-width="5"/>
<circle cx="256" cy="47" r="9" fill="#e4cf8c"/><circle cx="256" cy="465" r="9" fill="#e4cf8c"/>
</svg>`;
for (const 大小 of [192, 512]) await 图像(Buffer.from(镜面)).resize(大小, 大小).png().toFile(路径.join(输出, `镜面-${大小}.png`));
const 海岸 = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" fill="#d5e9e9"/><circle cx="369" cy="124" r="47" fill="#dc9665"/><path d="M0 275Q80 225 160 275T320 275T512 275V512H0Z" fill="#347d88"/><path d="M0 340Q80 290 160 340T320 340T512 340" fill="none" stroke="#b7dada" stroke-width="13"/><path d="M0 425Q80 375 160 425T320 425T512 425" fill="none" stroke="#b7dada" stroke-width="13"/><path d="M82 112V273M45 145Q82 90 119 145M45 196Q82 141 119 196" fill="none" stroke="#326654" stroke-width="15"/><path d="m246 372 38 47 60-10-33 47 27 49-58-17-44 37 2-59-49-33 57-15z" fill="#eccb85"/></svg>`;
await 图像(Buffer.from(海岸)).png().toFile(路径.join(输出, '海岸-512.png'));
const 散列 = 创建散列('sha256');
const 发布文件 = [...文件列表, ...示例文件列表, '图标.js', '图标-LICENSE.txt', '镜面-192.png', '镜面-512.png', '海岸-512.png', ...['attacker', 'healer', 'protector', 'supporter', 'obstructer'].map(名称 => `职业图标/${名称}.png`), ...头像文件.map(文件 => `角色头像/${文件}`)];
for (const 文件 of 发布文件) 散列.update(await 文件系统.readFile(路径.join(输出, 文件)));
const 工作器 = await 文件系统.readFile(路径.join(根目录, '离线.js'), 'utf8');
await 文件系统.writeFile(路径.join(输出, '离线.js'), 工作器.replace('__缓存指纹__', 散列.digest('hex').slice(0, 16)).replace('__发布资源__', () => JSON.stringify(发布文件)), 'utf8');

for (const 文件 of ['index.html', '工具站.css', '离线.js']) {
    await 文件系统.copyFile(路径.join(站点目录, 文件), 路径.join(发布目录, 文件));
}
for (const 文件 of ['图标.js', '图标-LICENSE.txt']) {
    await 文件系统.copyFile(路径.join(输出, 文件), 路径.join(发布目录, 文件));
}
const 竞速发布目录 = 路径.join(发布目录, '幸运疾驰');
await 文件系统.mkdir(竞速发布目录);
for (const 文件 of ['幸运疾驰计算器.html', '计算器.mjs', '下注计算.mjs', '半程模型.mjs']) {
    await 文件系统.copyFile(路径.join(站点目录, '幸运疾驰', 文件), 路径.join(竞速发布目录, 文件));
}
await 文件系统.writeFile(路径.join(竞速发布目录, '半程频数.mjs'), `export default ${JSON.stringify(生成半程频数())};\n`, 'utf8');
console.log(`构建完成：${发布目录}`);