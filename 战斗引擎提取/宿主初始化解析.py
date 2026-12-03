"""按 ARM64 指令结构解析 NP 宿主初始化所需入口和全局槽。

这里不记录游戏版本、库散列或绝对入口地址。地址来自当前 ELF 的导出符号、ADRP/LDR 引用和共享的指令结构；解析失败时拒绝继续，避免静默套用错误地址。
"""
from pathlib import Path
import struct

from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
from elftools.elf.elffile import ELFFile


JNI初始化符号 = '_Z20A44BAF7AF07D564F8D42P7_JNIEnvP8_jobjectll'


def 读取动态符号(ELF文件):
    return [符号 for 节 in ELF文件.iter_sections() if 节.header.sh_type == 'SHT_DYNSYM' for 符号 in 节.iter_symbols()]


def 读取动态标签(ELF文件):
    标签表 = {}
    for 段 in ELF文件.iter_segments():
        if 段.header.p_type != 'PT_DYNAMIC':
            continue
        数据 = 段.data()
        for 偏移 in range(0, len(数据), 16):
            标签, 值 = struct.unpack_from('<QQ', 数据, 偏移)
            if 标签 == 0:
                break
            标签表.setdefault(标签, 值)
    return 标签表


def 读取唯一符号(ELF文件, 名称):
    匹配 = [符号 for 符号 in 读取动态符号(ELF文件) if 符号.name == 名称 and 符号.entry.st_shndx != 'SHN_UNDEF']
    if len(匹配) != 1:
        raise RuntimeError(f'宿主导出符号 {名称} 数量异常：{len(匹配)}')
    return 匹配[0]


def 指令形状(指令):
    """保留指令及寄存器关系，隐藏随构建漂移的绝对地址和偏移。"""
    if 指令.mnemonic in ('adrp', 'b', 'bl', 'cbz', 'cbnz', 'tbz', 'tbnz'):
        return 指令.mnemonic
    参数 = 指令.op_str
    if '#' in 参数 and 指令.mnemonic not in ('mov', 'movk', 'cmp', 'and', 'orr'):
        参数 = 参数.split('#')[0] + '<偏移>'
    return f'{指令.mnemonic} {参数}'


class 宿主布局解析器:
    def __init__(self, 库路径, 模拟器, 基址):
        self.库路径 = Path(库路径)
        self.模拟器 = 模拟器
        self.基址 = 基址
        self.ELF文件 = ELFFile(self.库路径.open('rb'))
        self.反汇编器 = Cs(CS_ARCH_ARM64, CS_MODE_ARM)
        self.反汇编器.skipdata = True

    def 读取代码(self, 偏移, 大小):
        return bytes(self.模拟器.mem_read(self.基址 + 偏移, 大小))

    def 反汇编(self, 偏移, 大小):
        return list(self.反汇编器.disasm(self.读取代码(偏移, 大小), 偏移))

    def 符号(self, 名称):
        return 读取唯一符号(self.ELF文件, 名称).entry.st_value

    def 全局引用(self, 起始, 大小, 指令类型=None):
        """跟踪 ADRP 建立的页基址及 ADD 偏移，返回当前镜像中全局指针指向的地址。"""
        引用 = []
        寄存器 = {}
        for 指令 in self.反汇编(起始, 大小):
            参数 = [项.strip() for 项 in 指令.op_str.split(',')]
            if 指令.mnemonic == 'adrp':
                寄存器[参数[0]] = int(参数[1].lstrip('#'), 0)
            elif 指令.mnemonic == 'add' and len(参数) >= 3 and 参数[1] in 寄存器 and 参数[2].startswith('#'):
                寄存器[参数[0]] = 寄存器[参数[1]] + int(参数[2].lstrip('#'), 0)
            elif 指令.mnemonic in ('ldr', 'ldrb', 'ldrh', 'ldrsw') and len(参数) >= 2 and 参数[1].startswith('['):
                基址寄存器 = 参数[1].lstrip('[')
                if 基址寄存器 not in 寄存器:
                    continue
                地址 = 寄存器[基址寄存器]
                if len(参数) > 2 and 参数[2].startswith('#'):
                    地址 += int(参数[2].rstrip(']').lstrip('#'), 0)
                if 地址 < self.基址:
                    地址 += self.基址
                if not self.基址 <= 地址 < self.基址 + 0x300000:
                    continue
                if 指令类型 and 指令.mnemonic not in 指令类型:
                    continue
                try:
                    指针 = struct.unpack('<Q', self.读取代码(地址 - self.基址, 8))[0]
                except Exception:
                    指针 = 0
                if self.基址 <= 指针 < self.基址 + 0x300000:
                    引用.append({'指令': 指令, '地址': 指针 - self.基址, 'GOT': 地址 - self.基址, '指针': 指针})
            if 指令.mnemonic == 'ret':
                break
        return 引用

    def 解析状态对象(self):
        """从 JNI 尾部真实的槽指针读取与成员访问识别宿主状态对象。"""
        符号 = 读取唯一符号(self.ELF文件, JNI初始化符号)
        入口 = 符号.entry.st_value
        引用 = self.全局引用(入口, 符号.entry.st_size, ('ldr',))
        if len(引用) < 3:
            raise RuntimeError('JNI 初始化中可解析的全局状态引用不足')
        # 尾部访问全局上下文后，状态表、索引和辅助表按此顺序读取。辅助表与状态表之间可穿插代码入口，不应把它们当成状态对象的一部分。
        尾部起点 = max(序号 for 序号 in range(len(引用) - 2) if 引用[序号]['GOT'] == 引用[3]['GOT'])
        状态表 = 引用[尾部起点 + 1]['地址']
        索引槽 = 引用[尾部起点 + 3]['地址']
        标志槽 = 引用[尾部起点 + 4]['地址']
        return {
            'JNI入口': 入口,
            '宿主状态表': 状态表,
            '宿主索引槽': 索引槽,
            '宿主标志槽': 标志槽,
        }

    def 按结构找函数(self, 角色):
        """在可执行段中寻找共享初始化实现的同构结构，不保存任何版本入口地址。"""
        结构表 = {
            '实现设置器': ['adrp', 'ldr x8, [x8, <偏移>', 'adrp', 'ldr x9, [x9, <偏移>', 'mov w10, #0x7250', 'ldrb w8, [x8]', 'adrp', 'adrp', 'ldr x11, [x11, <偏移>', 'cmp w8, #0', 'csel x9, x10, x9, eq', 'adrp', 'ldr x13, [x13, <偏移>', 'ldr x10, [x10, <偏移>', 'mov w12, #0x3420', 'csel x11, x12, x11, eq', 'adrp', 'str x9, [x10]', 'adrp', 'ldr x9, [x9, <偏移>', 'ldr x12, [x12, <偏移>', 'mov w8, #0x4580', 'mov w10, #0x7510', 'csel x8, x8, x13, eq', 'str x11, [x12]'],
            '回调初始化入口': ['stp x29, x30, [sp, <偏移>', 'str x28, [sp, <偏移>', 'stp x20, x19, [sp, <偏移>', 'mov x29, sp', 'sub sp, sp, <偏移>', 'mrs x20, tpidr_el0', 'ldr x8, [x20, <偏移>', 'stur x8, [x29, <偏移>', 'adrp', 'ldrb w9, [x8, <偏移>', 'tbnz', 'adrp', 'add x10, x10, <偏移>', 'mov w11, #8', 'ands x12, x10, <偏移>', 'sub x11, x11, x12', 'cset w13, eq', 'cmp x11, #4', 'cset w11, hi', 'mov x19, x0', 'mov w9, #1', 'orr w11, w13, w11', 'strb w9, [x8, <偏移>', 'tbz'],
        }
        形状 = 结构表[角色]
        锚点 = {'实现设置器': ('mov', 'w10, #0x7250'), '回调初始化入口': ('sub', 'sp, sp, #0x430')}[角色]
        命中 = []
        for 段 in self.ELF文件.iter_segments():
            头 = 段.header
            if 头.p_type != 'PT_LOAD' or not 头.p_flags & 1:
                continue
            指令列表 = self.反汇编(头.p_vaddr, 头.p_filesz)
            for 序号, 指令 in enumerate(指令列表):
                if 序号 < 4 or 指令.mnemonic != 锚点[0]:
                    continue
                if 锚点[0] == 'mov':
                    指令字 = struct.unpack_from('<I', self.读取代码(指令.address, 4))[0]
                    if (指令字 & 0xFFE00000) != 0x52800000 or (指令字 >> 5) & 0xFFFF != 0x7250:
                        continue
                elif 锚点[0] == 'sub':
                    指令字 = struct.unpack_from('<I', self.读取代码(指令.address, 4))[0]
                    if (指令字 & 0xFF000000) != 0xD1000000 or (指令字 >> 10) & 0xFFF != 0x430:
                        continue
                起始 = 指令列表[序号 - 4].address
                if [指令形状(指令) for 指令 in 指令列表[序号 - 4:序号 - 4 + len(形状)]] == 形状:
                    命中.append(起始)
        if len(命中) != 1:
            raise RuntimeError(f'{角色}的同构结构在当前库中的唯一匹配失败：{命中}')
        return 命中[0]

    def 解析(self):
        布局 = self.解析状态对象()
        布局['宿主包装入口'] = self.符号('SoLibraryStart')
        布局['实现设置器'] = self.按结构找函数('实现设置器')
        布局['回调初始化入口'] = self.按结构找函数('回调初始化入口')
        设置引用 = self.全局引用(布局['实现设置器'], 25 * 4, ('ldr',))
        if len(设置引用) < 6:
            raise RuntimeError('入口设置器未解析出完整的真实实现表')
        布局['宿主初始化标志'] = 设置引用[0]['地址']
        布局['真实实现槽'] = 设置引用[4]['地址']
        布局['宿主函数表槽'] = self.解析函数表槽(布局['宿主状态表'])
        return 布局

    def 解析函数表槽(self, 状态表):
        """真实代码对 libc 全局槽先 ldr GOT，再 ldr [槽] 并调用表内函数；从 GOT 重定位中识别它，不使用绝对槽地址。"""
        标签 = 读取动态标签(self.ELF文件)
        加载段 = [段 for 段 in self.ELF文件.iter_segments() if 段.header.p_type == 'PT_LOAD']
        def 文件偏移(地址):
            for 段 in 加载段:
                头 = 段.header
                if 头.p_vaddr <= 地址 < 头.p_vaddr + 头.p_filesz:
                    return 地址 - 头.p_vaddr + 头.p_offset
            raise RuntimeError(f'重定位地址不在文件区：{地址:#x}')
        重定位目标 = {}
        for 表标签, 大小标签 in ((7, 8), (23, 2)):
            for 位置 in range(标签.get(表标签, 0), 标签.get(表标签, 0) + 标签.get(大小标签, 0), 24):
                GOT, 信息, 目标 = struct.unpack_from('<QQq', self.库路径.read_bytes(), 文件偏移(位置))
                if 目标:
                    重定位目标[GOT] = 目标
        候选 = set()
        for 段 in 加载段:
            头 = 段.header
            if not 头.p_flags & 1:
                continue
            指令列表 = self.反汇编(头.p_vaddr, 头.p_filesz)
            for 序号, 指令 in enumerate(指令列表):
                if 指令.mnemonic != 'adrp':
                    continue
                参数 = 指令.op_str.split(',')
                if len(参数) != 2 or not 参数[1].lstrip().startswith('#'):
                    continue
                页地址 = int(参数[1].strip().lstrip('#'), 0)
                寄存器 = 参数[0].strip()
                for 后续序号, 后续 in enumerate(指令列表[序号 + 1:序号 + 8], 序号 + 1):
                    if 后续.mnemonic != 'ldr' or not 后续.op_str.startswith(f'{寄存器}, [{寄存器}, #'):
                        continue
                    GOT = 页地址 + int(后续.op_str.split('#')[1].split(']')[0], 0)
                    if GOT not in 重定位目标:
                        continue
                    后续片段 = 指令列表[后续序号 + 1:后续序号 + 8]
                    已读对象 = False
                    已读表函数 = False
                    对象寄存器 = None
                    函数寄存器 = None
                    for 项 in 后续片段:
                        if 项.mnemonic != 'ldr' or not 项.op_str.startswith('x'):
                            continue
                        操作数 = [值.strip() for 值 in 项.op_str.split(',')]
                        if len(操作数) < 2 or not 操作数[1].startswith('['):
                            continue
                        基址寄存器 = 操作数[1].lstrip('[').split(']')[0].split(',')[0].strip()
                        if not 已读对象 and 基址寄存器 == 寄存器:
                            对象寄存器 = 操作数[0]
                            已读对象 = True
                        elif 已读对象 and 基址寄存器 == 对象寄存器:
                            函数寄存器 = 操作数[0]
                            项偏移 = 操作数[2].rstrip(']').lstrip('#') if len(操作数) > 2 else '0'
                            if 项偏移.startswith('0x') and int(项偏移, 16) in (0x158, 0x160, 0x178):
                                已读表函数 = True
                                break
                    if 已读对象 and 已读表函数 and any(项.mnemonic == 'blr' for 项 in 后续片段):
                        候选.add(重定位目标[GOT])
        if len(候选) != 1:
            raise RuntimeError(f'宿主 libc 函数表槽的间接调用候选不唯一：{[hex(项) for 项 in 候选]}')
        return 候选.pop()


def 解析宿主布局(库路径, 模拟器, 基址):
    解析器 = 宿主布局解析器(库路径, 模拟器, 基址)
    try:
        return 解析器.解析()
    finally:
        解析器.ELF文件.close()
