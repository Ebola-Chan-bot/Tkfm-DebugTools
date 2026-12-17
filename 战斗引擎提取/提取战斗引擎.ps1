<#
.SYNOPSIS
  从天下布魔 APK 中提取完整战斗引擎汇编代码（NP AppGuard 加壳游戏专用）。
.DESCRIPTION
  基于已验证的提取管线：
  1. 从 APK 解压 libil2cpp.so、global-metadata.dat、native libs
  2. AES-ECB + LZ4 解密元数据，解析方法表
    3. 默认从当前 APK 的代码恢复流程取得 IL2CPP 汇编；可显式指定已有快照
  4. 按方法 token 反查地址，反汇编战斗引擎方法
  全部输出（APK解压/元数据明文/解密快照/战斗汇编/摘要.txt 等）集中在输出目录，自产文件一律中文命名

  依赖：Python 3.x + pycryptodome + lz4 + capstone + pyelftools + unicorn，支持普通 Python、Miniconda base 与命名环境。缺失时自动安装并再次验证；Python 缺少 pip 时自动通过 ensurepip 或 PyPA 官方引导脚本补齐。找不到可用环境时允许手动输入 Miniconda 目录；空输入会下载官方 Miniconda 并通过 UAC 以 AllUsers 模式安装到系统公共目录，Conda 依赖也安装到环境本身供所有用户共享。
.PARAMETER ApkPath
  原始 APK 路径
.PARAMETER OutDir
  输出目录（默认在 APK 同级 <APK名>_提取/）
.PARAMETER Snapshot
  已验证的内存快照路径；不提供时按当前 APK 的 ELF、重定位和初始化指令结构自动恢复 IL2CPP 代码注册表
.PARAMETER PythonPath
  可选的 Python 或 Miniconda 环境 python.exe 路径；不提供时探测普通 Python、Conda 环境变量、conda env list、常见目录及环境登记文件，并跳过不能实际运行的命令
.EXAMPLE
    .\提取战斗引擎.ps1 -ApkPath "<APK目录>\天下布魔-3.0.0-erolabs-com.pinkcore.tkfm.erolabs.apk"
#>
[CmdletBinding()]
param(
    [string]$ApkPath,
    [string]$OutDir,
    [string]$Snapshot,
    [string]$PythonPath,
    [string]$内部任务文件
)

$ErrorActionPreference = 'Stop'

function 捕获Python输出 {
    param([string]$路径, [string[]]$参数 = @())
    $临时根 = Join-Path ([IO.Path]::GetTempPath()) ("天下布魔-Python诊断-{0}" -f [guid]::NewGuid().ToString('N'))
    $stdout = "$临时根.out"
    $stderr = "$临时根.err"
    try {
        $引号参数 = @($参数) | ForEach-Object { '"{0}"' -f ($_ -replace '"', '\"') }
        $进程 = Start-Process -FilePath $路径 -ArgumentList $引号参数 -NoNewWindow -Wait -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        $输出文本 = @()
        if (Test-Path -LiteralPath $stdout) { $输出文本 += [IO.File]::ReadAllText($stdout) }
        if (Test-Path -LiteralPath $stderr) { $输出文本 += [IO.File]::ReadAllText($stderr) }
        return [pscustomobject]@{ 退出码 = $进程.ExitCode; 输出 = [string]::Join([Environment]::NewLine, $输出文本).Trim() }
    } finally {
        Remove-Item -LiteralPath $stdout, $stderr -Force -ErrorAction SilentlyContinue
    }
}

function 启用下载安全协议 {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
}

function 测试当前为管理员 {
    $身份 = [Security.Principal.WindowsIdentity]::GetCurrent()
    return [Security.Principal.WindowsPrincipal]::new($身份).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function 安装Python依赖 {
    param([string]$路径, [string[]]$前缀 = @(), [bool]$共享)
    $前缀 = @($前缀)
    if ($共享) { $env:PYTHONNOUSERSITE = '1' }
    & $路径 @前缀 -m pip --version *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host '[!] 当前 Python 没有可用 pip，正在通过 ensurepip 自举...' -ForegroundColor Yellow
        $ensurepip参数 = @('-m', 'ensurepip', '--upgrade')
        if (-not $共享) { $ensurepip参数 += '--user' }
        & $路径 @前缀 @ensurepip参数 | Out-Host
        if ($LASTEXITCODE -ne 0) {
            Write-Host '[!] ensurepip 不可用，改用 PyPA 官方引导脚本安装 pip...' -ForegroundColor Yellow
            $pip引导脚本 = Join-Path ([IO.Path]::GetTempPath()) ("天下布魔-pip引导-{0}.py" -f [guid]::NewGuid().ToString('N'))
            try {
                启用下载安全协议
                Invoke-WebRequest -Uri 'https://bootstrap.pypa.io/get-pip.py' -OutFile $pip引导脚本 -UseBasicParsing
                $引导参数 = @($pip引导脚本)
                if (-not $共享) { $引导参数 += '--user' }
                & $路径 @前缀 @引导参数 | Out-Host
                if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
            } finally {
                Remove-Item -LiteralPath $pip引导脚本 -Force -ErrorAction SilentlyContinue
            }
        }
        & $路径 @前缀 -m pip --version | Out-Host
        if ($LASTEXITCODE -ne 0) {
            Write-Host '[X] pip 自动安装后仍不可用，未启动提取；错误详情见上方输出。' -ForegroundColor Red
            return 1
        }
    }
    $安装参数 = @('install')
    if (-not $共享) { $安装参数 += '--user' }
    $安装参数 += @('pycryptodome', 'lz4', 'capstone', 'pyelftools', 'unicorn')
    & $路径 @前缀 -m pip @安装参数 | Out-Host
    return $LASTEXITCODE
}

function 添加解释器候选 {
    param([string]$路径, [string[]]$前缀 = @(), [string]$目录 = '', [string]$显示 = '')
    if ([string]::IsNullOrWhiteSpace($路径)) { return }
    if ([string]::IsNullOrWhiteSpace($目录)) {
        $目录 = if (Test-Path -LiteralPath $路径 -PathType Leaf) { [IO.Path]::GetDirectoryName($路径) } else { $路径 }
    }
    $前缀 = @($前缀)
    $键 = "$路径|`0$($前缀 -join ' ')"
    if (-not $script:候选键.Add($键)) { return }
    $共享 = (-not [string]::IsNullOrWhiteSpace($目录)) -and (Test-Path -LiteralPath (Join-Path $目录 'conda-meta') -PathType Container)
    if (-not $显示) { $显示 = "$路径 $($前缀 -join ' ')".Trim() }
    $script:候选解释器 += [pscustomobject]@{ 路径 = $路径; 前缀 = $前缀; 目录 = $目录; 显示 = $显示; 共享 = $共享; 依赖目录 = '' }
}

function 注册Conda环境 {
    param([string]$目录)
    if ([string]::IsNullOrWhiteSpace($目录)) { return }
    $python路径 = Join-Path $目录 'python.exe'
    if (Test-Path -LiteralPath $python路径 -PathType Leaf) {
        添加解释器候选 -路径 $python路径 -目录 $目录 -显示 "Conda：$python路径"
    }
}

function 发现Conda环境 {
    $环境目录 = @()
    foreach ($命令 in @(Get-Command conda -All -ErrorAction SilentlyContinue | Where-Object { $_.CommandType -in @('Application', 'ExternalScript', 'Function') })) {
        $调用 = if ($命令.CommandType -eq 'Function') { $命令.Name } else { $命令.Source }
        try {
            $输出 = & $调用 env list --json 2>$null
            if ($LASTEXITCODE -eq 0) {
                $信息 = ($输出 -join "`n") | ConvertFrom-Json
                $环境目录 += @($信息.envs)
                break
            }
        } catch {
            continue
        }
    }
    $环境登记 = Join-Path $env:USERPROFILE '.conda\environments.txt'
    if (Test-Path -LiteralPath $环境登记 -PathType Leaf) {
        $环境目录 += @(Get-Content -LiteralPath $环境登记 -ErrorAction SilentlyContinue)
    }
    $公共数据 = [Environment]::GetFolderPath('CommonApplicationData')
    $环境目录 += @(
        (Join-Path $公共数据 'Miniconda3'),
        (Join-Path $公共数据 'Anaconda3'),
        (Join-Path $env:USERPROFILE 'Miniconda3'),
        (Join-Path $env:USERPROFILE 'Anaconda3'),
        (Join-Path $env:USERPROFILE '.conda'),
        (Join-Path $env:LOCALAPPDATA 'Continuum\Miniconda3'),
        (Join-Path $env:LOCALAPPDATA 'Continuum\Anaconda3'),
        (Join-Path $env:SystemDrive 'tools\Miniconda3'),
        (Join-Path $env:SystemDrive 'Miniconda3')
    )
    foreach ($注册表 in @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )) {
        foreach ($条目 in @(Get-ItemProperty -Path $注册表 -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'Miniconda3|Anaconda3' -and $_.InstallLocation })) {
            $环境目录 += $条目.InstallLocation
        }
    }
    foreach ($目录 in @($环境目录 | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique)) {
        注册Conda环境 -目录 $目录.Trim().Trim('"')
        $命名环境 = Join-Path $目录.Trim().Trim('"') 'envs'
        foreach ($子环境 in @(Get-ChildItem -LiteralPath $命名环境 -Directory -ErrorAction SilentlyContinue)) {
            注册Conda环境 -目录 $子环境.FullName
        }
    }
}

function 选择可用解释器 {
    foreach ($候选 in $script:候选解释器) {
        $候选前缀 = @($候选.前缀)
        try {
            # 用进程级输出捕获读取完整异常；PowerShell 的原生命令 stderr 转换在 ErrorActionPreference=Stop 时可能只留下 Traceback 首行。
            $探测 = 捕获Python输出 -路径 $候选.路径 -参数 (@($候选前缀) + @('-c', 'import sys; sys.exit(0 if sys.version_info.major == 3 else 1)'))
            if ($探测.退出码 -eq 0) {
                $目录探测 = 捕获Python输出 -路径 $候选.路径 -参数 (@($候选前缀) + @('-c', 'import sysconfig; print(sysconfig.get_paths()["purelib"])'))
                if ($目录探测.退出码 -eq 0 -and $目录探测.输出) {
                    $候选.依赖目录 = @($目录探测.输出 -split '\r?\n')[-1].Trim()
                } else {
                    $候选.依赖目录 = Join-Path $候选.目录 'Lib\site-packages'
                }
                return $候选
            }
            $探测输出 = $探测.输出
            $探测退出码 = $探测.退出码
        } catch {
            $探测输出 = $_.Exception.Message
            $探测退出码 = 1
        }
        $script:解释器错误 += "$($候选.显示)（退出码 $探测退出码）：`r`n$探测输出"
    }
    return $null
}

function 调用提权任务 {
    param([string]$操作, [hashtable]$内容)
    $任务文件 = Join-Path ([IO.Path]::GetTempPath()) ("天下布魔-共享安装任务-{0}.json" -f [guid]::NewGuid().ToString('N'))
    $日志 = Join-Path ([IO.Path]::GetTempPath()) ("天下布魔-共享安装日志-{0}.txt" -f [guid]::NewGuid().ToString('N'))
    $任务内容 = $内容.Clone()
    $任务内容['操作'] = $操作
    $任务内容['日志'] = $日志
    try {
        $任务内容 | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $任务文件 -Encoding UTF8
        $参数 = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"{0}"' -f $PSCommandPath), '--%', '-内部任务文件', ('"{0}"' -f $任务文件))
        $进程参数 = @{ FilePath = (Get-Process -Id $PID).Path; ArgumentList = $参数; Wait = $true; PassThru = $true }
        if (测试当前为管理员) {
            $进程参数['NoNewWindow'] = $true
        } else {
            $进程参数['Verb'] = 'RunAs'
        }
        $进程 = Start-Process @进程参数
        if (Test-Path -LiteralPath $日志 -PathType Leaf) {
            Get-Content -LiteralPath $日志 | ForEach-Object { Write-Host $_ }
        }
        if ($进程.ExitCode -ne 0) {
            Write-Host "[X] $操作 失败，退出码 $($进程.ExitCode)；日志：$日志" -ForegroundColor Red
        } else {
            Remove-Item -LiteralPath $日志 -Force -ErrorAction SilentlyContinue
        }
        return $进程.ExitCode
    } catch {
        Write-Host "[X] 无法启动管理员任务：$($_.Exception.Message)" -ForegroundColor Red
        return 1
    } finally {
        Remove-Item -LiteralPath $任务文件 -Force -ErrorAction SilentlyContinue
    }
}

function 自动安装Miniconda {
    $目录 = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'Miniconda3'
    if (Test-Path -LiteralPath $目录) {
        throw "公共目录已存在但没有可用环境：$目录；未覆盖或删除现有文件。"
    }
    启用下载安全协议
    $索引地址 = 'https://repo.anaconda.com/miniconda/'
    $索引 = (Invoke-WebRequest -Uri $索引地址 -UseBasicParsing).Content
    $平台 = switch ($env:PROCESSOR_ARCHITECTURE) {
        'AMD64' { 'x86_64' }
        'ARM64' { 'arm64' }
        default { throw "当前 Windows 架构 $env:PROCESSOR_ARCHITECTURE 没有受支持的 64 位 Miniconda 安装包。" }
    }
    $匹配 = [regex]::Matches($索引, "Miniconda3-py313_[0-9.]+-\d+-Windows-$平台\.exe") | Select-Object -First 1
    if (-not $匹配) { throw '官方索引中没有 Python 3.13 的 Windows Miniconda 安装包。' }
    $安装文件名 = $匹配.Value
    $哈希匹配 = [regex]::Match($索引, [regex]::Escape($安装文件名) + '(?s).*?([0-9a-f]{64})')
    if (-not $哈希匹配.Success) { throw "官方索引中没有 $安装文件名 的 SHA256。" }
    $预期哈希 = $哈希匹配.Groups[1].Value.ToUpperInvariant()
    $安装器 = Join-Path ([IO.Path]::GetTempPath()) ("天下布魔-{0}-$安装文件名" -f [guid]::NewGuid().ToString('N'))
    try {
        Write-Host "[!] 下载官方 $安装文件名..." -ForegroundColor Yellow
        Invoke-WebRequest -Uri "$索引地址$安装文件名" -OutFile $安装器 -UseBasicParsing
        $实际哈希 = (Get-FileHash -LiteralPath $安装器 -Algorithm SHA256).Hash
        if ($实际哈希 -ne $预期哈希) { throw "Miniconda 安装包 SHA256 不匹配，已停止安装。" }
        $签名 = Get-AuthenticodeSignature -LiteralPath $安装器
        if ($签名.Status -ne 'Valid') { throw "Miniconda 安装包 Authenticode 签名无效（$($签名.Status)），已停止安装。" }
        Write-Host "[!] 通过管理员授权为所有用户安装到 $目录，不会修改系统 PATH 或默认 Python 登记。" -ForegroundColor Yellow
        $结果 = 调用提权任务 -操作 '安装Miniconda' -内容 @{ 安装器 = $安装器; 目录 = $目录 }
        if ($结果 -ne 0) { throw "Miniconda 系统安装失败，退出码 $结果。" }
        return $目录
    } finally {
        Remove-Item -LiteralPath $安装器 -Force -ErrorAction SilentlyContinue
    }
}

function 测试目录可写 {
    param([string]$目录)
    if ([string]::IsNullOrWhiteSpace($目录) -or -not (Test-Path -LiteralPath $目录 -PathType Container)) { return $false }
    $探针 = Join-Path $目录 (".天下布魔-写入测试-{0}.tmp" -f [guid]::NewGuid().ToString('N'))
    try {
        [IO.File]::WriteAllText($探针, '')
        return $true
    } catch {
        return $false
    } finally {
        Remove-Item -LiteralPath $探针 -Force -ErrorAction SilentlyContinue
    }
}

# 管理员子进程只执行安装，不运行 APK 提取；任务参数由父进程写入随机临时文件，完整输出回传给原窗口。
if ($内部任务文件) {
    $内部退出码 = 1
    $已开始记录 = $false
    try {
        $任务 = Get-Content -LiteralPath $内部任务文件 -Raw | ConvertFrom-Json
        Start-Transcript -LiteralPath $任务.日志 -Force | Out-Null
        $已开始记录 = $true
        switch ($任务.操作) {
            '安装Miniconda' {
                $安装参数 = @('/InstallationType=AllUsers', '/AddToPath=0', '/RegisterPython=0', '/S', "/D=$($任务.目录)")
                $安装进程 = Start-Process -FilePath $任务.安装器 -ArgumentList $安装参数 -Wait -PassThru
                if ($安装进程.ExitCode -ne 0) { throw "Miniconda 安装器退出码 $($安装进程.ExitCode)。" }
                $内部退出码 = 0
            }
            '安装共享依赖' {
                $env:PYTHONNOUSERSITE = '1'
                $任务前缀 = @()
                if ($任务.前缀) { $任务前缀 = @($任务.前缀) }
                $内部退出码 = 安装Python依赖 -路径 $任务.解释器路径 -前缀 $任务前缀 -共享 $true
            }
            default { throw "未知内部任务：$($任务.操作)" }
        }
    } catch {
        Write-Host "[X] 管理员任务失败：$($_.Exception.Message)" -ForegroundColor Red
        if (-not $内部退出码) { $内部退出码 = 1 }
    } finally {
        if ($已开始记录) { Stop-Transcript | Out-Null }
    }
    exit $内部退出码
}

if ([string]::IsNullOrWhiteSpace($ApkPath)) {
    Write-Host '[X] 缺少 APK 路径，用法：.\提取战斗引擎.ps1 -ApkPath <APK文件>' -ForegroundColor Red
    exit 2
}

# 命令存在不代表解释器可运行，Windows 应用执行别名和第三方 shim 都可能只返回 9009；逐个真实执行后再决定由哪个解释器负责安装和提取。
$候选解释器 = @()
$候选键 = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$解释器错误 = @()
if ($PythonPath) {
    添加解释器候选 -路径 $PythonPath
} else {
    if ($env:CONDA_PREFIX) { 注册Conda环境 -目录 $env:CONDA_PREFIX }
    foreach ($名称 in @('python', 'python3', 'py')) {
        foreach ($命令 in @(Get-Command $名称 -CommandType @('Application', 'ExternalScript') -All -ErrorAction SilentlyContinue)) {
            $前缀 = @()
            if ($名称 -eq 'py') { $前缀 = @('-3') }
            添加解释器候选 -路径 $命令.Source -前缀 $前缀
        }
    }
    发现Conda环境
}
$解释器 = 选择可用解释器
while (-not $解释器) {
    Write-Host '[!] 已发现候选目录，但没有通过最小 Python 运行检查；完整错误如下，不会把路径存在等同于环境可用。' -ForegroundColor Yellow
    $解释器错误 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
    $输入 = Read-Host '请输入 Miniconda 安装目录或环境目录；直接回车自动为所有用户安装，输入“取消”退出'
    if ($输入 -eq '取消') { exit 1 }
    if ([string]::IsNullOrWhiteSpace($输入)) {
        try {
            $安装目录 = 自动安装Miniconda
            注册Conda环境 -目录 $安装目录
        } catch {
            Write-Host "[X] $($_.Exception.Message)" -ForegroundColor Red
            exit 1
        }
    } else {
        $输入 = $输入.Trim().Trim('"').Trim("'")
        $目录 = if (Test-Path -LiteralPath $输入 -PathType Leaf) { [IO.Path]::GetDirectoryName($输入) } else { $输入 }
        if (-not (Test-Path -LiteralPath (Join-Path $目录 'conda-meta') -PathType Container) -or -not (Test-Path -LiteralPath (Join-Path $目录 'python.exe') -PathType Leaf)) {
            Write-Host '[X] 该目录不是有效的 Miniconda base 或命名环境，必须同时包含 conda-meta 与 python.exe。' -ForegroundColor Red
            continue
        }
        注册Conda环境 -目录 $目录
    }
    $解释器 = 选择可用解释器
    if (-not $解释器) { Write-Host '[X] 所选环境仍不能运行，请重新输入。' -ForegroundColor Red }
}
$解释器路径 = $解释器.路径
$解释器前缀 = @($解释器.前缀)
$共享环境 = [bool]$解释器.共享
if ($共享环境) {
    $env:PYTHONNOUSERSITE = '1'
    Write-Host "[√] 使用 Conda 共享环境：$($解释器.目录)"
} else {
    Write-Host "[√] 使用 Python：$($解释器.显示)"
}

# Conda 永远从环境自身解析依赖，不能让当前用户的 site-packages 通过检查而使其他用户缺包。
$依赖检查 = 'import Crypto.Cipher.AES, lz4.block, capstone, elftools, unicorn'
& $解释器路径 @解释器前缀 -c $依赖检查
if ($LASTEXITCODE -ne 0) {
    if ($共享环境 -and -not (测试目录可写 -目录 $解释器.依赖目录)) {
        Write-Host '[!] 通过管理员授权把依赖安装到 Conda 环境，供所有用户共享...' -ForegroundColor Yellow
        $安装结果 = 调用提权任务 -操作 '安装共享依赖' -内容 @{ 解释器路径 = $解释器路径; 前缀 = $解释器前缀 }
    } else {
        Write-Host $(if ($共享环境) { '[!] 安装 Conda 环境共享依赖...' } else { '[!] 安装 Python 用户依赖...' }) -ForegroundColor Yellow
        $安装结果 = 安装Python依赖 -路径 $解释器路径 -前缀 $解释器前缀 -共享 $共享环境
    }
    if ($安装结果 -ne 0) {
        Write-Host "[X] Python 依赖安装失败，退出码 $安装结果。请检查上方输出和网络；未启动提取。" -ForegroundColor Red
        exit $安装结果
    }
}
& $解释器路径 @解释器前缀 -c $依赖检查
if ($LASTEXITCODE -ne 0) {
    Write-Host "[X] 当前解释器仍无法导入全部依赖：$解释器路径。共享环境不会改用用户级包规避此错误。" -ForegroundColor Red
    exit 1
}

# 执行主脚本：放入关闭即终止的作业对象（Job Object），本 PowerShell 无论正常退出还是被强杀，内核都会自动终止 Python 及其全部后代模拟进程，杜绝孤儿进程
Add-Type -Namespace Win32 -Name JobGuard -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct BASIC_LIMIT {
    public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize;
    public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
}
[StructLayout(LayoutKind.Sequential)] public struct IO_COUNTERS {
    public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
}
[StructLayout(LayoutKind.Sequential)] public struct EXTENDED_LIMIT {
    public BASIC_LIMIT Basic; public IO_COUNTERS Io;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
}
[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateJobObjectW(IntPtr sa, string name);
[DllImport("kernel32.dll")] public static extern bool SetInformationJobObject(IntPtr job, int cls, ref EXTENDED_LIMIT info, uint len);
[DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
'@
$守护作业 = [Win32.JobGuard]::CreateJobObjectW([IntPtr]::Zero, $null)
if ($守护作业 -ne [IntPtr]::Zero) {
    $限制 = New-Object Win32.JobGuard+EXTENDED_LIMIT
    $限制.Basic.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    [Win32.JobGuard]::SetInformationJobObject($守护作业, 9, [ref]$限制, [Runtime.InteropServices.Marshal]::SizeOf($限制)) | Out-Null
}

$mainPy = Join-Path $PSScriptRoot "提取战斗引擎.py"
$pyArgs = @($mainPy, $ApkPath)
if ($OutDir) { $pyArgs += @("-o", $OutDir) }
if ($Snapshot) { $pyArgs += @("--snapshot", $Snapshot) }
$引号参数 = @($解释器前缀 + $pyArgs) | ForEach-Object { '"{0}"' -f $_ }
$主进程 = Start-Process -FilePath $解释器路径 -ArgumentList $引号参数 -NoNewWindow -PassThru
if ($守护作业 -ne [IntPtr]::Zero) {
    [Win32.JobGuard]::AssignProcessToJobObject($守护作业, $主进程.Handle) | Out-Null
}
$主进程.WaitForExit()
$退出码 = $主进程.ExitCode
if ($退出码 -ne 0) {
    Write-Host "[X] 提取未完成，Python 退出码 $退出码；错误详情见上方输出。" -ForegroundColor Red
}
exit $退出码
