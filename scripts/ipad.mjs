import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const environment = {
  ...process.env,
  DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer',
};
const [mode = 'sim', ...args] = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
};
const run = (command, arguments_, capture = false, input) => {
  const result = spawnSync(command, arguments_, {
    cwd: root,
    env: environment,
    encoding: 'utf8',
    input,
    stdio: capture ? ['pipe', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.status !== 0)
    throw new Error(
      capture ? result.stderr || result.error?.message : `${command} failed. See the output above.`,
    );
  return result.stdout;
};
const xcode = (...arguments_) =>
  run('xcodebuild', ['-project', 'ios/App/App.xcodeproj', '-scheme', 'App', ...arguments_]);
const sync = () => {
  run('npm', ['run', 'build']);
  run('node', ['scripts/ipad-assets.mjs']);
  run('npx', ['cap', 'sync', 'ios']);
  run('xcodegen', ['generate', '--spec', 'ios/App/project.yml']);
};
const simulator = () => {
  const inventory = JSON.parse(run('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], true));
  let device = Object.values(inventory.devices)
    .flat()
    .find((d) => d.udid === option('--device') || (!option('--device') && d.name === 'GraphicLLM iPad'));
  if (!device) {
    if (option('--device')) throw new Error('The requested simulator is not available.');
    const types = JSON.parse(run('xcrun', ['simctl', 'list', 'devicetypes', '--json'], true)).devicetypes;
    const runtimes = JSON.parse(run('xcrun', ['simctl', 'list', 'runtimes', '--json'], true)).runtimes;
    const runtime = runtimes
      .filter((r) => r.isAvailable && r.identifier.includes('.iOS-') && Number(r.version.split('.')[0]) >= 17)
      .at(-1);
    const type = types.filter((d) => d.name.startsWith('iPad Pro 11-inch')).at(-1);
    if (!runtime || !type) throw new Error('Install an iPadOS 17+ simulator runtime in Xcode first.');
    device = {
      udid: run(
        'xcrun',
        ['simctl', 'create', 'GraphicLLM iPad', type.identifier, runtime.identifier],
        true,
      ).trim(),
      state: 'Shutdown',
    };
  }
  if (device.state !== 'Booted') run('xcrun', ['simctl', 'boot', device.udid]);
  run('xcrun', ['simctl', 'bootstatus', device.udid, '-b']);
  return device.udid;
};
try {
  if (mode === 'sync') sync();
  else if (mode === 'sim' || mode === 'test') {
    sync();
    const id = simulator();
    const team = option('--team') || process.env.APPLE_DEVELOPMENT_TEAM;
    xcode(
      '-destination',
      `platform=iOS Simulator,id=${id}`,
      '-derivedDataPath',
      'build/ipad-simulator',
      mode === 'test' ? 'test' : 'build',
      // 本地签名使模拟器具备钥匙串访问权限，无需使用真机证书。
      'CODE_SIGN_IDENTITY=-',
      ...(team ? [`DEVELOPMENT_TEAM=${team}`] : []),
      '-parallel-testing-enabled',
      'NO',
      ...(mode === 'test' ? ['-resultBundlePath', `build/ipad-test-${Date.now()}.xcresult`] : []),
    );
    if (mode === 'sim') {
      run('xcrun', [
        'simctl',
        'install',
        id,
        'build/ipad-simulator/Build/Products/Debug-iphonesimulator/App.app',
      ]);
      run('xcrun', ['simctl', 'launch', id, 'com.graphicllm.rebirth']);
      run('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', id]);
    }
  } else if (mode === 'pack') {
    const team = option('--team') || process.env.APPLE_DEVELOPMENT_TEAM;
    if (!team || !/^[A-Z0-9]{10}$/.test(team))
      throw new Error('Supply your Apple development team: npm run ipad:pack -- --team TEAM_ID');
    sync();
    xcode(
      '-configuration',
      'Release',
      '-destination',
      'generic/platform=iOS',
      '-derivedDataPath',
      'build/ipad-device',
      '-allowProvisioningUpdates',
      `DEVELOPMENT_TEAM=${team}`,
      'build',
    );
    const release = resolve(root, 'release/ipad');
    mkdirSync(release, { recursive: true });
    const app = resolve(release, 'GraphicLLM.app');
    rmSync(app, { recursive: true, force: true });
    run('ditto', ['build/ipad-device/Build/Products/Release-iphoneos/App.app', app]);
    run('codesign', ['--verify', '--deep', '--strict', app]);
    const family = JSON.parse(
      run('plutil', ['-extract', 'UIDeviceFamily', 'json', '-o', '-', `${app}/Info.plist`], true),
    );
    if (family.length !== 1 || family[0] !== 2) throw new Error('The device package must target iPad only.');
    const profile = run('security', ['cms', '-D', '-i', `${app}/embedded.mobileprovision`], true);
    const devices = JSON.parse(
      run('plutil', ['-extract', 'ProvisionedDevices', 'json', '-o', '-', '-'], true, profile),
    );
    const expires = run(
      'plutil',
      ['-extract', 'ExpirationDate', 'raw', '-o', '-', '-'],
      true,
      profile,
    ).trim();
    const version = JSON.parse(readFileSync(resolve(root, 'package.json'))).version;
    const staging = resolve(root, 'build/ipad-payload');
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(`${staging}/Payload`, { recursive: true });
    run('ditto', [app, `${staging}/Payload/GraphicLLM.app`]);
    const ipa = `${release}/GraphicLLM-iPad-${version}.ipa`;
    rmSync(ipa, { force: true });
    run('ditto', ['-c', '-k', '--keepParent', `${staging}/Payload`, ipa]);
    writeFileSync(
      `${release}/build-info.json`,
      JSON.stringify(
        {
          version,
          bundleId: 'com.graphicllm.rebirth',
          team,
          expires,
          devices,
          minimumIPadOS: '17.0',
          signing: 'Apple Development',
        },
        null,
        2,
      ),
    );
    writeFileSync(
      `${release}/Install GraphicLLM.command`,
      `#!/bin/zsh\nset -e\nexport DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer\ncd "$(dirname "$0")"\nprint '请连接并解锁 iPad，在 iPad 上信任这台 Mac，并开启开发者模式。'\nif xcrun devicectl --timeout 30 device install app --device '${devices[0]}' GraphicLLM.app; then\n  print 'GraphicLLM 已安装，请在 iPad 上打开。'\nelse\n  print '安装未完成。请检查 iPad 的连接、信任和开发者模式，再运行安装程序。'\nfi\nread '?按回车键关闭。'\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      `${release}/README.txt`,
      `GraphicLLM ${version} for iPadOS 17+\n\nThis is a development-signed device build for the registered iPad.\nSigning expires: ${expires}\n\nOn this Mac: connect and unlock the iPad, trust the Mac, enable Developer Mode under Settings > Privacy & Security, then open Install GraphicLLM.command.\nThe IPA can also be installed from Xcode > Window > Devices and Simulators > your iPad > Installed Apps (+). An IPA is not installable by opening it directly in iPad Files.\n\nKeep GraphicLLM.app beside the installer. Save .gllm workspaces before uninstalling the application. To renew the signature, rebuild from the project with npm run ipad:pack -- --team ${team}.\n\nUse a finger to pan or scroll, two fingers to zoom, and Apple Pencil in the pen tool to write. Enable the finger button in the pen tool for finger ink. Long press empty space or tap the toolbar menu for new nodes. Save/share workspaces and PDF from the file menu; exports are retained in On My iPad > GraphicLLM > Exports.\n`,
    );
    console.log(`Created ${ipa}\nDevelopment signing expires: ${expires}`);
  } else if (mode === 'install') {
    const app = resolve(root, 'release/ipad/GraphicLLM.app');
    const info = JSON.parse(readFileSync(resolve(root, 'release/ipad/build-info.json')));
    run('xcrun', [
      'devicectl',
      '--timeout',
      '30',
      'device',
      'install',
      'app',
      '--device',
      option('--device') || info.devices[0],
      app,
    ]);
  } else throw new Error(`Unknown iPad command: ${mode}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
