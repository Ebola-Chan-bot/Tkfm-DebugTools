#!/usr/bin/env python3
"""
从 APK 提取的文件生成 IL2CPP 解密快照（Unicorn 模拟 NP 解包）。
宿主和目标在同一 Unicorn 实例中连续执行，不经过跨进程阶段快照。
"""
import sys, os, shutil, pathlib, subprocess
from ELF工具库 import 运行子进程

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
    print(f"[1/2] 准备模拟环境: {工作路径}")

    for 条目 in 模拟器文件列表:
        shutil.copy2(脚本目录 / 条目, 工作路径 / 条目)

    for 文件名 in ["libcompatible.so", "libil2cpp.so", "libstub.so", "libengine.so"]:
        源 = APK目录 / 文件名
        if 源.exists():
            shutil.copy2(源, 工作路径 / 文件名)

    print("[2/2] 同一 Unicorn 实例连续运行宿主和 IL2CPP 恢复")
    print("  不经过跨进程阶段快照；这可能需要几分钟...")
    环境变量 = os.environ.copy()
    环境变量['宿主工作目录'] = str(工作路径)
    环境变量.setdefault('指令上限', '5000000000')
    环境变量.setdefault('模拟超时微秒', '300000000')
    print(f"  模拟上限: {int(环境变量['模拟超时微秒'])/60000000:.1f} 分钟 / {int(环境变量['指令上限']):,} 条指令")
    恢复结果 = 运行子进程([sys.executable, str(工作路径 / "恢复IL2CPP代码.py")], cwd=str(工作路径),
                        stderr=subprocess.PIPE, text=True, timeout=int(环境变量['模拟超时微秒']) // 1000000 + 600, env=环境变量)
    if 恢复结果.returncode != 0 and 恢复结果.stderr:
        for 行 in 恢复结果.stderr.strip().split("\n")[-8:]:
            print(f"    ERR: {行}")
    if 恢复结果.returncode != 0:
        print(f"  [X] 连续代码恢复返回 {恢复结果.returncode}")
        return False
    快照路径 = 工作路径 / "il2cpp_snapshot.pkl"
    if not 快照路径.exists():
        print("  [X] 代码注册表未通过验证；工作区保留用于诊断，不将宿主库快照当成目标库结果")
        return False
    print(f"  [OK] 快照产出: {快照路径.name} ({快照路径.stat().st_size/1024/1024:.1f} MB)")

    输出副本路径 = 输出路径 / 快照路径.name
    shutil.copy2(快照路径, 输出副本路径)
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
