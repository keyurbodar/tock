/**
 * Re-export so shell surfaces (LeftSidebar) can import the face locally while the
 * component itself stays beside the chat views that own its sizing rules.
 */
export {
  YukiMonoFace,
  isYukiFaceWorking,
  type YukiFaceSize,
  type YukiFaceStatus,
  type YukiMonoFaceProps,
} from "~/components/chat/YukiMonoFace"
