export {
  classifyAssistantFileLink,
  normalizeInlinePathTarget,
  type InlinePathTarget,
} from "./parse";
export {
  AssistantFileLinkResolverProvider,
  useAssistantFileLinkEnvironment,
  useAssistantFileLinkEnvironmentBridge,
  type AssistantFileLinkResolverProviderProps,
} from "./provider";
export type { AssistantFileLinkSource } from "./resolver";
export { collectTouchedPaths, type TouchedPath } from "./touched-paths";
export {
  useAssistantFileLinkActions,
  useFileLink,
  type AssistantFileLinkInspection,
  type AssistantFileLinkPath,
} from "./use-file-link";

export { createInlinePathOpener } from "./path-open";
