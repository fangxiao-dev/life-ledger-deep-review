import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ANDROID_TEST_ID, evaluateApkDumps, HANDLED_CONFIG_CHANGES } from "./android-manifest.mjs";
import { BACKUP_PLUGIN_CLASS, SHELL_PLUGIN_CLASS } from "./android-prepare.mjs";

// Every permission the APK may name, as `aapt2 dump permissions` prints it for the build of 6d2c061.
export const BASELINE_PERMISSIONS = [
  "permission: ${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
  "uses-permission: name='${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'",
];

export function evaluatePermissionBaseline(dump, applicationId = ANDROID_TEST_ID) {
  const found = dump.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^(uses-)?permission/.test(line));
  const expected = BASELINE_PERMISSIONS.map((line) => line.replace("${applicationId}", applicationId));
  return [
    ...found.filter((line) => !expected.includes(line)).map((line) => `not in the permission baseline: ${line}`),
    ...expected.filter((line) => !found.includes(line)).map((line) => `missing from the permission baseline: ${line}`),
  ];
}

export function evaluateActivityConfigChanges(xmltree) {
  const activity = xmltree.split(/^\s*E: /m).find((block) =>
    block.startsWith("activity ") && /android:name\([^)]*\)="[^"]*\.MainActivity"/.test(block));
  const value = activity?.match(/android:configChanges\([^)]*\)=(?:\(type 0x11\))?(0x[0-9a-fA-F]+)/)?.[1];
  if (!value) return ["MainActivity has no readable android:configChanges"];
  return Object.entries(HANDLED_CONFIG_CHANGES)
    .filter(([, bit]) => !(Number(value) & bit))
    .map(([name]) => `MainActivity is recreated on a ${name} change (android:configChanges=${value})`);
}

export function findBackupRulesPath(resourcesDump) {
  const block = resourcesDump.match(/xml\/life_ledger_backup_rules[\s\S]{0,300}?\(file\)\s+(\S+)/);
  return block ? block[1] : "res/xml/life_ledger_backup_rules.xml";
}

export function evaluateBackupPluginClass(apkanalyzerOutput) {
  return missingClasses(apkanalyzerOutput, [BACKUP_PLUGIN_CLASS]);
}

export function evaluateShellPluginClass(apkanalyzerOutput) {
  return missingClasses(apkanalyzerOutput, [SHELL_PLUGIN_CLASS]);
}

function missingClasses(apkanalyzerOutput, classes) {
  return classes.filter((name) => !apkanalyzerOutput.includes(name)).map((name) => `missing compiled dex class: ${name}`);
}

function dump(aapt2, apk, label, args) {
  const result = spawnSync(aapt2, args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(`${label} dump failed: ${result.error?.message || result.stderr || result.stdout || aapt2}`);
    process.exit(1);
  }
  return result.stdout;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const apk = process.argv[2];
  const aapt2 = process.argv[3];
  const apkanalyzer = process.argv[4];
  const expectedPackage = process.argv[5]; // default: the test id
  if (!apk || !aapt2 || !apkanalyzer) {
    console.error("usage: android-apk-check.mjs <apk> <aapt2> <apkanalyzer> [package-id]");
    process.exit(2);
  }

  const badging = dump(aapt2, apk, "badging", ["dump", "badging", apk]);
  const packageName = badging.match(/^package: name='([^']+)'/m)?.[1] ?? "";
  const permissions = dump(aapt2, apk, "permissions", ["dump", "permissions", apk]);
  const xmltree = dump(aapt2, apk, "manifest", ["dump", "xmltree", apk, "--file", "AndroidManifest.xml"]);
  const resources = dump(aapt2, apk, "resources", ["dump", "resources", apk]);
  const rulesFile = findBackupRulesPath(resources);
  const rulesDump = spawnSync(aapt2, ["dump", "xmltree", apk, "--file", rulesFile], { encoding: "utf8" });
  if (rulesDump.status !== 0) {
    console.error(rulesDump.stderr || rulesDump.stdout || `backup rules resource missing from apk (${rulesFile})`);
    process.exit(1);
  }

  const classTree = spawnSync(apkanalyzer, ["dex", "packages", "--defined-only", apk], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (classTree.status !== 0) {
    console.error(classTree.stderr || classTree.stdout || `apkanalyzer dex list failed for ${apk}`);
    process.exit(1);
  }

  const errors = [
    ...evaluateApkDumps({ packageName, permissions, xmltree, rules: rulesDump.stdout, expectedPackage }),
    ...evaluatePermissionBaseline(permissions, expectedPackage),
    ...evaluateActivityConfigChanges(xmltree),
    ...evaluateBackupPluginClass(classTree.stdout),
    ...evaluateShellPluginClass(classTree.stdout),
  ];
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log(`APK permission and dex checks passed: ${apk}`);
}