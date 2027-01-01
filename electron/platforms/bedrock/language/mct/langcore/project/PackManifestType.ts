// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.
import { array, read } from "../../../../../../serialization/values";

/**
 * Classifies a Bedrock pack from its manifest's module types. Shared by the language server's workspace
 * index and the VS Code extension's schema associations so both agree on which folders are behavior or
 * resource packs. "data", "script", and the legacy "javascript" module make a behavior pack.
 */

export type ManifestPackType = "behavior" | "resource" | "skin" | "world_template" | "unknown";

const BEHAVIOR_MODULE_TYPES = ["data", "script", "javascript"];

export function getManifestModuleTypes(manifest: unknown): string[] {
  return array(read(manifest, "modules")).map(module=>read(module,"type"))
    .filter((type): type is string => typeof type === "string");
}

export function getManifestPackType(manifest: unknown): ManifestPackType {
  const types = getManifestModuleTypes(manifest);
  if (types.some((type) => BEHAVIOR_MODULE_TYPES.includes(type))) return "behavior";
  if (types.includes("resources")) return "resource";
  if (types.includes("skin_pack")) return "skin";
  if (types.includes("world_template")) return "world_template";
  return "unknown";
}
