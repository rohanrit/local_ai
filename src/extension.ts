import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';
import { BackendClient } from './backendClient';
import { ChatViewProvider } from './chatPanel';
import { AgentActivationManager } from './agentActivation';
import { AgentPanelProvider } from './agentPanel';
import { AgentTaskTreeProvider } from './agentTaskProvider';
import { AgentPermissionManager } from './agentPermissions';
import { FileChangeManager } from './fileChangeManager';
import { registerAgentCommands } from './agentCommands';
import { EditorIntegration } from './editorIntegration';

let backend: BackendClient | undefined;

function getDefaultModelsDir(context: vscode.ExtensionContext): string {
  const dir = path.join(context.globalStorageUri.fsPath, 'models');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore
  }
  return dir;
}

function getManagedVenvPython(context: vscode.ExtensionContext): string {
  const venvDir = path.join(context.globalStorageUri.fsPath, 'venv');
  if (process.platform === 'win32') {
    return path.join(venvDir, 'Scripts', 'python.exe');
  }
  return path.join(venvDir, 'bin', 'python');
}

async function runCommand(
  output: vscode.OutputChannel,
  command: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv }
): Promise<void> {
  output.appendLine(`$ ${command} ${args.join(' ')}`);
  await new Promise<void>((resolve, reject) => {
    const child = cp.spawn(command, args, {
      cwd: opts?.cwd,
      env: opts?.env || process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (d: Buffer) => output.append(formatOutput(d)));
    child.stderr?.on('data', (d: Buffer) => output.append(formatOutput(d)));
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command failed (exit ${code}): ${command} ${args.join(' ')}`));
    });
  });
}

function formatOutput(d: Buffer): string {
  const text = d.toString('utf8');
  return text.includes('\0') ? text.replace(/\0/g, '') : text;
}

function getWslRequirementsPath(context: vscode.ExtensionContext): string {
  const winPath = path.join(context.extensionUri.fsPath, 'backend', 'requirements-standalone.txt');
  const m = winPath.match(/^([a-zA-Z]):[\\\/](.*)$/);
  if (!m) return winPath.replace(/\\/g, '/');
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
}

function getWslBackendPath(context: vscode.ExtensionContext): string {
  const winPath = path.join(context.extensionUri.fsPath, 'backend');
  const m = winPath.match(/^([a-zA-Z]):[\\\/](.*)$/);
  if (!m) return winPath.replace(/\\/g, '/');
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
}

/** Rebuild backend bytecode fresh so deleted/stale caches are always regenerated on setup. */
function rebuildBackendCache(backendDir: string): void {
  try {
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '__pycache__') {
            fs.rmSync(full, { recursive: true, force: true });
          } else {
            walk(full);
          }
        }
      }
    };
    walk(backendDir);
  } catch (e) {
    // Best-effort cleanup.
    void e;
  }
}

async function ensureWslDistro(output: vscode.OutputChannel, distro: string): Promise<boolean> {
  if (process.platform !== 'win32') {
    throw new Error('The WSL fallback can only be set up from Windows.');
  }

  let installedDistros: string[] = [];
  try {
    const stdout = await new Promise<Buffer>((resolve, reject) => {
      cp.execFile('wsl.exe', ['--list', '--quiet'], { encoding: 'buffer', timeout: 10000 }, (err, data) => {
        if (err) {
          reject(err);
        } else {
          resolve(data);
        }
      });
    });
    const listing = (stdout.includes(0) ? stdout.toString('utf16le') : stdout.toString('utf8')).replace(/\0/g, '');
    installedDistros = listing
      .split(/\r?\n/)
      .map((name) => name.trim().replace(/^\*\s*/, ''))
      .filter(Boolean);
  } catch (err) {
    output.appendLine(`[setup-wsl] Could not list installed WSL distributions: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (installedDistros.some((name) => name.toLowerCase() === distro.toLowerCase())) {
    return false;
  }

  output.appendLine(`[setup-wsl] Installing WSL distribution "${distro}" if required...`);
  try {
    await runCommand(output, 'wsl.exe', ['--install', '--no-launch', '--distribution', distro]);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not install WSL distribution "${distro}". Run PowerShell as Administrator and execute ` +
      `"wsl --install --distribution ${distro}", then restart Windows if prompted. Details: ${detail}`
    );
  }

  return true;
}

function posixQuote(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function posixPythonToken(s: string): string {
  const v = String(s || '').trim();
  if (v.startsWith('~/')) {
    return `"$HOME/${v.slice(2).replace(/"/g, '\\"')}"`;
  }
  if (/^[A-Za-z0-9_./-]+$/.test(v)) {
    return v;
  }
  return posixQuote(v);
}

function detectNvidiaGpu(): boolean {
  try {
    cp.execFileSync('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], { timeout: 3000, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function findCudaWheelUrl(pythonExe: string, output: vscode.OutputChannel): Promise<string | null> {
  const script = [
    'import sys, urllib.request, re',
    'cp = "cp%d%d" % sys.version_info[:2]',
    'plat = "win_amd64" if sys.platform == "win32" else "linux_x86_64"',
    'for cu in ("cu124", "cu123", "cu121"):',
    '  try:',
    '    url = "https://abetlen.github.io/llama-cpp-python/whl/%s/llama-cpp-python/" % cu',
    '    html = urllib.request.urlopen(url, timeout=8).read().decode("utf-8", "ignore")',
    '    links = [m for m in re.findall(r\'href="([^"]+)"\', html) if (cp + "-" + cp) in m and plat in m and m.startswith("https://")]',
    '    if links:',
    '      print(links[0])',
    '      break',
    '  except Exception:',
    '    pass',
  ].join('\n');
  try {
    const out = await new Promise<string>((resolve, reject) => {
      cp.execFile(pythonExe, ['-c', script], { timeout: 20000 }, (err, stdout) => {
        if (err) reject(err); else resolve(String(stdout || '').trim());
      });
    });
    return out || null;
  } catch (e) {
    output.appendLine(`[gpu] CUDA wheel lookup failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

async function installCudaLlama(pythonExe: string, output: vscode.OutputChannel): Promise<boolean> {
  const wheel = await findCudaWheelUrl(pythonExe, output);
  if (!wheel) {
    output.appendLine('[gpu] No prebuilt CUDA wheel found for this Python/platform.');
    return false;
  }
  output.appendLine(`[gpu] Installing CUDA-enabled llama-cpp-python: ${wheel}`);
  await runCommand(output, pythonExe, [
    '-m', 'pip', 'install', '--force-reinstall', '--no-deps', '--no-cache-dir',
    '--only-binary=:all:', wheel,
  ]);
  try {
    const out = await new Promise<string>((resolve, reject) => {
      cp.execFile(pythonExe, ['-c', 'import llama_cpp; print("GPU_OFFLOAD=" + str(bool(llama_cpp.llama_supports_gpu_offload())))'],
        { timeout: 20000 }, (err, stdout, stderr) => {
          if (err) reject(new Error(String(stderr || err.message))); else resolve(String(stdout || ''));
        });
    });
    output.appendLine(`[gpu] Verification: ${out.trim()}`);
    return out.includes('GPU_OFFLOAD=True');
  } catch (e) {
    output.appendLine(`[gpu] Verification failed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

async function setupGpuEnvironment(
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
  pythonExe?: string
): Promise<{ ok: boolean; wsl: boolean }> {
  const cfg = vscode.workspace.getConfiguration('ritai');
  const useWsl = cfg.get<boolean>('useWsl', false);
  const targetPython = pythonExe || (
    useWsl
      ? cfg.get<string>('wslPythonPath', '~/ai-proj-venv/bin/python') || '~/ai-proj-venv/bin/python'
      : getManagedVenvPython(context)
  );

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Rit AI: Setting up full GPU acceleration...', cancellable: false },
    async (progress) => {
      progress.report({ message: useWsl ? 'Installing CUDA llama-cpp in WSL...' : 'Installing CUDA llama-cpp...' });
      if (useWsl) {
        const distro = cfg.get<string>('wslDistro', 'Ubuntu') || 'Ubuntu';
        const py = posixPythonToken(targetPython);
        const script = [
          'import sys, urllib.request, re',
          'cp = "cp%d%d" % sys.version_info[:2]',
          'for cu in ("cu124", "cu123", "cu121"):',
          '  try:',
          '    html = urllib.request.urlopen("https://abetlen.github.io/llama-cpp-python/whl/%s/llama-cpp-python/" % cu, timeout=8).read().decode("utf-8","ignore")',
          '    links = [m for m in re.findall(r\'href="([^"]+)"\', html) if (cp+"-"+cp) in m and "linux_x86_64" in m and m.startswith("https://")]',
          '    if links: print(links[0]); break',
          '  except Exception: pass',
        ].join('\n');
        const findCmd = `${py} -c ${posixQuote(script)}`;
        const url = (await new Promise<string>((resolve) => {
          cp.execFile('wsl.exe', ['-d', distro, '--', 'bash', '-lc', findCmd], { timeout: 30000 },
            (err, stdout) => resolve(err ? '' : String(stdout || '').trim()));
        }));
        if (url) {
          await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
            `${py} -m pip install --force-reinstall --no-deps --no-cache-dir --only-binary=:all: ${posixQuote(url)}`]);
          await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
            `${py} -c ${posixQuote('import llama_cpp; print("GPU_OFFLOAD=" + str(bool(llama_cpp.llama_supports_gpu_offload())))')}`]);
        }
        return;
      }
      await installCudaLlama(targetPython, output);
    }
  );

  await context.globalState.update('ritai.gpuSetupAttempted', true);
  return { ok: true, wsl: useWsl };
}

async function setupWslEnvironment(context: vscode.ExtensionContext, output: vscode.OutputChannel): Promise<string> {
  const cfg = vscode.workspace.getConfiguration('ritai');
  const distro = cfg.get<string>('wslDistro', 'Ubuntu') || 'Ubuntu';
  const wslVenvPath = cfg.get<string>('wslPythonPath', '~/ai-proj-venv/bin/python') || '~/ai-proj-venv/bin/python';
  const reqPath = getWslRequirementsPath(context);

  const newlyInstalled = await ensureWslDistro(output, distro);
  if (newlyInstalled) {
    throw new Error(
      `WSL distribution "${distro}" was installed. Open it from the Windows Start menu once to create its Linux user, ` +
      'then run "Rit AI: Setup WSL Fallback" again.'
    );
  }

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Rit AI: Setting up WSL backend...',
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: 'Preparing WSL Python environment...' });
      
      // First, create the venv if it doesn't exist
      const venvCheckScript = `if ! test -x '${wslVenvPath.replace(/'/g, `'\\''`)}'  2>/dev/null; then echo 'missing'; else echo 'exists'; fi`;
      const venvStatus = await new Promise<string>((resolve) => {
        cp.execFile('wsl.exe', ['-d', distro, '--', 'bash', '-c', venvCheckScript],
          { timeout: 5000 }, (err, stdout) => resolve(String(stdout || 'missing').trim()));
      });
      
      let activePython = 'python3';
      if (venvStatus === 'missing') {
        output.appendLine('[setup-wsl] Creating Python venv in WSL...');
        try {
          // Try to create venv with system python3
          await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
            '(python3 -m venv ~/ai-proj-venv 2>/dev/null) || (python3.12 -m venv ~/ai-proj-venv 2>/dev/null) || (echo "venv creation failed"; exit 1)']);
          activePython = wslVenvPath;
           output.appendLine('[setup-wsl] Venv created successfully.');
        } catch (e) {
          output.appendLine(`[setup-wsl] Venv creation failed, using system python3: ${e instanceof Error ? e.message : String(e)}`);
          activePython = 'python3';
        }
      } else {
        activePython = wslVenvPath;
         output.appendLine('[setup-wsl] Using existing venv.');
      }
      
      const activePy = posixPythonToken(activePython);

      progress.report({ message: 'Building backend dependencies in WSL (fresh, no cache)...' });
      const wslBackend = getWslBackendPath(context);
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
        `find ${posixQuote(wslBackend)} -type d -name __pycache__ -prune -exec rm -rf {} + 2>/dev/null || true`]);
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', `${activePy} -m ensurepip --upgrade || true`]);
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', `${activePy} -m pip install --no-cache-dir --upgrade pip || true`]);
      try {
        await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
          `${activePy} -m pip install --no-cache-dir --upgrade --force-reinstall -r ${posixQuote(reqPath)}`]);
      } catch (e) {
        output.appendLine(`[setup-wsl] pip install requirements failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
        `${activePy} -m compileall -q ${posixQuote(wslBackend)} || true`]);

      progress.report({ message: 'Installing GPU-enabled llama-cpp-python in WSL...' });
      const hasNvidia = await new Promise<boolean>((resolve) => {
        cp.execFile('wsl.exe', ['-d', distro, '--', 'bash', '-lc', 'nvidia-smi >/dev/null 2>&1'], { timeout: 10000 },
          (err) => resolve(!err));
      });
      if (hasNvidia) {
        // Prefer a manually downloaded wheel (avoids long in-app download), then fall back to the cu124 index.
        const installCuda = [
          'LOCAL_WHEEL=$(ls -1t ~/' + 'llama_cpp_python-*-cp*-linux_x86_64.whl 2>/dev/null | head -1 || true)',
          'if [ -n "$LOCAL_WHEEL" ]; then',
          '  echo "Using local CUDA wheel: $LOCAL_WHEEL"',
          '  ' + activePy + ' -m pip install --force-reinstall --no-deps --no-cache-dir "$LOCAL_WHEEL" || true',
          'else',
          '  echo "Installing CUDA llama-cpp-python (cu124)..."',
          '  ' + activePy + ' -m pip install --force-reinstall --no-deps --no-cache-dir --only-binary=:all: --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cu124 "llama-cpp-python==0.3.4" || true',
          'fi',
        ].join('\n');
        try {
          await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', installCuda]);
        } catch (e) {
          output.appendLine(`[setup-wsl] CUDA wheel install failed, falling back to CPU wheel: ${e instanceof Error ? e.message : String(e)}`);
          await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
            `${activePy} -m pip install --force-reinstall --no-cache-dir --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu llama-cpp-python || true`]);
        }
      } else {
        await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
          `${activePy} -m pip install --force-reinstall --no-cache-dir --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu llama-cpp-python || true`]);
      }

      progress.report({ message: 'Linking CUDA runtime libraries in WSL...' });
      // Ensure nvidia pip CUDA libs and libgomp are discoverable by llama_cpp.
      const linkCmd = [
        `${activePy} -m pip install --no-cache-dir --index-url https://pypi.org/simple nvidia-cublas-cu12 nvidia-cuda-runtime-cu12 nvidia-cuda-nvrtc-cu12 >/dev/null 2>&1 || true`,
        `LLIB=$(${activePy} -c "import llama_cpp,os; print(os.path.join(os.path.dirname(llama_cpp.__file__),'lib'))")`,
        `NVP=$(${activePy} -c "import site,glob,os; b=site.getsitepackages()+[site.getusersitepackages()]; print(' '.join(sum([glob.glob(os.path.join(p,'nvidia','*','lib')) for p in b],[])))")`,
        'for d in $NVP; do for f in "$d"/*.so*; do ln -sf "$f" "$LLIB/$(basename $f)" 2>/dev/null || true; done; done',
        // libgomp fallback (needed by some CUDA builds)
        'if ! ldconfig -p 2>/dev/null | grep -q libgomp.so.1 && [ ! -f "$LLIB/libgomp.so.1" ]; then cd /tmp && apt download libgomp1 >/dev/null 2>&1 && dpkg-deb -x libgomp1_*_amd64.deb /tmp/lg && cp /tmp/lg/usr/lib/x86_64-linux-gnu/libgomp.so.1* "$LLIB/" || true; fi',
        'echo CUDA_LIBS_LINKED=ok',
      ].join('\n');
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', linkCmd]);

      progress.report({ message: 'Verifying llama-cpp-python in WSL...' });
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
        `${activePy} -c "import llama_cpp; print('llama_cpp OK'); print('GPU_OFFLOAD=' + str(bool(llama_cpp.llama_supports_gpu_offload())))"`]);
    }
  );

  await cfg.update('useWsl', true, vscode.ConfigurationTarget.Global);
  await cfg.update('wslDistro', distro, vscode.ConfigurationTarget.Global);
  await cfg.update('wslPythonPath', wslVenvPath, vscode.ConfigurationTarget.Global);
  await context.globalState.update('ritai.wslFallbackPrompted', true);
  await context.globalState.update('ritai.gpuSetupAttempted', true);
  output.appendLine('[setup-wsl] Enabled ritai.useWsl = true (full GPU via WSL).');
  return wslVenvPath;
}

async function validateWslPython(distro: string, pythonPath: string, output: vscode.OutputChannel): Promise<string> {
  /**Verify that the Python path exists in WSL and has basic packages. Falls back to system python3 if needed. */
  try {
    const testScript = `
      py_path='${pythonPath.replace(/'/g, `'\\''`)}'
      if ! test -x "$py_path" 2>/dev/null; then
        echo "python3"
        exit 0
      fi
      # Test if llama_cpp can be imported
      if "$py_path" -c "import llama_cpp" 2>/dev/null; then
        echo "$py_path"
      else
        # Check if it has pip and can install
        if "$py_path" -m pip --version >/dev/null 2>&1; then
          echo "$py_path:needs_packages"
        else
          echo "python3"
        fi
      fi
    `;
    const result = await new Promise<string>((resolve) => {
      cp.execFile('wsl.exe', ['-d', distro, '--', 'bash', '-c', testScript],
        { timeout: 10000 }, (err, stdout) => {
          resolve(String(stdout || 'python3').trim());
        });
    });
    const [actualPython, status] = result.split(':');
    if (status === 'needs_packages') {
      output.appendLine(`[python-check] ${actualPython} found but missing llama_cpp. Consider running setup.`);
    }
    return actualPython || 'python3';
  } catch (e) {
    output.appendLine(`[python-check] Could not validate WSL Python: ${e instanceof Error ? e.message : String(e)}`);
    return 'python3';
  }
}

async function ensureBackendBytecode(context: vscode.ExtensionContext, output: vscode.OutputChannel): Promise<void> {
  const backendDir = path.join(context.extensionUri.fsPath, 'backend');
  const cacheDir = path.join(backendDir, '__pycache__');
  if (fs.existsSync(cacheDir)) return;
  const cfg = vscode.workspace.getConfiguration('ritai');
  if (cfg.get<boolean>('useWsl', false)) {
    const distro = cfg.get<string>('wslDistro', 'Ubuntu') || 'Ubuntu';
    const py = posixPythonToken(cfg.get<string>('wslPythonPath', '~/ai-proj-venv/bin/python') || '~/ai-proj-venv/bin/python');
    try {
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc',
        `${py} -m compileall -q ${posixQuote(getWslBackendPath(context))}`]);
    } catch (e) {
      output.appendLine(`[backend-build] WSL compileall skipped: ${e instanceof Error ? e.message : String(e)}`);
    }
    return;
  }
  const py = getManagedVenvPython(context);
  const python = fs.existsSync(py) ? py : (cfg.get<string>('pythonPath', 'python') || 'python');
  try {
    await runCommand(output, python, ['-m', 'compileall', '-q', backendDir]);
  } catch (e) {
    output.appendLine(`[backend-build] compileall skipped: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function maybeAutoSetupGpu(
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
  backendClient: BackendClient,
  chatProvider: ChatViewProvider
): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('ritai');
  if (!cfg.get<boolean>('autoSetupGpu', true)) return;
  if (context.globalState.get<boolean>('ritai.gpuSetupAttempted', false)) return;
  if (!detectNvidiaGpu() && process.platform !== 'darwin') return;

  let perf: Record<string, any>;
  try {
    perf = await backendClient.getPerformance();
  } catch {
    return;
  }
  const gpu = perf.gpu as { available?: boolean; name?: string } | undefined;
  const llama = perf.llamaGpuSupport as { supports_gpu_offload?: boolean; cuda_build?: boolean; error?: string } | undefined;
  if (!gpu?.available) return;
  if (llama?.supports_gpu_offload || llama?.cuda_build) {
    await context.globalState.update('ritai.gpuSetupAttempted', true);
    return;
  }
  // WinError 4551 is handled by the WSL fallback prompt; don't reinstall over a blocked DLL.
  try {
    const status = await backendClient.getStatus();
    if (/4551|Application Control|blocked this file/i.test(String(status.engineError || ''))) {
      return;
    }
  } catch { /* ignore */ }

  await context.globalState.update('ritai.gpuSetupAttempted', true);
  output.appendLine(`[gpu] ${gpu.name || 'GPU'} detected but llama-cpp is CPU-only. Installing full CUDA runtime automatically...`);
  try {
    await setupEnvironment(context, output);
    await backendClient.stop();
    await backendClient.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
    const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
    if (dirs.length > 0) {
      try { await backendClient.setModelDirectories(dirs); } catch { /* ignore */ }
    }
    await chatProvider.pushStatus();
    await chatProvider.pushModels();
    void vscode.window.showInformationMessage('Rit AI full GPU runtime installed. Reload your model to use full GPU acceleration.');
  } catch (e) {
    output.appendLine(`[gpu] Automatic GPU setup failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function maybeOfferWslFallback(
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
  backendClient: BackendClient,
  chatProvider: ChatViewProvider
): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('ritai');
  if (cfg.get<boolean>('useWsl', false)) {
    return;
  }
  if (context.globalState.get<boolean>('ritai.wslFallbackPrompted', false)) {
    return;
  }
  let engineError = '';
  try {
    engineError = String((await backendClient.getStatus()).engineError || '');
  } catch {
    return;
  }
  if (!/4551|Application Control|blocked this file|WinError/i.test(engineError)) {
    return;
  }
  await context.globalState.update('ritai.wslFallbackPrompted', true);

  const auto = cfg.get<boolean>('autoSetupGpu', true);
  let choice: string | undefined = 'Use WSL Fallback';
  if (!auto) {
    choice = await vscode.window.showWarningMessage(
      'Windows blocked llama-cpp-python (WinError 4551). Switch Rit AI to the WSL GPU fallback?',
      'Use WSL Fallback',
      'Later'
    );
  } else {
    output.appendLine('[setup-wsl] WinError 4551 detected; auto-switching to WSL GPU fallback.');
  }
  if (choice !== 'Use WSL Fallback') {
    return;
  }
  try {
    output.show(true);
    await setupWslEnvironment(context, output);
    await backendClient.stop();
    await backendClient.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
    const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
    if (dirs.length > 0) {
      await backendClient.setModelDirectories(dirs);
    }
    await chatProvider.pushStatus();
    await chatProvider.pushModels();
    vscode.window.showInformationMessage('Rit AI is now running via WSL GPU fallback. Reload your model for full GPU acceleration.');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`[wsl-fallback] ${message}`);
    vscode.window.showErrorMessage(`Rit AI WSL fallback failed: ${message}`);
  }
}

async function setupEnvironment(context: vscode.ExtensionContext, output: vscode.OutputChannel): Promise<string> {
  const cfg = vscode.workspace.getConfiguration('ritai');
  if (cfg.get<boolean>('useWsl', false)) {
    output.appendLine('[setup] ritai.useWsl is enabled; setting up WSL fallback instead of the Windows venv.');
    return await setupWslEnvironment(context, output);
  }
  const basePython = cfg.get<string>('pythonPath', 'python') || 'python';
  const venvDir = path.join(context.globalStorageUri.fsPath, 'venv');
  const venvPython = getManagedVenvPython(context);
  const reqFile = path.join(context.extensionUri.fsPath, 'backend', 'requirements-standalone.txt');

  fs.mkdirSync(context.globalStorageUri.fsPath, { recursive: true });
  let activePython = venvPython;

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Rit AI: Setting up environment...',
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: 'Creating fresh virtual environment...' });
      // Always remove and recreate venv to ensure clean state (important for updates and reinstalls)
      if (fs.existsSync(venvDir)) {
        try {
          fs.rmSync(venvDir, { recursive: true, force: true });
          output.appendLine('[setup] Removed stale venv; creating fresh one.');
        } catch (e) {
          output.appendLine(`[setup] Could not remove old venv: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      await runCommand(output, basePython, ['-m', 'venv', venvDir]);

      progress.report({ message: 'Upgrading pip...' });
      try {
        await runCommand(output, venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip']);
      } catch (e) {
        output.appendLine(`[setup] pip upgrade failed, trying recovery: ${e}`);
        try {
          await runCommand(output, venvPython, ['-m', 'pip', 'install', '--ignore-installed', '--no-deps', 'pip']);
        } catch (e2) {
          output.appendLine(`[setup] pip recovery also failed (continuing): ${e2}`);
        }
      }

      progress.report({ message: 'Building backend dependencies (fresh, no cache)...' });
      rebuildBackendCache(path.join(context.extensionUri.fsPath, 'backend'));
      if (fs.existsSync(reqFile)) {
        await runCommand(output, venvPython, [
          '-m', 'pip', 'install', '--no-cache-dir', '--upgrade', '--force-reinstall', '-r', reqFile,
        ]);
      }
      progress.report({ message: 'Compiling backend Python sources...' });
      await runCommand(output, venvPython, ['-m', 'compileall', '-q', path.join(context.extensionUri.fsPath, 'backend')]);

      progress.report({ message: 'Installing llama-cpp-python (GPU-enabled if available)...' });
      const gpuOk = detectNvidiaGpu() ? await installCudaLlama(venvPython, output) : false;
      if (!gpuOk) {
        try {
          await runCommand(output, venvPython, ['-m', 'pip', 'install', '--upgrade', '--only-binary=:all:', 'llama-cpp-python']);
        } catch (e) {
          output.appendLine(`[setup] Prebuilt-only llama-cpp-python install failed, retrying with extra index: ${e}`);
          await runCommand(output, venvPython, [
            '-m', 'pip', 'install', '--upgrade',
            '--extra-index-url', 'https://abetlen.github.io/llama-cpp-python/whl/cpu',
            'llama-cpp-python',
          ]);
        }
      }

      progress.report({ message: 'Verifying llama-cpp-python...' });
      try {
        await runCommand(output, venvPython, ['-c', 'from llama_cpp import Llama; import llama_cpp; print("llama_cpp OK, GPU=" + str(bool(llama_cpp.llama_supports_gpu_offload())))']);
      } catch (e) {
        output.appendLine(`[setup] WARNING: llama-cpp-python installed but could not be imported. ${e}`);
        output.appendLine('[setup] If you see WinError 4551 (Application Control policy blocked this file), allow the DLL in Windows Security / App Control or use the WSL fallback.');
        const choice = await vscode.window.showWarningMessage(
          'Rit AI setup finished, but llama-cpp-python could not be loaded. Switch to the WSL fallback?',
          'Use WSL Fallback',
          'Later'
        );
        if (choice === 'Use WSL Fallback') {
          activePython = await setupWslEnvironment(context, output);
        } else {
          void vscode.window.showWarningMessage('Check the "Rit AI" output for details (Windows App Control may be blocking the DLL).');
        }
      }
    }
  );

  await cfg.update('pythonPath', venvPython, vscode.ConfigurationTarget.Global);
  output.appendLine(`[setup] Configured ritai.pythonPath = ${venvPython}`);
  return activePython;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('Rit AI');
  context.subscriptions.push(output);

  // Silent migration from legacy localAi.* settings must happen before backend startup.
  const activation = new AgentActivationManager();
  await activation.migrateLegacySettings();

  backend = new BackendClient(output);
  backend.setDefaultModelsDir(getDefaultModelsDir(context));
  const chatProvider = new ChatViewProvider(context.extensionUri, backend, output);
  const agentPanel = new AgentPanelProvider(context.extensionUri, backend);
  const permissions = new AgentPermissionManager();
  const fileChanges = new FileChangeManager(permissions, backend);
  const taskTree = new AgentTaskTreeProvider(fileChanges, false);
  const historyTree = new AgentTaskTreeProvider(fileChanges, true);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider(AgentPanelProvider.viewType, agentPanel, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );
  // Tasks/History are rendered as tabs inside ritai.chatView; keep taskTree/historyTree
  // instances in memory for agent commands and webview state (no legacy tree views registered).

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'ritai.toggleAgent';
  context.subscriptions.push(statusBar);
  const refreshStatusBar = () => {
    const on = vscode.workspace.getConfiguration('ritai').get<boolean>('enabled', true);
    statusBar.text = on ? '$(sparkle) Rit AI: On' : '$(circle-slash) Rit AI: Off';
    statusBar.tooltip = on ? 'Rit AI coding agent enabled (click to disable)' : 'Rit AI coding agent disabled (click to enable)';
    statusBar.show();
  };
  refreshStatusBar();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('ritai.enabled')) {
        refreshStatusBar();
        void agentPanel.pushState();
      }
    })
  );

  registerAgentCommands(context, backend, fileChanges, agentPanel, taskTree, output);

  const editorIntegration = new EditorIntegration(backend, output);
  editorIntegration.activate();
  context.subscriptions.push(editorIntegration);

  context.subscriptions.push(
    vscode.commands.registerCommand('ritai.openChat', async () => {
      await vscode.commands.executeCommand('ritai.chatView.focus');
    }),

    vscode.commands.registerCommand('ritai.startBackend', async () => {
      try {
        await backend!.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          await backend!.setModelDirectories(dirs);
        }
        vscode.window.showInformationMessage('Rit AI backend started.');
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
        await maybeOfferWslFallback(context, output, backend!, chatProvider);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[startBackend] ${message}`);
        vscode.window.showErrorMessage(`Rit AI backend failed to start: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.stopBackend', async () => {
      await backend!.stop();
      vscode.window.showInformationMessage('Rit AI backend stopped.');
      await chatProvider.pushStatus();
    }),

    vscode.commands.registerCommand('ritai.refreshModels', async () => {
      await chatProvider.pushModels();
      await chatProvider.pushStatus();
      await agentPanel.pushState();
      vscode.window.showInformationMessage('Rit AI model list refreshed.');
    }),

    vscode.commands.registerCommand('ritai.setupGPU', async () => {
      try {
        output.show(true);
        if (!detectNvidiaGpu() && process.platform !== 'darwin') {
          vscode.window.showWarningMessage('No NVIDIA GPU detected. GPU setup supports NVIDIA CUDA, AMD ROCm, and Apple Metal (auto-detected at model load).');
          return;
        }
        await setupGpuEnvironment(context, output);
        try { await backend!.stop(); } catch { /* ignore */ }
        await backend!.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          try { await backend!.setModelDirectories(dirs); } catch { /* ignore */ }
        }
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
        vscode.window.showInformationMessage('Rit AI full GPU setup completed. Reload your model to apply full GPU acceleration.');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[setup-gpu] ${message}`);
        const choice = await vscode.window.showErrorMessage(
          `GPU setup failed: ${message}. Windows App Control may be blocking CUDA DLLs.`,
          'Use WSL GPU Fallback',
          'Close'
        );
        if (choice === 'Use WSL GPU Fallback') {
          await vscode.commands.executeCommand('ritai.setupWsl');
        }
      }
    }),

    vscode.commands.registerCommand('ritai.setupWsl', async () => {
      try {
        output.show(true);
        await setupWslEnvironment(context, output);
        vscode.window.showInformationMessage('Rit AI WSL fallback is ready and enabled.');
        try {
          await backend!.stop();
        } catch { /* ignore */ }
        await backend!.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          await backend!.setModelDirectories(dirs);
        }
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[setup-wsl] ${message}`);
        vscode.window.showErrorMessage(`Rit AI WSL setup failed: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.setupEnvironment', async () => {
      try {
        output.show(true);
        const python = await setupEnvironment(context, output);
        vscode.window.showInformationMessage(`Rit AI environment ready. Python: ${python}`);
        try {
          await backend!.stop();
        } catch { /* ignore */ }
        await backend!.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          await backend!.setModelDirectories(dirs);
        }
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[setup] ${message}`);
        vscode.window.showErrorMessage(`Rit AI setup failed: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.addModelDirectory', async () => {
      try {
        const picked = await vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: 'Use as Model Folder',
          title: 'Select a folder containing GGUF model files',
        });
        if (!picked || picked.length === 0) {
          return;
        }
        const folderPath = picked[0].fsPath;
        const cfg = vscode.workspace.getConfiguration('ritai');
        const existing = cfg.get<string[]>('modelDirectories', []) || [];
        const norm = (s: string) => s.trim().toLowerCase();
        const alreadyConfigured = existing.some((p) => norm(p) === norm(folderPath));
        if (!alreadyConfigured) {
          const next = [...existing, folderPath];
          await cfg.update('modelDirectories', next, vscode.ConfigurationTarget.Global);
        }

        const syncError = await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'Adding model folder to Rit AI...',
            cancellable: false,
          },
          async (progress) => {
            progress.report({ message: 'Scanning folder for GGUF models...' });
            // Check folder contents to give user feedback even if backend can't start
            const ggufCount = (() => {
              try {
                const files = fs.readdirSync(folderPath);
                return files.filter(f => f.toLowerCase().endsWith('.gguf')).length;
              } catch { return 0; }
            })();
            
            progress.report({ message: 'Starting backend and refreshing models...' });
            let backendError: string | undefined;
            try {
              await ensureBackendRunning(context, backend!, output, chatProvider);
              const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
              await backend!.setModelDirectories(dirs);
              await chatProvider.pushModels();
              await chatProvider.pushStatus();
              return undefined;
            } catch (err) {
              backendError = err instanceof Error ? err.message : String(err);
              // If backend can't start but folder has models, that's still useful info
              if (ggufCount > 0) {
                return undefined; // Treat as success since the folder was added and has models
              }
              return backendError;
            }
          }
        );

        if (syncError) {
          const setupMsg = output.appendLine;
          const suggestion = 'Try running "Rit AI: Setup Environment" or "Rit AI: Setup WSL (Fix WinError 4551)" to fix the backend.';
          vscode.window.showWarningMessage(
            `Model folder was saved, but refresh failed: ${syncError.substring(0, 100)}...`,
            'Fix Backend',
            'Dismiss'
          ).then(choice => {
            if (choice === 'Fix Backend') {
              vscode.commands.executeCommand('ritai.setupEnvironment');
            }
          });
        } else {
          const msg = alreadyConfigured 
            ? 'That model folder is already configured.' 
            : `Added model folder: ${folderPath}`;
          vscode.window.showInformationMessage(msg);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to add model folder: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.selectModel', async (filename?: string) => {
      try {
        if (filename) {
          await ensureBackendRunning(context, backend!, output, chatProvider);
          await chatProvider.selectModel(filename);
          await agentPanel.pushState();
          return;
        }
        await ensureBackendRunning(context, backend!, output, chatProvider);
        const res = await backend!.listModels();
        const items = res.models.map((m) => ({
          label: m.filename,
          description: m.downloaded ? (m.sizeLabel || 'downloaded') : 'not downloaded',
          detail: m.key,
          picked: m.filename === res.currentModel,
          filename: m.filename,
          downloaded: m.downloaded,
        }));
        const downloadedItems = items.filter((i) => i.downloaded);
        if (downloadedItems.length === 0) {
          vscode.window.showWarningMessage('No local models found. Download a model from the Rit AI panel first.');
          return;
        }
        const picked = await vscode.window.showQuickPick(downloadedItems, {
          placeHolder: 'Select a local model to load',
          matchOnDescription: true,
          matchOnDetail: true,
        });
        if (!picked) {
          return;
        }
        await chatProvider.selectModel(picked.filename);
        await agentPanel.pushState();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to select model: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.attachFile', async () => {
      await vscode.commands.executeCommand('ritai.chatView.focus');
      await chatProvider.handleMessage({ type: 'attachFile' });
    }),

    vscode.commands.registerCommand('ritai.extractDocument', async (uri?: vscode.Uri) => {
      await chatProvider.reveal();
      const target = uri?.fsPath || vscode.window.activeTextEditor?.document.fileName;
      await chatProvider.handleMessage({ type: 'extractDocument', path: target });
    }),

    vscode.commands.registerCommand('ritai.attachImage', async (uri?: vscode.Uri) => {
      await chatProvider.reveal();
      if (uri?.fsPath) {
        await chatProvider.attachImage(uri.fsPath);
      } else {
        await chatProvider.handleMessage({ type: 'pickImage' });
      }
    }),

    vscode.commands.registerCommand('ritai.openProjectBrowser', async () => {
      await chatProvider.toggleProjectPanel();
    }),

    vscode.commands.registerCommand('ritai.clearChat', async () => {
      await chatProvider.handleMessage({ type: 'clearChat' });
    }),

    vscode.commands.registerCommand('ritai.explainSelection', async () => {
      const prompt = buildSelectionPrompt('Explain the following code clearly. Describe what it does, important behavior, and any risks or edge cases.');
      if (prompt) {
        await chatProvider.askWithPrompt(prompt);
      }
    }),

    vscode.commands.registerCommand('ritai.reviewSelection', async () => {
      const prompt = buildSelectionPrompt('Review the following code. List bugs, risks, and improvement suggestions. Be specific and practical.');
      if (prompt) {
        await chatProvider.askWithPrompt(prompt);
      }
    }),

    // Native editor integration commands
    vscode.commands.registerCommand('ritai.explainAtLine', async (uri?: vscode.Uri, line?: number) => {
      const prompt = await buildLocationPrompt(uri, typeof line === 'number' ? new vscode.Range(line, 0, line, 0) : undefined,
        'Explain this function/block clearly, including behavior, inputs/outputs, and risks.');
      if (prompt) { await chatProvider.askWithPrompt(prompt); }
    }),
    vscode.commands.registerCommand('ritai.fixAtLine', async (uri?: vscode.Uri, line?: number) => {
      const prompt = await buildLocationPrompt(uri, typeof line === 'number' ? new vscode.Range(line, 0, line, 0) : undefined,
        'Find bugs or issues in this function/block and provide a corrected full-file replacement. Start the code block with a file path comment like // file: relative/path.ts');
      if (prompt) { await chatProvider.askWithPrompt(prompt); }
    }),
    vscode.commands.registerCommand('ritai.explainRange', async (uri?: vscode.Uri, range?: vscode.Range) => {
      const prompt = await buildLocationPrompt(uri, range, 'Explain this code clearly.');
      if (prompt) { await chatProvider.askWithPrompt(prompt); }
    }),
    vscode.commands.registerCommand('ritai.fixRange', async (uri?: vscode.Uri, range?: vscode.Range) => {
      const prompt = await buildLocationPrompt(uri, range,
        'Fix bugs and improve this code. Return a full-file replacement code block starting with // file: relative/path.ext');
      if (prompt) { await chatProvider.askWithPrompt(prompt); }
    }),
    vscode.commands.registerCommand('ritai.testsForRange', async (uri?: vscode.Uri, range?: vscode.Range) => {
      const prompt = await buildLocationPrompt(uri, range,
        'Write comprehensive unit tests for this code, covering edge cases and error paths. Return a full-file code block starting with // file: relative/path.test.ext');
      if (prompt) { await chatProvider.askWithPrompt(prompt); }
    }),
    vscode.commands.registerCommand('ritai.applyEditorChanges', async (changes?: import('./types').FileChange[]) => {
      if (Array.isArray(changes) && changes.length) {
        await chatProvider.handleMessage({ type: 'applyEditorChanges', changes, preview: true });
      } else {
        vscode.window.showInformationMessage('Use the Agent tab "Apply Last Code to Editor" button to apply AI code blocks directly in VS Code.');
      }
    })
  );

  // Auto-setup on first activation or if backend is missing
  const cfg = vscode.workspace.getConfiguration('ritai');
  const autoSetup = cfg.get<boolean>('autoSetup', true);
  const managedPython = getManagedVenvPython(context);
  const extensionVersion = context.extension?.packageJSON?.version || 'unknown';
  const lastSeenVersion = context.globalState.get<string>('ritai.lastSeenVersion');
  const isFirstRun = lastSeenVersion !== extensionVersion;
  
  if (isFirstRun) {
    await context.globalState.update('ritai.lastSeenVersion', extensionVersion);
    output.appendLine(`[activation] First run or update detected (v${extensionVersion}). Setting up backend...`);
  }

  const configuredPython = cfg.get<string>('pythonPath', 'python') || 'python';
  const configuredPythonMissing = configuredPython !== 'python'
    && path.isAbsolute(configuredPython) && !fs.existsSync(configuredPython);
  const backendCacheMissing = !fs.existsSync(path.join(context.extensionUri.fsPath, 'backend', '__pycache__'));
  const needsSetup = !fs.existsSync(managedPython) || configuredPythonMissing || backendCacheMissing;
  const useWsl = cfg.get<boolean>('useWsl', false);

  // Auto-setup on first run or if backend is missing
  if (autoSetup && (isFirstRun || needsSetup)) {
    output.appendLine(`[activation] Auto-setup triggered: isFirstRun=${isFirstRun}, needsSetup=${needsSetup}`);
    void (async () => {
      try {
        if (useWsl) {
          output.appendLine('[activation] Setting up WSL backend...');
          await setupWslEnvironment(context, output);
        } else {
          output.appendLine('[activation] Setting up managed Python backend...');
          await setupEnvironment(context, output);
        }
        // After setup, start the backend
        await backend.stop();
        await backend.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          await backend.setModelDirectories(dirs);
        }
        await ensureBackendBytecode(context, output);
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
        vscode.window.showInformationMessage('✅ Rit AI backend is ready. You can now use code generation, refactoring, and more!');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[activation] Auto-setup failed: ${message}`);
        // Show error but don't block - user can manually run setup
        vscode.window.showErrorMessage(
          `Rit AI backend setup failed: ${message.substring(0, 80)}... Run "Rit AI: Setup Environment" manually.`
        );
      }
    })();
  } else if (cfg.get<boolean>('autoStartBackend', true)) {
    // Try to start backend without setup if it's already configured
    void backend.start(context.extensionUri.fsPath, getDefaultModelsDir(context)).then(
      async () => {
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          try { await backend!.setModelDirectories(dirs); } catch { /* ignore */ }
        }
        await ensureBackendBytecode(context, output);
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
        await maybeOfferWslFallback(context, output, backend!, chatProvider);
        await maybeAutoSetupGpu(context, output, backend!, chatProvider);
      },
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[autoStart] Backend start failed: ${message}`);
        // On failure, show message but don't auto-run setup to avoid loops
        if (!context.globalState.get<boolean>('ritai.backendFailureNotified')) {
          vscode.window.showWarningMessage(
            'Rit AI backend failed to start. Run "Rit AI: Setup Environment" to fix.',
            'Setup Now'
          ).then(choice => {
            if (choice === 'Setup Now') {
              vscode.commands.executeCommand('ritai.setupEnvironment');
            }
          });
          context.globalState.update('ritai.backendFailureNotified', true);
        }
      }
    );
  }

  await activation.showFirstTimeSetup(context);
  refreshStatusBar();

  output.appendLine('[Rit AI] Extension activated.');
}

async function ensureBackendRunning(
  context: vscode.ExtensionContext,
  backend: BackendClient,
  output: vscode.OutputChannel,
  chatProvider: ChatViewProvider
): Promise<void> {
  if (!(await backend.isHealthy())) {
    await backend.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
  }
  // Sync model directory settings to the running backend.
  try {
    const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
    if (dirs.length > 0) {
      await backend.setModelDirectories(dirs);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`[ensureBackendRunning] Failed to sync model dirs: ${message}`);
  }
  await chatProvider.pushStatus();
  await chatProvider.pushModels();
  await maybeOfferWslFallback(context, output, backend, chatProvider);
}

function buildSelectionPrompt(prefix: string): string | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('No active editor.');
    return undefined;
  }
  const selection = editor.selection;
  const text = editor.document.getText(selection).trim();
  if (!text) {
    vscode.window.showWarningMessage('Select some code first.');
    return undefined;
  }

  const language = editor.document.languageId || 'text';
  const fileName = editor.document.fileName;
  const maxChars = 12000;
  const clipped = text.length > maxChars
    ? text.slice(0, maxChars) + `\n\n[Selection truncated to ${maxChars} characters]`
    : text;

  return `${prefix}\n\nFile: ${fileName}\nLanguage: ${language}\n\n\`\`\`${language}\n${clipped}\n\`\`\``;
}

async function buildLocationPrompt(uri: vscode.Uri | undefined, range: vscode.Range | undefined, instruction: string): Promise<string | undefined> {
  const editor = uri
    ? await vscode.window.showTextDocument(uri, { preserveFocus: true, preview: true })
    : vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('No active editor.');
    return undefined;
  }
  const doc = editor.document;
  const effectiveRange = range || editor.selection;
  // If line-only or empty range, expand to the surrounding function/class block (up to 120 lines)
  let start = Math.max(0, effectiveRange.start.line - 2);
  let end = Math.min(doc.lineCount - 1, effectiveRange.end.line + 40);
  if (effectiveRange.isEmpty || effectiveRange.start.line === effectiveRange.end.line) {
    const line = effectiveRange.start.line;
    for (let i = line; i >= Math.max(0, line - 30); i--) {
      const t = doc.lineAt(i).text;
      if (/^\s*(?:export\s+)?(?:async\s+)?(?:function|class|def|interface|struct)\b/.test(t)) { start = i; break; }
    }
    for (let i = line + 1; i < Math.min(doc.lineCount, line + 120); i++) {
      const t = doc.lineAt(i).text;
      if (/^}\s*$|^\s*$/.test(t) && i > line + 3) { end = i; break; }
    }
  }
  const text = doc.getText(new vscode.Range(start, 0, end + 1, 0));
  const maxChars = 16000;
  const clipped = text.length > maxChars ? text.slice(0, maxChars) + '\n\n[Truncated]' : text;
  const relPath = vscode.workspace.asRelativePath(doc.uri, false);
  return `${instruction}\n\nFile: ${relPath}\nLanguage: ${doc.languageId}\n\n\`\`\`${doc.languageId}\n${clipped}\n\`\`\``;
}

export async function deactivate(): Promise<void> {
  if (backend) {
    await backend.stop();
  }
}
