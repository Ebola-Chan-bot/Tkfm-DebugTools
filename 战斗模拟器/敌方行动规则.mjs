// 敌方行动规则.mjs —— 敌方 AI 行动规则（EnemyAI.bytes 原包直读，TAI/TActDetermine 表）。表结构（metadata TYPE 399/400 与 GData.LoadAIData 反汇编定案）：[u32 组数][组×(3B 组头 + 20×35B 行槽)]，4+1225×703=861179B 精确闭合；组头=[u16 AI编号][u8 行动间隔（metadata 字段名 actTimes，实测语义=行动间隔回合数）]；行槽不足补 0（真行=到首个全 0 行）。行=TActDetermine 14 字段 35B：actPattern u16@0=动作码、patternPara u32@2=技能编号、patternPara2 u16@6=附加编号、patternPara3 u16@8=行为标志（1=执行后终止本组后续行）、patternPara4 u16@10=触发模式、actCondition u8@12+conditionPara i32@14+conditionPara2 i32@18=条件一、bonus_ActCondition u8@22+bonus_ConditionPara i32@24+bonus_ConditionPara2 i32@28=条件二、bonus_Judgment u8@32=条件连接、target u8@33=目标码（AI 层选目标策略：56-60 锁定我方位次、81/82/83=生命上限排名前二/第三/第四五名，其余不覆盖）、priority i8@34=选敌码（优先级）。旧内联常量（43248/42281-42286/52541-52545 共 12 组+命定标记生成循环）已删：逐字段对照一致，三处旧转录错位按字节归位——①42286 行0/1 与 52541-545 行0-4/11 的"附加编号"旧值 100041+ 实为 patternPara2|patternPara3<<16 拼接口径（真值 34505+，行为标志 1）；②52541-545 的 56+位置旧放"目标码"列实为 target 位（选AI目标 消费位，归位后行为不变）；③42281 行16-19 的 82/81/83 旧放"选敌码"列，字节真身在 target 位=选目标策略，归位后"最大生命第三高者"等选敌生效（选AI目标 81/82/83=按生命上限前二/第三/第四五名，与技能说明吻合）。
import { 读取原包文件, 原包机制 } from './原包运行时.mjs';
import { 枚举, 枚举名, 易伤键, 来源易伤键, 登记语义名, 语义名, 模型版本, 水光易伤 } from './枚举.mjs';

const AI字节 = await 读取原包文件('EnemyAI.bytes');
// 字节读取用 Uint8Array 兼容写法（浏览器 fetch 与 Node fs 双通道均为 Uint8Array/Buffer，Buffer 专属 API 不可用）。
const 读u16 = 偏 => AI字节[偏] | (AI字节[偏 + 1] << 8);
const 读u32 = 偏 => (AI字节[偏] | (AI字节[偏 + 1] << 8) | (AI字节[偏 + 2] << 16) | (AI字节[偏 + 3] << 24)) >>> 0;
const 读i32 = 偏 => (AI字节[偏] | (AI字节[偏 + 1] << 8) | (AI字节[偏 + 2] << 16) | (AI字节[偏 + 3] << 24)) | 0;
const 读i8 = 偏 => (AI字节[偏] << 24) >> 24;
const 组数 = 读u32(0);

const 原始规则 = {};
const 行动间隔表 = {};
for (let 组序 = 0; 组序 < 组数; 组序++) {
    const 组头 = 4 + 组序 * 703;
    const 编号 = 读u16(组头);
    const 行列 = [];
    for (let 槽位 = 0; 槽位 < 20; 槽位++) {
        const o = 组头 + 3 + 槽位 * 35;
        const 条件 = 偏 => ({ 编号: AI字节[o + 偏], 参数一: 读i32(o + 偏 + 2), 参数二: 读i32(o + 偏 + 6) });
        const 行 = {
            动作码: 读u16(o), 技能编号: 读u32(o + 2), 附加编号: 读u16(o + 6),
            行为标志: 读u16(o + 8), 触发模式: 读u16(o + 10),
            条件: [条件(12), 条件(22)], 条件连接: AI字节[o + 32], 目标码: AI字节[o + 33], 选敌码: 读i8(o + 34),
        };
        if (!行.动作码 && !行.技能编号 && !行.目标码 && !行.选敌码) break;
        行列.push({ 槽位, ...行 });
    }
    if (行列.length) { 原始规则[编号] = 行列; 行动间隔表[编号] = AI字节[组头 + 2]; }
}
// 校核门禁：12 组行数与关键字段锚（数据异常时加载即失败）。
if (原始规则[43248]?.length !== 11 || 原始规则[42281]?.length !== 20 || 原始规则[42286]?.length !== 7 || 原始规则[52541]?.length !== 12) throw new Error('EnemyAI 规则行数锚校验失败');
if (原始规则[52541][1].目标码 !== 56 || 原始规则[42281][16].目标码 !== 82 || 原始规则[42286][0].附加编号 !== 34505 || 原始规则[42286][0].行为标志 !== 1) throw new Error('EnemyAI 规则字段锚校验失败');

export const 敌方规则 = 原始规则;
// SetAIIndex@0x2196e44 将组头 actTimes 写入 AtkMaxCount；它是每名敌人每回合的最大行动次数，不是必杀 nowCD。
export const 敌方行动次数 = { ...行动间隔表 };

// 下列基础冷却仅保留给既有 CD 条件模型；它虽然读取同一表值，但不改变 actTimes 已由汇编证实的行动次数语义。42286 的校准覆盖也只属于旧 CD 模型，不能拿去覆盖真实行动次数。
const 行动间隔校准 = { 42286: 5 };
export const 敌方基础冷却 = Object.fromEntries(Object.entries(行动间隔表).map(([编号, 间隔]) => [编号, 行动间隔校准[编号] ?? 间隔]));

// 42/45 经汇编定案为位依赖条件而非CD比较（见 求值敌方条件 case42/45），已从本表移除；13/16/76/78 暂保留旧CD模型（爱你锚点通过），其汇编真身读 UltimateCD-nowCD 差值（entry12@0x21984dc/entry15@0x2198620 get_UltimateCD@0x219992c 减 +0x1a8 nowCD），与旧模型的等价性待独立锚点复核，不在SP1接入中擅改已锚定行为。
export const 默认CD条件 = {
    13: { 字段: 枚举.最大冷却, 比较: 枚举.至多 },
    16: { 字段: 枚举.最大冷却, 比较: 枚举.大于 },
    76: { 字段: 枚举.当前冷却, 比较: 枚举.至少 },
    78: { 字段: 枚举.当前冷却, 比较: 枚举.至多 },
};

export const 比较方式 = [枚举.等值, 枚举.不等, 枚举.大于, 枚举.至少, 枚举.小于, 枚举.至多];

export function 校验AI配置(配置) {
    for (const [编号, 条件] of Object.entries(配置.AICD条件 || {})) {
        if (!默认CD条件[编号] || ![枚举.最大冷却, 枚举.当前冷却].includes(条件.字段) || !比较方式.includes(条件.比较)) throw new Error(`无效的 AI 条件校准：${编号}`);
    }
}

function 比较冷却(条件, 单位, 参数) {
    const 数值 = (条件.字段 === 枚举.最大冷却 ? 单位.AI状态?.最大冷却 : 单位.AI状态?.当前冷却) ?? 0;
    // 比较码是单值整数枚举，switch 即"一码一支"的直译；未知码显式报错，不像旧 if 链把漏网值静默当成至多。
    switch (条件.比较) {
        case 枚举.等值: return 数值 === 参数;
        case 枚举.不等: return 数值 !== 参数;
        case 枚举.大于: return 数值 > 参数;
        case 枚举.至少: return 数值 >= 参数;
        case 枚举.小于: return 数值 < 参数;
        case 枚举.至多: return 数值 <= 参数;
        default: throw new Error(`未知的冷却比较方式：${条件.比较}`);
    }
}

export const 条件解释 = {
    2: '默认普攻', 16: '最大冷却大于参数', 23: '当前生命百分比低于参数', 31: 枚举.指定回合,
    34: '回合为参数一整数倍', 36: '回合至少参数一且偏移周期', 38: '周期与余数', 42: '当前冷却等于参数', 45: '当前冷却大于参数',
    12: '必杀冷却已就绪（UltimateCD-nowCD≤参数）', 42: '自身指定槽位技能已执行（整场）', 45: '自身指定槽位技能本回合已执行', 75: '指定槽位技能已执行', 86: '指定AI的槽位技能已执行（跨敌人查询）',
    56: '我方存活人数至多参数', 57: '敌方存活人数等于参数', 54: '敌方存活人数少于参数',
    60: '敌方当回合普攻次数至少参数', 61: '敌方当回合必杀次数至少参数', 62: '敌方当回合防御次数至少参数',
    74: '战斗开场', 76: '当前冷却至少参数', 78: '当前冷却至多参数', 80: '当前生命百分比至多参数',
    98: '我方指定技能状态层数至少参数', 100: '我方指定技能状态层数等于参数',
};

export function 求值敌方条件(条件, 上下文) {
    const { 编号, 参数一, 参数二 } = 条件;
    const { 状态, 单位 } = 上下文;
    switch (编号) {
        case 0: case 1: case 2: return true;
        // AI.checkCondition(0x2197ca0)：get_UltimateCD与TCharBattleData+0x1a8(nowCD)比较，nowCD+参数一>=ultimateCD才允许该技能行；NextTurn在nowCD<ultimateCD时推进1，DoAttack施放技能后清零，故AI16首回合普攻、nowCD到4时放魔导水鸟拳。actTimes与nowCD无关。
        case 12: return (单位.nowCD ?? 0) + 参数一 >= (单位.技能冷却 ?? 4);
        case 23: return 单位.生命 * 100 < 单位.生命上限 * 参数一;
        case 80: return 单位.生命 * 100 <= 单位.生命上限 * 参数一;
        case 31: return 状态.回合 === 参数一;
        // 汇编锚：AI.checkCondition(0x2198320) 跳转表 entry33（条件码34）→case块0x2198820 取 BattleSys.get_RoundCount(0x229a0a8)，跳公共尾段0x21988f0 做 sdiv/msub 求 回合%参数一，余数非0即假（cbnz→0x2199900 返回0），余0则落 0x2198a10 走 get_TurnUseSkill 位检查（每回合一次门，与条件2共用尾段）；参数二不参与取模，故 34=纯周期整除（回合为参数一整数倍），区别于 38 的 (回合-参数二)%参数一 偏移周期。每回合一次的重复触发由引擎 触发模式/已执行 机制承载，此处只判周期。
        case 34: return 参数一 > 0 && 状态.回合 % 参数一 === 0;
        // 汇编锚：checkCondition 跳转表 entry35（条件36）→case块0x21988a4 先 get_RoundCount cmp 参数一 b.lt假（回合>=参数一），再 (回合-参数二) sdiv/msub 参数一 余0真，落0x2198a10 get_TurnUseSkill 每回合一次门。与38同为偏移周期但下限独立取参数一（38下限=参数二>0?参数二:参数一），故36=(回合>=参数一)&&(回合-参数二)%参数一==0。SP2阶段组55051槽15(36参4,2)→回合6/10/14切回43232，与槽6(34参4)回合4/8/12切入55051交替。
        case 36: return 参数一 > 0 && 状态.回合 >= 参数一 && (状态.回合 - 参数二) % 参数一 === 0;
        case 38: {
            if (!(参数一 > 0)) return false;
            const 起始回合 = 参数二 > 0 ? 参数二 : 参数一;
            return 状态.回合 >= 起始回合 && (状态.回合 - 起始回合) % 参数一 === 0;
        }
        // AI.checkCondition入口0x2197b50，条件54跳表基0xc58e0e、入口基准0x2197c34→0x21983cc：读取敌方存活列表数量，cmp x8,x21后b.le到失败，故成立条件严格为存活数<参数一；8-1雷欧娜28893参数4=敌方存活至多3名时执行。
        case 54: return 状态.敌人.filter(项 => 项.生命 > 0).length < 参数一;
        // 汇编锚：checkCondition 跳转表 entry74（条件75）→case块0x2198fe8 取 get_HasUseSkill 位字段经 ValueUtil.GetValueBitCount0_n@0x2611a9c（(值>>参数一)&1）cmp#1 判位[参数一]==1，真则 bitset@0x2611f08(val0) 清该位并 set_HasUseSkill 回写（消费）后返回真。位索引=槽位（chkIsCanUseSkill 以行索引查位）。模拟器以 AI状态.已用位 按槽位置位承载（执行AI技能），此处判位[参数一]已置（=对应槽位技能已执行，如55051槽0-2名牌包包/香水/大衣→槽12-14 cond75参0/1/2选包包乱打/香水乱喷/大衣乱甩）。游戏真值会清位消费使名牌可再触发轮换，引擎现有 已执行 整场门控下每阶段入口各乱打触发一次，消费轮换待SP2独立实测锚点再精化（与SP3同属未实测关卡）。
        case 75: return ((单位.AI状态?.已用位 || 0) >>> 参数一 & 1) === 1;
        // 汇编锚：checkCondition 跳转表 entry41（条件42）→case块0x21989bc 取 get_HasUseSkill@0x2196ed8（整场已用位字典AI+0x40）经 GetValueBitCount0_n 判 bit[参数一]==1，再落0x2198a10 get_TurnUseSkill 判 bit[行索引]==0（本回合该行未执行门）；entry44（条件45）→case块0x21989f4 同构但首查 get_TurnUseSkill@0x219706c（每回合已用位字典AI+0x48，ChangeRound清零）bit[参数一]==1。故42="自身槽位参数一整场已执行"、45="自身槽位参数一本回合已执行"，均非CD比较——旧默认CD条件表把42/45当当前冷却等值/大于致SP1莉央42(2)永假（间隔1的当前冷却∈{0,1}永远≠2）全程待机、SP2 55051乱打按冷却大小而非名牌槽位联动。行索引门由引擎回合规则循环每行每回合至多执行一次天然承载（42/45行均触发模式1），此处只判参数一位。SP1莉央槽3-6(38周期 AND 42(2))=汤精力爆走→莉央槽2清自伤被动(37885)执行后才开始周期喂食；SP2 55051槽3-11(45(0/1/2))=对应名牌槽0/1/2本回合执行后联动乱打。
        case 42: return ((单位.AI状态?.已用位 || 0) >>> 参数一 & 1) === 1;
        case 45: return ((单位.AI状态?.本回合已用位 || 0) >>> 参数一 & 1) === 1;
        // 汇编锚：checkCondition 跳转表 entry85（条件86）→case块0x2199398 构造描述符入共享尾段0x2199524 调 BattleSys.CheckEnemyAIAction@0x22c73dc（建临时角色转 AI.CheckEnemyAIAction@0x219aa28），取 AI+0x40 共享字典[参数一] 经 GetValueBitCount0_n 判 bit[参数二]==1；字典键=AI编号（u16@AI+0x14，get_HasUseSkill@0x2196ed8 以自身AI编号读同字典证实跨AI共享），flag=0 纯查询不消费（87-90为flag=1消费变体）。SP1莉央槽2(37885清除自伤被动)在汤AI43226执行槽3精力爆走(血线<50%)后触发，即"参数一指定AI的已用技能位[参数二]已置"，与75同掩码载体但查的是别的敌人。
        case 86: {
            const 目标 = 状态.敌人.find(项 => (项.AI编号 || 项.编号) === 参数一);
            return ((目标?.AI状态?.已用位 || 0) >>> 参数二 & 1) === 1;
        }
        case 56: return 状态.队伍.filter(项 => 项.生命 > 0).length <= 参数一;
        case 57: return 状态.敌人.filter(项 => 项.生命 > 0).length === 参数一;
        case 60: case 61: case 62: return (状态.我方动作计数?.[[枚举.普攻, 枚举.必杀, 枚举.防御][编号 - 60]] || 0) >= 参数一;
        case 98: case 100: {
            // 汇编锚：AI.checkCondition(0x2198320) 跳转表 98→ChkCharsSkillState(比较=至少)/100→(比较=等值)；ChkCharsSkillState(0x229c9b8) 遍历玩家队伍 TSkillStateData 匹配 skillId==参数一，有效层数=mergeTimes、<1 时回退 duration（与 GetSkillIdMergeTimes 0x218e29c 的 -1 哨兵回退同构）。原包标记/计数/增益共用 TSkillStateData 载体（metadata 字段 skillId/mergeTimes/duration），模拟器分立 计数/状态标记/效果 三载体，此处按授予技能编号统一读取；旧实现只查状态标记致计数型引用（爱你 26607 过从甚密）条件永假。
            const 引用 = 原包机制.技能[参数一]?.效果;
            const 计数键 = 引用?.类型 === 枚举.计数 ? (引用.键 ?? 参数一) : null;
            return 状态.队伍.some(角色 => {
                const 层数 = 计数键 !== null ? (角色.计数?.[计数键] || 0) : Math.max(0,
                    ...(角色.状态标记 || []).filter(项 => 项.来源技能 === 参数一 && 项.剩余 > 0).map(项 => 项.层数 >= 1 ? 项.层数 : 项.剩余),
                    ...(角色.效果 || []).filter(项 => 项.来源技能 === 参数一 && 项.剩余 > 0).map(项 => 项.层数 >= 1 ? 项.层数 : 项.剩余));
                return 编号 === 98 ? 层数 >= 参数二 : 层数 === 参数二;
            });
        }
        case 74: return 上下文.时点 === 枚举.开场;
        default: {
            // CD 类条件（13/16/42/45/76/78）的字段与比较方式由 默认CD条件 跳转表给出（可被 配置.AICD条件 逐码覆盖），与上方固定条件码互不相交，故在 default 查表。
            if (默认CD条件[编号]) return 比较冷却(状态.配置?.AICD条件?.[编号] || 默认CD条件[编号], 单位, 参数一);
            throw new Error(`尚未实现 AI 条件 ${编号}（${参数一}，${参数二}）`);
        }
    }
}

const 回合位门条件 = new Set([2, 12, 34, 36, 38, 42]);

export function 匹配敌方规则(规则, 上下文) {
    const 条件 = 规则.条件.filter(项 => 项.编号 !== 0);
    if (!条件.length) return true;
    // checkCondition 的条件2及12/34/36/38/42分支在条件成立后进入 get_TurnUseSkill 的当前行位门；该位由 GetRandomChooseAct 在选中行动时置位，使多行动敌人下一次选择不会重复同一行。
    const 结果 = 条件.map(项 => 回合位门条件.has(项.编号) && ((上下文.单位.AI状态?.本回合已用位 || 0) & (1 << 规则.槽位)) !== 0 ? false : 求值敌方条件(项, 上下文));
    return 规则.条件连接 === 1 ? 结果.every(Boolean) : 结果.some(Boolean);
}
