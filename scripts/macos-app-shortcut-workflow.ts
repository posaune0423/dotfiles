import { createHash } from "node:crypto";

export type AppShortcut = { name: string; bundle_id: string; key: string };
type PlistValue = string | number | boolean | PlistValue[] | { [key: string]: PlistValue };

export const modifiers = "⌃⌥⇧⌘";
export const servicePrefix = "Dotfiles Switch to ";
export const serviceSuffix = " - runWorkflowAsService";
export const preferencesPrefix = `(null) - ${servicePrefix}`;
export const workflowMarker = "DotfilesAppShortcut";

// Apple WWDC16, Unified Logging and Activity Tracing, slide 168.
const reserved = new Map([[".", "sysdiagnose"]]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseProfile(source: string): AppShortcut[] {
  const profile: unknown = Bun.TOML.parse(source);
  if (!isRecord(profile) || Object.keys(profile).length !== 1 ||
      !Array.isArray(profile.apps) || profile.apps.length === 0) {
    throw new Error("Expected at least one [[apps]] entry.");
  }
  const names = new Set<string>();
  const bundleIds = new Set<string>();
  const keys = new Set<string>();
  return profile.apps.map((entry: unknown, index: number) => {
    if (!isRecord(entry) || Object.keys(entry).length !== 3) {
      throw new Error(`apps[${index}] must contain name, bundle_id and key.`);
    }
    const { name, bundle_id, key } = entry;
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 .&+'()-]{0,79}$/.test(name) ||
        name !== name.trim()) {
      throw new Error(`apps[${index}] has an invalid name.`);
    }
    if (typeof bundle_id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/.test(bundle_id)) {
      throw new Error(`${name} has an invalid bundle_id.`);
    }
    if (typeof key === "string" && reserved.has(key)) {
      throw new Error(`${name}: ${modifiers}+${key} is reserved for ${reserved.get(key)}.`);
    }
    if (typeof key !== "string" || !/^[A-Za-z]$/.test(key)) {
      throw new Error(`${name}: key must be one ASCII letter.`);
    }
    const letter = key.toUpperCase();
    if (keys.has(letter)) throw new Error(`Duplicate key: ${letter}`);
    if (names.has(name.toLowerCase())) throw new Error(`Duplicate name: ${name}`);
    if (bundleIds.has(bundle_id.toLowerCase())) throw new Error(`Duplicate bundle_id: ${bundle_id}`);
    names.add(name.toLowerCase());
    bundleIds.add(bundle_id.toLowerCase());
    keys.add(letter);
    return { name, bundle_id, key: letter };
  });
}

function xml(value: PlistValue): string {
  if (typeof value === "string") {
    return `<string>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</string>`;
  }
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>";
  if (typeof value === "number") return `<integer>${value}</integer>`;
  if (Array.isArray(value)) return `<array>${value.map(xml).join("")}</array>`;
  return `<dict>${Object.entries(value).map(([key, item]) => `<key>${key}</key>${xml(item)}`).join("")}</dict>`;
}

function plist(value: PlistValue): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${xml(value)}</plist>
`;
}

export function serviceFor(app: AppShortcut) {
  const name = servicePrefix + app.name;
  return {
    name,
    directory: `${name}.workflow`,
    preference: `(null) - ${name}${serviceSuffix}`,
    equivalent: `^~$@${app.key.toLowerCase()}`,
  };
}

export function registeredBundlePaths(dump: string): Set<string> {
  const field = /^[ \t]*NSBundlePath[ \t]*=[ \t]*"((?:[^"\\\r\n]|\\[^\r\n])*)";[ \t]*\r?$/gm;
  return new Set(Array.from(dump.matchAll(field), ([, path]) =>
    path.replace(/\\(?:U([\da-f]{4})|(["\\]))/gi, (_, hex, escaped) =>
      hex ? String.fromCharCode(parseInt(hex, 16)) : escaped),
  ));
}

// AppKit accepts modifier characters in different orders and implies Shift for uppercase.
export function shortcutLetter(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[\^~$@]+[A-Za-z]$/.test(value)) return undefined;
  const letter = value.slice(-1);
  const flags = new Set(value.slice(0, -1));
  if (letter === letter.toUpperCase()) flags.add("$");
  if (flags.size === 4) return letter.toUpperCase();
}

export function preferenceFor(app: AppShortcut): string {
  return xml({
    key_equivalent: serviceFor(app).equivalent,
    enabled_services_menu: true,
    presentation_modes: { ServicesMenu: true },
  });
}

export function workflowFor(app: AppShortcut) {
  const { name } = serviceFor(app);
  const nothing = "com.apple.Automator.nothing";
  const actionPath = "/System/Library/Automator/Run Shell Script.action";
  const actionType = { Container: "List", Types: ["com.apple.cocoa.string"] };
  const defaults = {
    inputMethod: 0,
    CheckedForUserDefaultShell: false,
    source: "",
    COMMAND_STRING: "",
    shell: "/bin/sh",
  };
  // Keep document-local IDs stable so repeated applies can compare the files directly.
  const uuid = (part: string) => {
    const digest = createHash("sha256").update(`${app.bundle_id}:${part}`).digest("hex");
    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`.toUpperCase();
  };
  return {
    "Info.plist": plist({
      [workflowMarker]: true,
      NSServices: [{
        NSMenuItem: { default: name },
        NSBackgroundColorName: "background",
        NSIconName: "NSActionTemplate",
        NSMessage: "runWorkflowAsService",
        NSRequiredContext: {},
      }],
    }),
    "document.wflow": plist({
      AMApplicationBuild: "534",
      AMApplicationVersion: "2.10",
      AMDocumentVersion: "2",
      connectors: {},
      actions: [{
        isViewVisible: 1,
        action: {
          AMAccepts: { ...actionType, Optional: true },
          AMProvides: actionType,
          AMActionVersion: "2.0.3",
          CFBundleVersion: "2.0.3",
          ActionBundlePath: actionPath,
          ActionName: "Run Shell Script",
          ActionParameters: { ...defaults, COMMAND_STRING: `/usr/bin/open -b ${app.bundle_id}` },
          BundleIdentifier: "com.apple.RunShellScript",
          "Class Name": "RunShellScriptAction",
          InputUUID: uuid("input"),
          OutputUUID: uuid("output"),
          UUID: uuid("action"),
          isViewVisible: 1,
          location: "309.000000:305.000000",
          nibPath: `${actionPath}/Contents/Resources/Base.lproj/main.nib`,
          arguments: Object.fromEntries(Object.entries(defaults).map(([name, value], index) => [
            String(index),
            { name, "default value": value, required: "0", type: "0", uuid: String(index) },
          ])),
        },
      }],
      workflowMetaData: {
        inputTypeIdentifier: nothing,
        outputTypeIdentifier: nothing,
        serviceInputTypeIdentifier: nothing,
        serviceOutputTypeIdentifier: nothing,
        processesInput: false,
        serviceProcessesInput: false,
        useAutomaticInputType: false,
        applicationPaths: [],
        applicationBundleIDsByPath: {},
        systemImageName: "NSActionTemplate",
        presentationMode: 11,
        workflowTypeIdentifier: "com.apple.Automator.servicesMenu",
      },
    }),
  };
}
