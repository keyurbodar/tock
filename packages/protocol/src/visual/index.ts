export {
  VISUAL_ACTION_NAMES,
  VISUAL_COMPONENT_NAMES,
  type VisualActionName,
  type VisualCatalog,
  type VisualComponentName,
} from "./catalog"
export { describeVisualCatalog } from "./prompt"
export {
  applyVisualSpecPatches,
  applyVisualStatePatches,
  isVisualSpec,
  parseInlineVisualBlock,
  validateVisualSpec,
  type VisualDocument,
  type VisualElement,
  type VisualProblem,
  type VisualSpec,
  type VisualSpecPatch,
  type VisualStatePatch,
  type VisualValidationResult,
} from "./validate"
