#!/usr/bin/env python3
"""
从 APK 提取的文件生成 IL2CPP 解密快照（Unicorn 模拟 NP 解包）。
自动修补模拟器脚本中的硬编码路径，无需手动准备。
"""
import sys, os, shutil, pathlib, subprocess
from ELF工具库 import 运行子进程

def 修补脚本(源文件: pathlib.Path, 目标文件: pathlib.Path, 工作目录: pathlib.Path):
    """将脚本中的硬编码路径替换为工作目录"""
    文本 = 源文件.read_text(encoding="utf-8", errors="replace")
    旧基路径 = "C:/Users/vhtmf/AppData/Local/Temp/np-unpack"
    新基路径 = str(工作目录).replace("\\", "/")
    文本 = 文本.replace(旧基路径, 新基路径)
    目标文件.write_text(文本, encoding="utf-8")

def 生成快照(APK提取目录: str, 输出目录: str, 脚本目录: str = None):
    """
    参数:
      APK提取目录: 提取的 APK 文件目录（含 libcompatible.so, libil2cpp.so 等）
      输出目录: 输出目录（快照保存在此）
      脚本目录: 模拟器脚本目录（默认与本脚本同目录）
    """
    # 全部转为绝对路径：子进程 cwd 设为工作目录后，相对路径会被再解析一次导致路径翻倍
    APK目录 = pathlib.Path(APK提取目录).resolve()
    输出路径 = pathlib.Path(输出目录).resolve()
    if 脚本目录 is None:
        脚本目录 = pathlib.Path(__file__).parent.resolve()
    else:
        脚本目录 = pathlib.Path(脚本目录).resolve()

    输出路径.mkdir(parents=True, exist_ok=True)

    for 文件名 in ["libcompatible.so", "libil2cpp.so"]:
        if not (APK目录 / 文件名).exists():
            print(f"[X] 缺少 {文件名}，请先从 APK 提取")
            return False

    模拟器文件列表 = ["NP自解密模拟.py", "恢复IL2CPP代码.py", "宿主初始化解析.py", "ELF工具库.py"]

    for 条目 in 模拟器文件列表:
        if not (脚本目录 / 条目).exists():
            print(f"[X] 缺少模拟器文件: {条目}")
            return False

    工作路径 = 输出路径 / "模拟工作区"
    # 工作区由生成器独占，只含模拟输入和本次产物；清空旧快照才能避免失败时误用上一次的代码镜像。
    if 工作路径.exists():
        shutil.rmtree(工作路径)
    工作路径.mkdir(parents=True, exist_ok=True)
    print(f"[1/3] 准备模拟环境: {工作路径}")

    for 条目 in 模拟器文件列表:
        shutil.copy2(脚本目录 / 条目, 工作路径 / 条目)

    for 文件名 in ["libcompatible.so", "libil2cpp.so", "libstub.so", "libengine.so"]:
        源 = APK目录 / 文件名
        if 源.exists():
            shutil.copy2(源, 工作路径 / 文件名)

    print("[2/3] 修补模拟器路径")
    # 恢复IL2CPP代码.py只读取当前工作目录，不做旧脚本的路径替换；NP自解密模拟.py仍负责首阶段的日志与快照落点。
    修补脚本(工作路径 / "NP自解密模拟.py", 工作路径 / "NP自解密模拟.py", 工作路径)

    print("[3/3] 运行 NP 解包模拟（Unicorn）")
    print("  这可能需要几分钟...")

    Python解释器 = sys.executable or "python"

    print("  阶段 1: libcompatible DT_INIT ...")
    首阶段环境 = os.environ.copy()
    首阶段环境['宿主工作目录'] = str(工作路径)
    阶段1结果 = 运行子进程([Python解释器, str(工作路径 / "NP自解密模拟.py")], cwd=str(工作路径),
                        capture_output=True, text=True, timeout=600, env=首阶段环境)
    if 阶段1结果.returncode != 0:
        print(f"  [!] NP自解密模拟.py 返回 {阶段1结果.returncode}")
        print(f"  stdout: {阶段1结果.stdout[-500:]}")
        print(f"  stderr: {阶段1结果.stderr[-500:]}")
        return False

    内存快照文件 = 工作路径 / "阶段1快照_内存.pkl"
    if not 内存快照文件.exists():
        print("  [X] 阶段1未产生 阶段1快照_内存.pkl")
        return False
    print(f"  [OK] 阶段1快照_内存.pkl ({内存快照文件.stat().st_size/1024/1024:.1f} MB)")

    print("  阶段 2: 通用宿主初始化与 libil2cpp 代码恢复...")
    环境变量 = os.environ.copy()
    环境变量['宿主工作目录'] = str(工作路径)
    环境变量.setdefault('指令上限', '5000000000')
    环境变量.setdefault('模拟超时微秒', '300000000')
    print(f"  模拟上限: {int(环境变量['模拟超时微秒'])/60000000:.1f} 分钟 / {int(环境变量['指令上限']):,} 条指令")
    # 子进程硬超时大于模拟上限并留出保存快照的时间；不依赖旧版硬编码地址的 IL2CPP解密模拟.py。
    阶段2硬超时 = int(环境变量['模拟超时微秒']) // 1000000 + 600
    阶段2结果 = 运行子进程([Python解释器, str(工作路径 / "恢复IL2CPP代码.py")], cwd=str(工作路径),
                        stderr=subprocess.PIPE, text=True, timeout=阶段2硬超时, env=环境变量)
    if 阶段2结果.returncode != 0 and 阶段2结果.stderr:
        for 行 in 阶段2结果.stderr.strip().split("\n")[-8:]:
            print(f"    ERR: {行}")
    if 阶段2结果.returncode != 0:
        print(f"  [X] 代码恢复脚本返回 {阶段2结果.returncode}")
        return False
    快照路径 = 工作路径 / "il2cpp_snapshot.pkl"
    if not 快照路径.exists():
        print("  [X] 代码注册表未通过验证；工作区保留用于诊断，不将宿主库快照当成目标库结果")
        return False
    print(f"  [OK] 快照产出: {快照路径.name} ({快照路径.stat().st_size/1024/1024:.1f} MB)")

    输出副本路径 = 输出路径 / 快照路径.name
    shutil.copy2(快照路径, 输出副本路径)
    print(f"  [OK] 快照: {输出副本路径.name} ({输出副本路径.stat().st_size/1024/1024:.1f} MB)")
    for 后缀 in ["_上下文.pkl", "_进程状态.pkl"]:
        条目 = 快照路径.parent / (快照路径.stem.replace("_内存", "") + 后缀)
        if 条目.exists():
            shutil.copy2(条目, 输出路径 / 条目.name)
    # 全部输出（从解压到汇编）集中在 -o 目录：同名诊断文件也随本次代码恢复覆盖，避免残留旧报告。
    for 条目 in sorted(工作路径.iterdir()):
        if 条目.is_file() and 条目.suffix in ('.bin', '.txt', '.pkl', '.json'):
            shutil.copy2(条目, 输出路径 / 条目.name)
    shutil.rmtree(工作路径, ignore_errors=True)
    return True


if __name__ == "__main__":
    import argparse
    参数解析器 = argparse.ArgumentParser(description="生成 IL2CPP 解密快照")
    参数解析器.add_argument("apk_content", help="APK 提取目录")
    参数解析器.add_argument("-o", "--out", help="输出目录", default=".")
    参数解析器.add_argument("--script-dir", help="模拟器脚本目录", default=None)
    命令行参数 = 参数解析器.parse_args()
    成功标志 = 生成快照(命令行参数.apk_content, 命令行参数.out, 命令行参数.script_dir)
    sys.exit(0 if 成功标志 else 1)
