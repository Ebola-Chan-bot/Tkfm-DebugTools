"""在同一 Unicorn 实例中连续恢复 IL2CPP 代码注册表并返回目标内存。

宿主初始化入口、状态槽和真实实现表均从当前 ELF、重定位和 ARM64 指令结构解析，不按游戏版本或库散列分派。libil2cpp 的入口、SoLibraryStart 重定位和代码生成模块均从当前 ELF／内存镜像读取。
"""
import hashlib
import json
import os
from pathlib import Path
import pickle
import runpy
import struct

from unicorn import UcError, UC_HOOK_CODE
from unicorn.arm64_const import *
from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
from 宿主初始化解析 import 解析宿主布局


目标基址 = 0x8000000000


def 执行到返回(命名空间, 偏移, 标签, 指令上限=200_000_000, 超时微秒=10_000_000):
    模拟器 = 命名空间['模拟器']
    模拟器.reg_write(UC_ARM64_REG_SP, 命名空间['栈基址'] + 命名空间['栈大小'] - 0x2000)
    模拟器.reg_write(UC_ARM64_REG_LR, 命名空间['返回地址'])
    try:
        模拟器.emu_start(命名空间['基址'] + 偏移, 命名空间['返回地址'], timeout=超时微秒, count=指令上限)
    except UcError as 错误:
        raise RuntimeError(f"{标签}异常：PC={模拟器.reg_read(UC_ARM64_REG_PC):#x}，{错误}") from 错误
    当前地址 = 模拟器.reg_read(UC_ARM64_REG_PC)
    if 当前地址 != 命名空间['返回地址']:
        raise RuntimeError(f"{标签}未返回：PC={当前地址:#x}，预期={命名空间['返回地址']:#x}")
    print(f"{标签}已返回", flush=True)


def 初始化宿主(命名空间):
    模拟器 = 命名空间['模拟器']
    基址 = 命名空间['基址']
    布局 = 解析宿主布局(Path.cwd() / 'libcompatible.so', 模拟器, 基址)
    print('宿主布局：' + json.dumps(布局, ensure_ascii=False), flush=True)
    数据区 = 命名空间['模拟数据区']
    JNI函数表 = 数据区 + 0x40000
    JNI桩区 = 数据区 + 0x50000
    JNI环境 = 数据区 + 0x48000
    JNI对象 = 数据区 + 0x49000
    for 序号 in range(250):
        模拟器.mem_write(JNI函数表 + 序号 * 8, struct.pack('<Q', JNI桩区 + 序号 * 4))
        模拟器.mem_write(JNI桩区 + 序号 * 4, struct.pack('<I', 0xD65F03C0))
    模拟器.mem_write(JNI环境, struct.pack('<Q', JNI函数表))

    def JNI钩子(引擎, 地址, 大小, 用户数据):
        引擎.reg_write(UC_ARM64_REG_X0, 0)

    模拟器.hook_add(UC_HOOK_CODE, JNI钩子, begin=JNI桩区, end=JNI桩区 + 250 * 4)
    状态表 = 命名空间['分配内存'](0x4000)
    辅助状态表 = 命名空间['分配内存'](0x1000)
    模拟器.mem_write(基址 + 布局['宿主状态表'], struct.pack('<Q', 状态表))
    模拟器.mem_write(基址 + 布局['宿主索引槽'], struct.pack('<Q', 0))
    模拟器.mem_write(基址 + 布局['宿主标志槽'], struct.pack('<Q', 辅助状态表))
    模拟器.reg_write(UC_ARM64_REG_X0, JNI环境)
    模拟器.reg_write(UC_ARM64_REG_X1, JNI对象)
    模拟器.reg_write(UC_ARM64_REG_X2, 0)
    模拟器.reg_write(UC_ARM64_REG_X3, 0)
    执行到返回(命名空间, 布局['JNI入口'], '宿主 JNI 初始化')
    执行到返回(命名空间, 布局['实现设置器'], '宿主占位入口设置', 1_000_000)
    print('占位入口状态', bytes(模拟器.mem_read(基址 + 布局['真实实现槽'], 32)).hex(), flush=True)
    模拟器.mem_write(基址 + 布局['宿主初始化标志'], b'\x01')
    执行到返回(命名空间, 布局['实现设置器'], '宿主真实入口设置', 1_000_000)
    print('真实入口状态', bytes(模拟器.mem_read(基址 + 布局['真实实现槽'], 32)).hex(), flush=True)
    实现地址 = struct.unpack('<Q', bytes(模拟器.mem_read(基址 + 布局['真实实现槽'], 8)))[0]
    if not 基址 <= 实现地址 < 基址 + 0x200000:
        raise RuntimeError(f'宿主真实入口未建立：{实现地址:#x}')

    # 第一次真实设置器调用在初始化标志打开前建立占位入口，第二次在打开后建立真实入口，随后建立宿主 libc 表并执行回调注册。真实实现槽内是多个宿主函数入口，不能把其他阶段的地址误记为此槽的目标值。
    函数表 = 命名空间['分配内存'](0x400)
    已知函数 = {0x10: 'open', 0x18: 'close', 0x20: 'read', 0x28: 'write', 0x30: 'lseek', 0x38: 'fstat', 0xD8: 'pthread_mutex_lock', 0xE0: 'pthread_mutex_unlock', 0xE8: 'pthread_mutex_trylock', 0x110: 'pthread_rwlock_unlock', 0x118: 'pthread_rwlock_rdlock', 0x150: 'mmap', 0x168: 'write', 0x258: 'munmap'}
    for 偏移, 名称 in 已知函数.items():
        if 名称 in 命名空间['桩地址映射']:
            模拟器.mem_write(函数表 + 偏移, struct.pack('<Q', 命名空间['桩地址映射'][名称]))
    模拟器.mem_write(基址 + 布局['宿主函数表槽'], struct.pack('<Q', 函数表))
    模拟器.reg_write(UC_ARM64_REG_X0, 0)
    执行到返回(命名空间, 布局['回调初始化入口'], '宿主回调初始化', 500_000_000, 60_000_000)


def 加载目标库(命名空间):
    模拟器 = 命名空间['模拟器']
    原始数据 = Path('libil2cpp.so').read_bytes()
    from ELF工具库 import 加载ELF
    ELF文件, 文件 = 加载ELF('libil2cpp.so')
    加载段 = [段 for 段 in ELF文件.iter_segments() if 段.header.p_type == 'PT_LOAD']
    镜像大小 = max(段.header.p_vaddr + 段.header.p_memsz for 段 in 加载段)
    模拟器.mem_map(目标基址, (镜像大小 + 0xFFF) & ~0xFFF)
    for 段 in 加载段:
        头 = 段.header
        模拟器.mem_write(目标基址 + 头.p_vaddr, 原始数据[头.p_offset:头.p_offset + 头.p_filesz])
    动态段 = next(段 for 段 in ELF文件.iter_segments() if 段.header.p_type == 'PT_DYNAMIC')
    动态标签 = {}
    for 偏移 in range(0, len(动态段.data()), 16):
        标签, 值 = struct.unpack_from('<QQ', 动态段.data(), 偏移)
        if 标签 == 0:
            break
        动态标签[标签] = 值

    def 文件偏移(地址):
        for 段 in 加载段:
            头 = 段.header
            if 头.p_vaddr <= 地址 < 头.p_vaddr + 头.p_filesz:
                return 地址 - 头.p_vaddr + 头.p_offset
        raise ValueError(f'虚拟地址不在文件区：{地址:#x}')

    符号节 = next(节 for 节 in ELF文件.iter_sections() if 节.header.sh_type == 'SHT_DYNSYM')
    符号列表 = list(符号节.iter_symbols())
    包装槽 = None
    for 偏移 in range(动态标签[23], 动态标签[23] + 动态标签[2], 24):
        目标, 信息, 加数 = struct.unpack_from('<QQq', 原始数据, 文件偏移(偏移))
        if 符号列表[信息 >> 32].name == 'SoLibraryStart':
            包装槽 = 目标
            break
    if 包装槽 is None:
        raise RuntimeError('目标库缺少 SoLibraryStart 重定位')
    from elftools.elf.elffile import ELFFile
    with Path('libcompatible.so').open('rb') as 输入:
        宿主ELF = ELFFile(输入)
        宿主符号 = [符号 for 节 in 宿主ELF.iter_sections() if 节.header.sh_type == 'SHT_DYNSYM' for 符号 in 节.iter_symbols()]
    宿主包装入口 = next(符号 for 符号 in 宿主符号 if 符号.name == 'SoLibraryStart').entry.st_value
    模拟器.mem_write(目标基址 + 包装槽, struct.pack('<Q', 命名空间['基址'] + 宿主包装入口))
    return 原始数据, 加载段, 镜像大小, 动态标签, 文件偏移


def 启用独立映射(命名空间, 镜像大小):
    模拟器 = 命名空间['模拟器']
    真实全局表 = 命名空间['中断钩子'].__globals__
    真实全局表['安卓包库目录'] = str(Path.cwd()) + os.sep
    下一地址 = [0x9000000000]
    映射表 = {}

    def 分配映射(大小):
        大小 = (大小 + 0xFFF) & ~0xFFF
        if not 大小:
            return 0
        地址 = 下一地址[0]
        下一地址[0] += 大小
        模拟器.mem_map(地址, 大小)
        映射表[地址] = 大小
        return 地址

    def 释放映射(地址):
        if 地址 not in 映射表:
            return -22
        大小 = 映射表.pop(地址)
        模拟器.mem_unmap(地址, 大小)
        return 0

    原处理系统调用 = 命名空间['处理系统调用']

    def 处理系统调用(引擎):
        调用号 = 引擎.reg_read(UC_ARM64_REG_X8)
        if 调用号 == 222:
            引擎.reg_write(UC_ARM64_REG_X0, 分配映射(引擎.reg_read(UC_ARM64_REG_X1)))
            return
        if 调用号 == 215:
            引擎.reg_write(UC_ARM64_REG_X0, 释放映射(引擎.reg_read(UC_ARM64_REG_X0)) & 0xFFFFFFFFFFFFFFFF)
            return
        if 调用号 == 226:
            引擎.reg_write(UC_ARM64_REG_X0, 0)
            return
        原处理系统调用(引擎)

    真实全局表['处理系统调用'] = 处理系统调用
    目标路径 = '/data/app/lib/arm64/libil2cpp.so'
    真实全局表['已加载模块'].append((目标基址, 目标基址 + 镜像大小, 目标路径))
    真实全局表['进程映射内容'] += f'{目标基址:08x}-{目标基址 + 镜像大小:08x} r-xp 00000000 fd:00 1236 {目标路径}\n'.encode()


def 执行目标初始化(命名空间, 动态标签):
    模拟器 = 命名空间['模拟器']
    模拟器.reg_write(UC_ARM64_REG_SP, 命名空间['栈基址'] + 命名空间['栈大小'] - 0x1000)
    模拟器.reg_write(UC_ARM64_REG_LR, 命名空间['返回地址'])
    模拟器.reg_write(UC_ARM64_REG_X0, 0)
    错误 = None
    最近宿主调用 = []
    def 记录宿主调用(引擎, 地址, 大小, 用户数据):
        最近宿主调用.append((地址, 引擎.reg_read(UC_ARM64_REG_LR), 引擎.reg_read(UC_ARM64_REG_SP)))
        if len(最近宿主调用) > 16:
            del 最近宿主调用[0]
    if os.environ.get('诊断目标异常') == '1':
        模拟器.hook_add(UC_HOOK_CODE, 记录宿主调用, begin=命名空间['基址'], end=命名空间['基址'] + 0x200000)
    try:
        模拟器.emu_start(目标基址 + 动态标签[12], 命名空间['返回地址'], timeout=int(os.environ.get('模拟超时微秒', '300000000')), count=int(os.environ.get('指令上限', '5000000000')))
    except UcError as 异常:
        错误 = str(异常)
    if os.environ.get('诊断目标异常') == '1':
        模拟器.hook_del(记录宿主调用)
        if 错误:
            print('目标异常前宿主调用：' + repr(最近宿主调用), flush=True)
            print('失败寄存器：' + repr({f'x{i}': hex(模拟器.reg_read(UC_ARM64_REG_X0+i)) for i in range(31)}), flush=True)
    停止地址 = 模拟器.reg_read(UC_ARM64_REG_PC)
    已返回 = 停止地址 == 命名空间['返回地址']
    print(f'目标初始化返回={已返回} PC={停止地址:#x} 错误={错误!r}', flush=True)
    if 已返回 and 错误 is None:
        # 只有 DT_INIT 返回才执行动态初始化数组，与真实 ELF 加载器的调用顺序一致。
        for 标签, 大小标签 in ((25, 26), (27, 28)):
            for 序号 in range(动态标签.get(大小标签, 0) // 8):
                地址 = struct.unpack('<Q', bytes(模拟器.mem_read(目标基址 + 动态标签[标签] + 序号 * 8, 8)))[0]
                if 地址:
                    执行到返回({**命名空间, '基址': 目标基址}, 地址, f'目标初始化数组 {标签}/{序号}')
    return {'初始化已返回': 已返回, '初始化停止地址': 停止地址, '初始化错误': 错误}


def 核验代码注册表(命名空间, 镜像大小):
    模拟器 = 命名空间['模拟器']
    镜像 = bytes(模拟器.mem_read(目标基址, 镜像大小))
    名称地址集 = set()
    搜索起点 = 0
    while True:
        位置 = 镜像.find(b'Assembly-CSharp.dll\0', 搜索起点)
        if 位置 < 0:
            break
        名称地址集.add(目标基址 + 位置)
        搜索起点 = 位置 + 1
    for 序号, (名称指针,) in enumerate(struct.iter_unpack('<Q', memoryview(镜像)[:镜像大小 // 8 * 8])):
        偏移 = 序号 * 8
        if 名称指针 not in 名称地址集 or 偏移 + 24 > 镜像大小:
            continue
        _, 方法数量, 方法指针表 = struct.unpack_from('<QQQ', 镜像, 偏移)
        if not 0 < 方法数量 < 200000 or not 目标基址 <= 方法指针表 < 目标基址 + 镜像大小 or 方法指针表 + 方法数量 * 8 > 目标基址 + 镜像大小:
            continue
        入口 = struct.unpack_from('<Q', 镜像, 方法指针表 - 目标基址)[0]
        if not 目标基址 <= 入口 <= 目标基址 + 镜像大小 - 4:
            continue
        入口偏移 = 入口 - 目标基址
        指令 = next(Cs(CS_ARCH_ARM64, CS_MODE_ARM).disasm(镜像[入口偏移:入口偏移 + 4], 入口), None)
        if 指令 is None:
            continue
        return {'代码注册表可读': True, '代码生成模块偏移': 偏移, '方法数量': 方法数量, '方法指针表': 方法指针表}
    return {'代码注册表可读': False}


def 保存快照(命名空间, 镜像大小):
    模拟器 = 命名空间['模拟器']
    区域列表 = []
    for 起始, 结束, 权限 in 模拟器.mem_regions():
        长度 = 结束 - 起始 + 1
        if 起始 == 命名空间['堆基址']:
            长度 = min(长度, (命名空间['堆指针'][0] - 起始 + 0xFFF) & ~0xFFF)
        elif 起始 == 命名空间['栈基址']:
            起始 = 命名空间['栈基址'] + 命名空间['栈大小'] - 0x20000
            长度 = 0x20000
        elif 起始 == 命名空间['线程本地存储']:
            长度 = 0x1000
        区域列表.append((起始, 长度, bytes(模拟器.mem_read(起始, 长度))))
    with Path('il2cpp_snapshot.pkl').open('wb') as 输出:
        pickle.dump(区域列表, 输出, protocol=pickle.HIGHEST_PROTOCOL)
    with Path('il2cpp_snapshot_上下文.pkl').open('wb') as 输出:
        pickle.dump(模拟器.context_save(), 输出)
    with Path('il2cpp_snapshot_进程状态.pkl').open('wb') as 输出:
        pickle.dump({'堆指针': 命名空间['堆指针'][0], '下一个文件描述符': 命名空间['下一个文件描述符'][0], '文件描述符表': dict(命名空间['文件描述符表']), '随机数状态': 命名空间['随机数状态'][0]}, 输出)
    镜像 = bytearray(镜像大小)
    镜像[:] = bytes(模拟器.mem_read(目标基址, 镜像大小))
    Path('目标内存.bin').write_bytes(镜像)


def 恢复代码(工作目录):
    工作目录 = Path(工作目录).resolve()
    os.chdir(工作目录)
    实际指纹 = hashlib.sha256(Path('libcompatible.so').read_bytes()).hexdigest()
    # 正式模块位于提取器目录，输入 ELF 位于当前 APK 工作区；不使用复制脚本或阶段快照。
    os.environ['宿主工作目录'] = str(工作目录)
    命名空间 = runpy.run_path(str(Path(__file__).resolve().with_name('NP自解密模拟.py')), run_name='连续恢复')
    if 命名空间['崩溃信息'][0] is not None:
        raise RuntimeError(f'宿主 DT_INIT 未正常完成：{命名空间["崩溃信息"][0]}')
    宿主停止地址 = 命名空间['模拟器'].reg_read(UC_ARM64_REG_PC)
    if not 命名空间['宿主已交接'] and 宿主停止地址 != 命名空间['返回地址']:
        raise RuntimeError(f'宿主 DT_INIT 未返回且未到达交接点：PC={宿主停止地址:#x}，可调整宿主模拟超时微秒')
    初始化宿主(命名空间)
    原始数据, 加载段, 镜像大小, 动态标签, 文件偏移 = 加载目标库(命名空间)
    启用独立映射(命名空间, 镜像大小)
    状态 = 执行目标初始化(命名空间, 动态标签)
    状态.update(核验代码注册表(命名空间, 镜像大小))
    状态['宿主SHA256'] = 实际指纹
    Path('代码恢复状态.json').write_text(json.dumps(状态, ensure_ascii=False, indent=2), encoding='utf-8')
    if not 状态['代码注册表可读']:
        raise RuntimeError('代码注册表仍不可读，不保存可能被误用的快照')
    结果 = {'目标内存': bytes(命名空间['模拟器'].mem_read(目标基址, 镜像大小)), '状态': 状态}
    if os.environ.get('保存目标快照') == '1':
        保存快照(命名空间, 镜像大小)
    print(f'代码注册表已恢复：方法数量={状态["方法数量"]}，初始化已返回={状态["初始化已返回"]}', flush=True)
    命名空间['中断钩子'].__globals__['日志'].close()
    return 结果


if __name__ == '__main__':
    恢复代码(Path.cwd())
